/**
 * Harness de renderização (somente testes): roda o renderizador REAL do Card Editorial
 * (lib/editorial) no navegador e expõe funções para o Playwright gerar e inspecionar arquivos.
 */
import type { CardContent, CardStyle, FocalPoint } from "@reelsflow/domain";
import { layoutFor } from "../lib/editorial/draw";
import { loadImageDrawable, renderCardImage, renderCardVideo, CardRenderError, type CardRenderInput } from "../lib/editorial/export";
import { ensureCardFonts } from "../lib/editorial/fonts";
import { renderPreview } from "../lib/editorial/preview";
import { normalizeSplit, splitCaptionCues, type CaptionCue } from "@reelsflow/domain";
import { SplitRenderError, canMixAudio, probeSplitSource, renderSplitVideo } from "../lib/split/render";
import { normalizeStudio } from "@reelsflow/domain";
import { renderStudioVideo, type StudioExportOptions } from "../lib/studio/render";
import { loadWatermarkImage } from "../lib/studio/watermark-draw";
import { measureSourceLoudness, measureSoundRegions } from "../lib/studio/loudness";
import { drawTexts, ensureStudioFonts } from "../lib/studio/text-draw";
import { applyColorLut, buildColorLut, normalizeColor, type StudioText } from "@reelsflow/domain";
import { captionsOnTimeline, normalizeCaptions } from "@reelsflow/domain";
import { drawCaptions, ensureCaptionFont } from "../lib/studio/caption-draw";
import { drawTransition } from "../lib/studio/transition-draw";
import { extractSpeechAudio } from "../lib/studio/extract-audio";

type Cfg = { content: CardContent; style?: Partial<CardStyle>; focal?: FocalPoint[]; avatar?: string | null; media?: (string | null)[]; logo?: string | null };
type Rect = { x: number; y: number; w: number; h: number };

const fetchBlob = async (url: string) => (await fetch(url)).blob();
async function toInput(cfg: Cfg): Promise<CardRenderInput> {
  return {
    content: cfg.content,
    style: cfg.style ?? {},
    focal: cfg.focal ?? [],
    avatar: cfg.avatar ? await loadImageDrawable(await fetchBlob(cfg.avatar)) : null,
    media: await Promise.all((cfg.media ?? []).map(async (m) => (m ? loadImageDrawable(await fetchBlob(m)) : null))),
    logo: cfg.logo ? await loadImageDrawable(await fetchBlob(cfg.logo)) : null,
  };
}
const b64 = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (data: string, type: string) => new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type });
async function pixels(data: string, type: string) {
  const bmp = await createImageBitmap(fromB64(data, type));
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext("2d")!;
  ctx.drawImage(bmp, 0, 0);
  return { w: bmp.width, h: bmp.height, data: ctx.getImageData(0, 0, bmp.width, bmp.height).data };
}
const errInfo = (e: unknown) => (e instanceof CardRenderError ? { error: e.code, message: e.message } : { error: "unexpected", message: String(e) });

