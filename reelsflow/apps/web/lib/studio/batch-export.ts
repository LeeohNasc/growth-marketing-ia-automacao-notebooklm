"use client";
/**
 * Batch Export Engine V5.1 — executa UM item da fila: lê o projeto (RLS + filtro do workspace), aplica o kit e o
 * formato numa CÓPIA (o projeto salvo não muda), baixa só as origens que faltam, renderiza com o MESMO renderizador
 * do Studio, envia o MP4 para a Biblioteca pelo caminho verificado (limites do plano) e liga ao projeto.
 * Depois de cada item, as origens que o próximo não usa são liberadas (o navegador recupera a memória).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  applyBrandKit,
  brandWatermark,
  captionsOnTimeline,
  estimateStudioExportBytes,
  normalizeCaptions,
  normalizeStudio,
  setStudioFormat,
  studioMediaIds,
  totalDuration,
  type BrandKit,
  type ExportOptions,
} from "@reelsflow/domain";
import { MAX_SPLIT_BYTES, uploadToLibrary } from "@/lib/split/library";
import { SplitRenderError } from "@/lib/split/render";
import { playbackErrorMessage } from "@/lib/media/playback-errors";
import { renderStudioVideo } from "./render";
import { loadWatermarkImage, type WatermarkImage } from "./watermark-draw";

export type PlaybackFn = (slug: string, mediaId: string) => Promise<{ url: string | null; reason?: string }>;

/** Cache das origens baixadas: no máximo as que o item atual e o próximo usam. */
export class SourceCache {
  private blobs = new Map<string, Blob>();
  private images = new Map<string, WatermarkImage>();
  get size() {
    return this.blobs.size + this.images.size;
  }
  bytes() {
    let n = 0;
    for (const b of this.blobs.values()) n += b.size;
    return n;
  }
  async blob(id: string, load: () => Promise<Blob>) {
    let b = this.blobs.get(id);
    if (!b) {
      b = await load();
      this.blobs.set(id, b);
    }
    return b;
  }
  async image(id: string, load: () => Promise<WatermarkImage>) {
    let i = this.images.get(id);
    if (!i) {
      i = await load();
      this.images.set(id, i);
    }
    return i;
  }
  /** Mantém só o que ainda será usado; o resto vira lixo coletável. */
  keepOnly(ids: Iterable<string>) {
    const keep = new Set(ids);
    for (const k of [...this.blobs.keys()]) if (!keep.has(k)) this.blobs.delete(k);
    for (const [k, img] of [...this.images.entries()]) {
      if (keep.has(k)) continue;
      (img.image as { close?: () => void }).close?.();
      this.images.delete(k);
    }
  }
  clear() {
    this.keepOnly([]);
  }
}

/** Mídias (origens + logotipo) de que um projeto precisa, para decidir o que manter no cache. */
export function mediaNeeded(config: unknown, brand: BrandKit | null): string[] {
  const cfg = normalizeStudio(config);
  const wm = brand ? brandWatermark(brand)?.mediaId : cfg.watermark?.mediaId;
  return [...studioMediaIds(cfg), ...(wm ? [wm] : [])];
}

export type ExportItemResult = { mediaId: string; bytes: number; ms: number };