const api = {
  /** Tela Dividida: renderiza com o renderizador REAL e devolve o MP4 (base64) + resumo. */
  async split(raw: unknown, topUrl: string, bottomUrl: string, captionCues?: CaptionCue[]) {
    try {
      const [top, bottom] = await Promise.all([fetchBlob(topUrl), fetchBlob(bottomUrl)]);
      const t0 = performance.now();
      const cfg = normalizeSplit(raw);
      let captions = null;
      if (captionCues && cfg.captions) {
        const [pt, pb] = await Promise.all([probeSplitSource(top), probeSplitSource(bottom)]);
        captions = { cues: splitCaptionCues(cfg, captionCues, { top: pt.durationS, bottom: pb.durationS }), style: cfg.captions.style };
      }
      const r = await renderSplitVideo(cfg, { top, bottom }, { captions });
      return { data: await b64(r.blob), thumb: r.thumbnail ? await b64(r.thumbnail) : null, durationS: r.durationS, hasAudio: r.hasAudio, audioPath: r.audioPath, ms: Math.round(performance.now() - t0) };
    } catch (e) {
      return e instanceof SplitRenderError ? { error: e.code, message: e.message } : { error: "unexpected", message: String(e) };
    }
  },
  async splitProbe(url: string) {
    try {
      return await probeSplitSource(await fetchBlob(url));
    } catch (e) {
      return e instanceof SplitRenderError ? { error: e.code, message: e.message } : { error: "unexpected", message: String(e) };
    }
  },
  canMixAudio: () => canMixAudio(),
  /** Studio (vários clipes + música): `urls` mapeia mediaId → fixture. */
  async studio(raw: unknown, urls: Record<string, string>, opts: Pick<StudioExportOptions, "resolution" | "quality"> & { captions?: unknown; watermarkColor?: string } = {}) {
    try {
      const blobs: Record<string, Blob> = {};
      for (const [id, u] of Object.entries(urls)) blobs[id] = await fetchBlob(u);
      // marca d'água de teste: PNG 200×100 de cor sólida, decodificado pela mesma função do editor
      let watermark = null;
      if (opts.watermarkColor) {
        const oc = new OffscreenCanvas(200, 100);
        const c2 = oc.getContext("2d")!;
        c2.fillStyle = opts.watermarkColor;
        c2.fillRect(0, 0, 200, 100);
        watermark = await loadWatermarkImage(await oc.convertToBlob({ type: "image/png" }));
      }
      const t0 = performance.now();
      const r = await renderStudioVideo(normalizeStudio(raw), blobs, { resolution: opts.resolution, quality: opts.quality, watermark, captions: opts.captions ? normalizeCaptions(opts.captions) : null });
      return { data: await b64(r.blob), durationS: r.durationS, hasAudio: r.hasAudio, width: r.width, height: r.height, ms: Math.round(performance.now() - t0) };
    } catch (e) {
      return e instanceof SplitRenderError ? { error: e.code, message: e.message } : { error: "unexpected", message: String(e) };
    }
  },

  /** V3: trechos com som (redução da música durante a fala), como o editor detecta. */
  async soundRegions(url: string) {
    const t0 = performance.now();
    const regions = await measureSoundRegions(await fetchBlob(url));
    return { regions, ms: Math.round(performance.now() - t0) };
  },

  /** Loudness (BS.1770) medida no navegador, como o editor faz ao ligar a normalização. */
  async loudness(url: string) {
    const t0 = performance.now();
    const r = await measureSourceLoudness(await fetchBlob(url));
    return { ...r, ms: Math.round(performance.now() - t0) };
  },

  /**
   * Homologação (vídeos longos): renderiza, mede o pico de heap JS (performance.memory, com
   * --enable-precise-memory-info) e envia o MP4 ao servidor de teste (PUT), sem passar o arquivo
   * inteiro em base64 pelo protocolo do Playwright.
   */
  async studioToServer(raw: unknown, urls: Record<string, string>, opts: Pick<StudioExportOptions, "resolution" | "quality">, name: string) {
    const mem = () => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0;
    let peak = mem();
    const timer = setInterval(() => (peak = Math.max(peak, mem())), 250);
    try {
      const blobs: Record<string, Blob> = {};
      for (const [id, u] of Object.entries(urls)) blobs[id] = await fetchBlob(u);
      const t0 = performance.now();
      const r = await renderStudioVideo(normalizeStudio(raw), blobs, opts);
      const ms = Math.round(performance.now() - t0);
      peak = Math.max(peak, mem());
      await fetch(`/upload/${name}`, { method: "PUT", body: r.blob });
      return { ms, bytes: r.blob.size, durationS: r.durationS, hasAudio: r.hasAudio, width: r.width, height: r.height, peakHeap: peak };
    } catch (e) {
      return e instanceof SplitRenderError ? { error: e.code, message: e.message } : { error: "unexpected", message: String(e) };
    } finally {
      clearInterval(timer);
    }
  },

  async layout(cfg: Cfg) {
    await ensureCardFonts();
    const ctx = new OffscreenCanvas(10, 10).getContext("2d")!;
    return layoutFor(ctx, cfg.content, cfg.style ?? {});
  },
  async image(cfg: Cfg, type: "image/png" | "image/jpeg" = "image/png") {
    try {
      return { data: await b64(await renderCardImage(await toInput(cfg), type)) };
    } catch (e) {
      return errInfo(e);
    }
  },
  async video(cfg: Cfg, sourceUrl: string) {
    try {
      const r = await renderCardVideo(await toInput(cfg), await fetchBlob(sourceUrl));
      return { data: await b64(r.blob), width: r.width, height: r.height, durationS: r.durationS, hasAudio: r.hasAudio };
    } catch (e) {
      return errInfo(e);
    }
  },
  /** Prévia do editor (renderPreview em <canvas> da página) vs PNG exportado: diferença por pixel. */
  async previewVsExport(cfg: Cfg) {
    const input = await toInput(cfg);
    await ensureCardFonts();
    const canvas = document.createElement("canvas");
    document.body.appendChild(canvas);
    renderPreview(canvas, input, { showSafeArea: false });
    const prev = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
    const exp = await pixels(await b64(await renderCardImage(input, "image/png")), "image/png");
    let max = 0;
    let differing = 0;
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (let i = 0; i < prev.length; i++) {
      const d = Math.abs(prev[i]! - exp.data[i]!);
      if (d > max) max = d;
      if (d > 0) {
        differing++;
        const px = (i >> 2) % canvas.width, py = Math.floor((i >> 2) / canvas.width);
        x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py);
      }
    }
    return { width: canvas.width, height: canvas.height, exportW: exp.w, exportH: exp.h, maxDiff: max, differing, bbox: differing ? { x0, y0, x1, y1 } : null };
  },
  /** PNG da prévia do editor, com ou sem a simulação da área segura (para comparar com o arquivo final). */
  async previewPng(cfg: Cfg, showSafeArea: boolean) {
    const input = await toInput(cfg);
    await ensureCardFonts();
    const canvas = document.createElement("canvas");
    renderPreview(canvas, input, { showSafeArea });
    return { data: await b64(await new Promise<Blob>((res) => canvas.toBlob((b) => res(b!), "image/png"))) };
  },
  /** Estatísticas de uma região: fração não-branca, fração escura (texto) e fração colorida (foto/emoji). */
  async stats(data: string, type: string, r: Rect) {
    const p = await pixels(data, type);
    let nonWhite = 0, dark = 0, colored = 0, n = 0;
    for (let y = Math.floor(r.y); y < Math.floor(r.y + r.h); y++) {
      for (let x = Math.floor(r.x); x < Math.floor(r.x + r.w); x++) {
        const i = (y * p.w + x) * 4;
        const R = p.data[i]!, G = p.data[i + 1]!, B = p.data[i + 2]!;
        n++;
        if (R < 245 || G < 245 || B < 245) nonWhite++;
        if (R + G + B < 200) dark++;
        if (Math.max(R, G, B) - Math.min(R, G, B) > 60) colored++;
      }
    }
    return { w: p.w, h: p.h, nonWhite: nonWhite / n, dark: dark / n, colored: colored / n };
  },
  /** Diferença média absoluta (0–255) entre duas imagens numa região. */
  async diff(a: string, aType: string, b: string, bType: string, r: Rect) {
    const A = await pixels(a, aType);
    const B = await pixels(b, bType);
    let sum = 0, n = 0;
    for (let y = Math.floor(r.y); y < Math.floor(r.y + r.h); y++) {
      for (let x = Math.floor(r.x); x < Math.floor(r.x + r.w); x++) {
        const i = (y * A.w + x) * 4;
        for (let k = 0; k < 3; k++) sum += Math.abs(A.data[i + k]! - B.data[i + k]!);
        n += 3;
      }
    }
    return sum / n;
  },

  /**
   * M3: o MESMO desenho que a prévia do editor faz (fundo liso + drawTexts em coordenadas 1080×1920) no instante t.
   * Devolve PNG em base64 para comparar com o quadro do MP4.
   */
  async extractAudio(url: string, cancelAfterMs?: number) {
    try {
      const ac = new AbortController();
      if (cancelAfterMs !== undefined) setTimeout(() => ac.abort(), cancelAfterMs);
      const r = await extractSpeechAudio(await fetchBlob(url), { signal: ac.signal });
      return { data: await b64(r.blob), durationS: r.durationS, size: r.blob.size };
    } catch (e) {
      return e instanceof SplitRenderError ? { error: e.code, message: e.message } : { error: "unexpected", message: String(e) };
    }
  },
  /** Prévia da legenda (mesma função de desenho do editor e da exportação) sobre fundo liso W×H. */
  async captionPreview(rawCfg: unknown, rawCaps: unknown, t: number, bg: string, W: number, H: number) {
    const caps = normalizeCaptions(rawCaps);
    try {
      await ensureCaptionFont(caps.style);
    } catch (e) {
      return { error: "font", message: String(e) };
    }
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    const drawn = drawCaptions(ctx, captionsOnTimeline(normalizeStudio(rawCfg), caps), caps.style, t, W, H);
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/png"));
    return { data: await b64(blob), drawn: drawn ? 1 : 0 };
  },
  /** V2: transição de imagem pela mesma função da prévia/exportação, a partir de dois quadros PNG (base64). */
  async transition(heldB64: string, incB64: string, kind: string, p: number, W: number, H: number) {
    // sem gestão de cor: os PNGs do ffmpeg trazem gAMA/cHRM e o navegador os converteria (o MP4 não passa por isso)
    const load = async (b: string) => createImageBitmap(await (await fetch(`data:image/png;base64,${b}`)).blob(), { colorSpaceConversion: "none" });
    const [held, inc] = await Promise.all([load(heldB64), load(incB64)]);
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    drawTransition(c.getContext("2d")!, inc, held, kind as never, p, W, H);
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/png"));
    return { data: await b64(blob) };
  },
  async textPreview(texts: StudioText[], t: number, bg: string, color?: unknown) {
    try {
      await ensureStudioFonts(texts);
    } catch (e) {
      return { error: "font", message: String(e) };
    }
    const c = document.createElement("canvas");
    c.width = 1080;
    c.height = 1920;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1080, 1920);
    // Mesma ordem do editor e da exportação: cor do clipe nos pixels do vídeo, depois o texto (sem filtro).
    const lut = color ? buildColorLut(normalizeColor(color)) : null;
    if (lut) {
      const img = ctx.getImageData(0, 0, 1080, 1920);
      applyColorLut(img.data, 1080, lut);
      ctx.putImageData(img, 0, 0);
    }
    const n = drawTexts(ctx, texts, t, 1080, 1920);
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/png"));
    return { data: await b64(blob), drawn: n };
  },
  /** Creative Library: custo da cor por quadro (ms) em w×h, média e p95 de n quadros (grão muda por quadro). */
  colorCost(rawColor: unknown, w: number, h: number, n: number) {
    const lut = buildColorLut(normalizeColor(rawColor));
    const base = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < base.length; i += 4) { base[i] = (i >> 4) & 255; base[i + 1] = (i >> 9) & 255; base[i + 2] = 128; base[i + 3] = 255; }
    const buf = new Uint8ClampedArray(base.length);
    const times: number[] = [];
    for (let f = 0; f < n; f++) {
      buf.set(base);
      const t0 = performance.now();
      if (lut) applyColorLut(buf, w, lut, 0, w, { frame: f });
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0;
    return { avg: times.reduce((a, b) => a + b, 0) / n, p95: times[Math.floor(n * 0.95)]!, heapMB: Math.round(mem / 1e5) / 10 };
  },
  /** Largura do texto com a fonte pedida e com a fonte genérica de reserva (prova de que a fonte certa foi usada). */
  textWidths(text: string, font: string, fallback: string) {
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.font = font;
    const real = ctx.measureText(text).width;
    ctx.font = fallback;
    return { real, fallback: ctx.measureText(text).width };
  },
  /** Custo do desenho dos textos por quadro da prévia (1080×1920), média de n quadros com animação variando. */
  async textDrawCost(texts: StudioText[], n: number, from: number, to: number) {
    await ensureStudioFonts(texts);
    const c = document.createElement("canvas");
    c.width = 1080;
    c.height = 1920;
    const ctx = c.getContext("2d")!;
    const times: number[] = [];
    for (let i = 0; i < n; i++) {
      const t = from + ((to - from) * i) / n;
      const t0 = performance.now();
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, 1080, 1920);
      drawTexts(ctx, texts, t, 1080, 1920);
      ctx.getImageData(0, 0, 1, 1); // força a GPU/rasterização terminar antes de medir
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    return { avg: times.reduce((a, b) => a + b, 0) / n, p95: times[Math.floor(n * 0.95)]! };
  },
};
(window as unknown as { rf: typeof api }).rf = api;
document.body.dataset.ready = "1";