export async function exportProjectItem(args: {
  supabase: SupabaseClient;
  slug: string;
  workspaceId: string;
  projectId: string;
  title: string;
  options: ExportOptions;
  brand: BrandKit | null;
  cache: SourceCache;
  getPlayback: PlaybackFn;
  signal: AbortSignal;
  onProgress: (p: number) => void;
}): Promise<ExportItemResult> {
  const { supabase, workspaceId, projectId, signal } = args;
  const t0 = performance.now();
  const { data: row, error } = await supabase.from("studio_projects").select("id, title, config, captions").eq("id", projectId).eq("workspace_id", workspaceId).maybeSingle();
  if (error || !row) throw new SplitRenderError("fetch", "Projeto não encontrado neste espaço de trabalho.");
  let cfg = normalizeStudio(row.config);
  let caps = normalizeCaptions(row.captions ?? null);
  if (!cfg.clips.length) throw new SplitRenderError("fetch", "O projeto não tem clipes.");
  // Com kit ou outro formato o arquivo é uma VARIANTE: vai só para a Biblioteca e não substitui o vídeo
  // ligado ao projeto (nem o estado de exportação dele), porque não corresponde ao projeto salvo.
  const variant = Boolean(args.brand) || Boolean(args.options.format && args.options.format !== (cfg.format ?? "9:16"));
  if (args.options.format && args.options.format !== cfg.format) cfg = setStudioFormat(cfg, args.options.format);
  if (args.brand) {
    const applied = applyBrandKit(cfg, caps, args.brand, { captions: true, watermark: true, texts: false });
    cfg = applied.cfg;
    caps = applied.caps ?? caps;
  }
  // origens: só as que o projeto usa; as já baixadas para o item anterior são reaproveitadas
  const blobs: Record<string, Blob> = {};
  for (const id of studioMediaIds(cfg)) {
    if (signal.aborted) throw new SplitRenderError("canceled", "Exportação cancelada.");
    blobs[id] = await args.cache.blob(id, async () => {
      const { url, reason } = await args.getPlayback(args.slug, id);
      if (!url) throw new SplitRenderError("fetch", playbackErrorMessage(reason as Parameters<typeof playbackErrorMessage>[0]));
      const res = await fetch(url, { signal });
      if (!res.ok) throw new SplitRenderError("fetch", "Não foi possível baixar um vídeo de origem.");
      return res.blob();
    });
  }
  let watermark: WatermarkImage | null = null;
  const wmId = cfg.watermark?.mediaId;
  if (wmId) {
    watermark = await args.cache.image(wmId, async () => {
      const { url, reason } = await args.getPlayback(args.slug, wmId);
      if (!url) throw new SplitRenderError("fetch", playbackErrorMessage(reason as Parameters<typeof playbackErrorMessage>[0], "image"));
      const res = await fetch(url, { signal });
      if (!res.ok) throw new SplitRenderError("fetch", "Não foi possível baixar a imagem da marca-d'água.");
      return loadWatermarkImage(await res.blob());
    });
  }
  const total = totalDuration(cfg);
  const quality = estimateStudioExportBytes(total, args.options.resolution, "high") <= MAX_SPLIT_BYTES ? "high" : "medium";
  const hasCaptions = captionsOnTimeline(cfg, caps).length > 0;
  if (!variant) await supabase.rpc("set_studio_render_state", { p_project: projectId, p_state: "rendering" });
  try {
    const r = await renderStudioVideo(cfg, blobs, {
      resolution: args.options.resolution,
      quality,
      captions: hasCaptions ? caps : null,
      watermark,
      signal,
      onProgress: (p) => args.onProgress(p * 0.92),
    });
    args.onProgress(0.94);
    const bytes = r.blob.size;
    const { mediaId } = await uploadToLibrary(supabase, { workspaceId, blob: r.blob, name: args.title || row.title || "Vídeo", thumbnail: r.thumbnail });
    if (!variant) {
      const at = await supabase.rpc("attach_studio_render", { p_project: projectId, p_media: mediaId });
      if (at.error) throw new SplitRenderError("attach", "O vídeo foi para a Biblioteca, mas não foi possível ligá-lo ao projeto.");
    }
    args.onProgress(1);
    return { mediaId, bytes, ms: Math.round(performance.now() - t0) };
  } catch (e) {
    const canceled = signal.aborted || (e instanceof SplitRenderError && e.code === "canceled");
    const message = e instanceof SplitRenderError ? e.message : e instanceof Error && /memory|allocation/i.test(e.message) ? "O navegador ficou sem memória para este vídeo. Tente em 720p." : "Falha inesperada ao gerar o vídeo.";
    if (!variant) await supabase.rpc("set_studio_render_state", { p_project: projectId, p_state: canceled ? "draft" : "error", p_error: message });
    throw canceled ? new SplitRenderError("canceled", "Exportação cancelada.") : new SplitRenderError(e instanceof SplitRenderError ? e.code : "render", message);
  }
}

export type BrowserLimits = {
  webcodecs: boolean;
  mobile: boolean;
  /** GB informados pelo navegador (Chrome/Edge); null = desconhecido */
  deviceMemoryGb: number | null;
  /** limite do heap de JavaScript (Chrome); null = desconhecido */
  heapLimitMb: number | null;
  storageFreeMb: number | null;
  opfs: boolean;
  wakeLock: boolean;
};

/** Detecta o que o navegador oferece, para avisar antes de começar (nada aqui bloqueia o desktop). */
export async function detectBrowserLimits(): Promise<BrowserLimits> {
  const n = navigator as Navigator & { deviceMemory?: number; userAgentData?: { mobile?: boolean } };
  const mem = (performance as Performance & { memory?: { jsHeapSizeLimit?: number } }).memory;
  let storageFreeMb: number | null = null;
  try {
    const est = await navigator.storage?.estimate?.();
    if (est?.quota != null) storageFreeMb = Math.round((est.quota - (est.usage ?? 0)) / 1048576);
  } catch {
    /* indisponível */
  }
  const mobile = n.userAgentData?.mobile ?? (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || matchMedia("(pointer: coarse)").matches);
  return {
    webcodecs: typeof (globalThis as { VideoEncoder?: unknown }).VideoEncoder === "function" && typeof (globalThis as { VideoDecoder?: unknown }).VideoDecoder === "function",
    mobile,
    deviceMemoryGb: typeof n.deviceMemory === "number" ? n.deviceMemory : null,
    heapLimitMb: mem?.jsHeapSizeLimit ? Math.round(mem.jsHeapSizeLimit / 1048576) : null,
    storageFreeMb,
    opfs: typeof navigator.storage?.getDirectory === "function",
    wakeLock: "wakeLock" in navigator,
  };
}
