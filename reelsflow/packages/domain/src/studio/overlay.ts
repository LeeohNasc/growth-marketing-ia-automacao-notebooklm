// Studio Pro — 2ª trilha de vídeo: Picture-in-Picture e tela dividida.
// Clipes da sobreposição ficam em tempo ABSOLUTO da linha do tempo (startAtS) e nunca se sobrepõem entre si:
// a cada instante há no máximo um vídeo principal e um sobreposto. A mesma geometria vale na prévia e no MP4.
import type { StudioConfig } from "./timeline";
import { clipSpeed, freezeLength } from "./advanced";

export const OVERLAY_LAYOUTS = ["pip", "split"] as const;
export type OverlayLayout = (typeof OVERLAY_LAYOUTS)[number];
export const SPLIT_SIDES = ["top", "bottom", "left", "right"] as const;
export type SplitSide = (typeof SPLIT_SIDES)[number];
export const MAX_OVERLAYS = 20;
export const MIN_OVERLAY_S = 0.5;
/** Rampa curta do áudio da sobreposição (evita estalos ao entrar/sair). */
export const OVERLAY_AUDIO_RAMP_S = 0.05;

export type StudioOverlay = {
  id: string;
  /** Segunda trilha por padrão; a terceira é PiP livre. */
  track?: 3; rotation?: number; opacity?: number;
  mediaId: string;
  sourceDurationS: number;
  inS: number;
  outS: number;
  /** Onde começa na linha do tempo (s). */
  startAtS: number;
  layout: OverlayLayout;
  /** PiP: centro em fração do quadro (0–1) e largura em fração da largura do quadro. */
  x: number;
  y: number;
  size: number;
  /** Tela dividida: metade ocupada pela sobreposição (o vídeo principal fica na outra). */
  side: SplitSide;
  /** Enquadramento "cover" dentro da caixa (1–3; -1…1). */
  zoom: number;
  offsetX: number;
  offsetY: number;
  volume: number;
  muted: boolean;
};

export type OverlayRect = { x: number; y: number; w: number; h: number };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const ms = (v: number) => Math.round(v * 1000) / 1000;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export const overlayDuration = (o: Pick<StudioOverlay, "inS" | "outS">) => Math.max(0, o.outS - o.inS);
export const overlayEnd = (o: StudioOverlay) => ms(o.startAtS + overlayDuration(o));

export const OVERLAY_DEFAULTS = { layout: "pip" as OverlayLayout, x: 0.72, y: 0.22, size: 0.4, side: "bottom" as SplitSide, zoom: 1, offsetX: 0, offsetY: 0, volume: 0, muted: false };

/** Normaliza a trilha: ordena por início, ajusta faixas, corta no fim do vídeo e remove sobreposições entre clipes. */
export function normalizeOverlays(raw: unknown, totalS: number): StudioOverlay[] {
  const list = Array.isArray(raw) ? raw.slice(0, MAX_OVERLAYS * 2) : [];
  const parsed: StudioOverlay[] = [];
  const ids = new Set<string>();
  for (const x of list) {
    const o = (x && typeof x === "object" ? x : {}) as Partial<StudioOverlay>;
    if (typeof o.id !== "string" || !o.id || ids.has(o.id) || typeof o.mediaId !== "string" || !o.mediaId) continue;
    const dur = Math.max(0, num(o.sourceDurationS, 0));
    const inS = clamp(num(o.inS, 0), 0, dur);
    const outS = clamp(num(o.outS, dur), inS, dur);
    ids.add(o.id);
    parsed.push({
      id: o.id,
      ...(o.track === 3 ? {track: 3 as const} : {}),
      ...(typeof o.rotation === "number" ? {rotation: clamp(num(o.rotation,0),-180,180)} : {}),
      ...(typeof o.opacity === "number" ? {opacity: clamp(num(o.opacity,1),0,1)} : {}),
      mediaId: o.mediaId,
      sourceDurationS: ms(dur),
      inS: ms(inS),
      outS: ms(outS),
      startAtS: ms(Math.max(0, num(o.startAtS, 0))),
      layout: o.track === 3 ? "pip" : (OVERLAY_LAYOUTS as readonly unknown[]).includes(o.layout) ? (o.layout as OverlayLayout) : OVERLAY_DEFAULTS.layout,
      x: r3(clamp(num(o.x, OVERLAY_DEFAULTS.x), 0, 1)),
      y: r3(clamp(num(o.y, OVERLAY_DEFAULTS.y), 0, 1)),
      size: r3(clamp(num(o.size, OVERLAY_DEFAULTS.size), 0.15, 0.9)),
      side: (SPLIT_SIDES as readonly unknown[]).includes(o.side) ? (o.side as SplitSide) : OVERLAY_DEFAULTS.side,
      zoom: clamp(num(o.zoom, 1), 1, 3),
      offsetX: clamp(num(o.offsetX, 0), -1, 1),
      offsetY: clamp(num(o.offsetY, 0), -1, 1),
      volume: clamp(num(o.volume, OVERLAY_DEFAULTS.volume), 0, 2),
      muted: o.muted === true,
    });
  }
  parsed.sort((a, b) => a.startAtS - b.startAtS);
  const out: StudioOverlay[] = [];
  const ends = {2:0,3:0};
  for (const o of parsed) {
    if (out.length >= MAX_OVERLAYS) break;
    const lane = o.track ?? 2;
    const start = Math.max(o.startAtS, ends[lane]);
    if (start >= totalS - MIN_OVERLAY_S + 1e-9) continue;
    const shift = start - o.startAtS; // empurrado para depois do anterior: perde o começo
    const inS = Math.min(o.outS, o.inS + shift);
    const maxLen = totalS - start;
    const outS = Math.min(o.outS, inS + maxLen);
    if (outS - inS < MIN_OVERLAY_S - 1e-9) continue;
    const n = { ...o, startAtS: ms(start), inS: ms(inS), outS: ms(outS) };
    out.push(n);
    ends[lane] = overlayEnd(n);
  }
  return out;
}

/** Sobreposição ativa no instante t (tempo da linha do tempo) e o tempo correspondente na origem. */
export function overlayAt(cfg: Pick<StudioConfig, "overlays">, t: number, track: 2|3 = 2): { overlay: StudioOverlay; sourceS: number; localS: number } | null {
  for (const o of cfg.overlays ?? []) {
    if ((o.track ?? 2) !== track) continue;
    const end = overlayEnd(o);
    if (t >= o.startAtS - 1e-9 && t < end - 1e-9) {
      const localS = clamp(t - o.startAtS, 0, Math.max(0, overlayDuration(o) - 1e-3));
      return { overlay: o, sourceS: o.inS + localS, localS };
    }
  }
  return null;
}

/** Camadas desenhadas de baixo para cima, uma fonte por trilha. */
export function activeOverlays(cfg: Pick<StudioConfig,"overlays">, t: number) {
  return ([2,3] as const).flatMap(track => {const o=overlayAt(cfg,t,track);return o?[o]:[];});
}
export const overlaySourceKey = (o: StudioOverlay) => `${o.track ?? 2}:${o.mediaId}`;

/** Ganho do áudio da sobreposição (volume × mudo × rampa curta). A normalização LUFS não se aplica a ela. */
export function overlayGainAt(o: StudioOverlay, localS: number): number {
  if (o.muted || o.volume <= 0) return 0;
  const d = overlayDuration(o);
  const ramp = Math.min(OVERLAY_AUDIO_RAMP_S, d / 2);
  const env = ramp > 0 ? Math.min(1, localS / ramp, (d - localS) / ramp) : 1;
  return o.volume * Math.max(0, env);
}

/**
 * Geometria do quadro W×H: onde desenhar o vídeo principal e a sobreposição.
 * PiP: caixa com a proporção da origem sobreposta (`srcAspect` = largura/altura), centrada em (x, y), dentro do quadro.
 * Tela dividida: cada vídeo ocupa uma metade (corte "cover" em cada uma).
 */
export function frameLayout(o: StudioOverlay | null, W: number, H: number, srcAspect: number): { main: OverlayRect; overlay: OverlayRect | null } {
  const full = { x: 0, y: 0, w: W, h: H };
  if (!o) return { main: full, overlay: null };
  if (o.layout === "split") {
    const hw = Math.round(W / 2);
    const hh = Math.round(H / 2);
    switch (o.side) {
      case "top":
        return { overlay: { x: 0, y: 0, w: W, h: hh }, main: { x: 0, y: hh, w: W, h: H - hh } };
      case "bottom":
        return { main: { x: 0, y: 0, w: W, h: hh }, overlay: { x: 0, y: hh, w: W, h: H - hh } };
      case "left":
        return { overlay: { x: 0, y: 0, w: hw, h: H }, main: { x: hw, y: 0, w: W - hw, h: H } };
      case "right":
        return { main: { x: 0, y: 0, w: hw, h: H }, overlay: { x: hw, y: 0, w: W - hw, h: H } };
    }
  }
  const a = srcAspect > 0 && Number.isFinite(srcAspect) ? srcAspect : 16 / 9;
  let w = Math.round(W * o.size);
  let h = Math.round(w / a);
  if (h > H * 0.9) {
    h = Math.round(H * 0.9);
    w = Math.round(h * a);
  }
  const x = Math.round(clamp(o.x * W - w / 2, 0, W - w));
  const y = Math.round(clamp(o.y * H - h / 2, 0, H - h));
  return { main: full, overlay: { x, y, w, h } };
}

// ---------------------------------------------------------------- edição (funções puras; o editor registra no histórico)

const totalOf = (cfg: StudioConfig) => cfg.clips.reduce((a, c) => a + (freezeLength(c) || Math.max(0, c.outS - c.inS) / clipSpeed(c)), 0);
const withOverlays = (cfg: StudioConfig, list: StudioOverlay[]): StudioConfig => {
  const { overlays: _o, ...rest } = cfg;
  void _o;
  const n = normalizeOverlays(list, totalOf(cfg));
  return n.length ? { ...rest, overlays: n } : rest;
};

/** Espaço livre na trilha a partir de t: [início, fim) (fim = próximo clipe da trilha ou fim do vídeo). */
export function overlayGapAt(cfg: StudioConfig, t: number, track: 2|3 = 2): { from: number; to: number } | null {
  const total = totalOf(cfg);
  let from = clamp(t, 0, total);
  const lane = (cfg.overlays ?? []).filter(o => (o.track ?? 2) === track);
  for (const o of lane) if (from >= o.startAtS - 1e-9 && from < overlayEnd(o)) from = overlayEnd(o);
  const next = lane.filter((o) => o.startAtS >= from - 1e-9).map((o) => o.startAtS);
  const to = Math.min(total, ...next);
  return to - from >= MIN_OVERLAY_S ? { from: ms(from), to: ms(to) } : null;
}

export function addOverlay(
  cfg: StudioConfig,
  a: { id: string; mediaId: string; sourceDurationS: number; atS: number; layout?: OverlayLayout; track?: 3 },
): StudioConfig | null {
  if ((cfg.overlays?.length ?? 0) >= MAX_OVERLAYS) return null;
  const gap = overlayGapAt(cfg, a.atS, a.track ?? 2);
  if (!gap) return null;
  const len = Math.min(a.sourceDurationS, gap.to - gap.from);
  if (len < MIN_OVERLAY_S) return null;
  const o: StudioOverlay = { ...OVERLAY_DEFAULTS, id: a.id, mediaId: a.mediaId, sourceDurationS: a.sourceDurationS, inS: 0, outS: ms(len), startAtS: gap.from, layout: a.track === 3 ? "pip" : a.layout ?? "pip", ...(a.track === 3 ? {track: 3 as const, x:.28, y:.70} : {}) };
  return withOverlays(cfg, [...(cfg.overlays ?? []), o]);
}

export type OverlayPatch = Partial<Omit<StudioOverlay, "id" | "mediaId" | "sourceDurationS">>;

/** Atualiza um clipe da trilha sem invadir o vizinho: início/fim são limitados ao espaço livre. */
export function updateOverlay(cfg: StudioConfig, id: string, patch: OverlayPatch): StudioConfig {
  const list = cfg.overlays ?? [];
  const i = list.findIndex((o) => o.id === id);
  if (i < 0) return cfg;
  const cur = list[i]!;
  const lane = (cfg.overlays ?? []).filter(o => (o.track ?? 2) === (cur.track ?? 2));
  const j = lane.findIndex(o=>o.id===id);
  const prevEnd = j > 0 ? overlayEnd(lane[j - 1]!) : 0;
  const nextStart = j + 1 < lane.length ? lane[j + 1]!.startAtS : totalOf(cfg);
  const n = { ...cur, ...patch };
  n.inS = clamp(num(n.inS, cur.inS), 0, cur.sourceDurationS);
  n.outS = clamp(num(n.outS, cur.outS), n.inS, cur.sourceDurationS);
  n.startAtS = clamp(num(n.startAtS, cur.startAtS), prevEnd, Math.max(prevEnd, nextStart - MIN_OVERLAY_S));
  if (n.startAtS + (n.outS - n.inS) > nextStart) n.outS = n.inS + (nextStart - n.startAtS);
  if (n.outS - n.inS < MIN_OVERLAY_S) return cfg;
  return withOverlays(cfg, list.map((o, k) => (k === i ? n : o)));
}

export function removeOverlay(cfg: StudioConfig, id: string): StudioConfig {
  return withOverlays(cfg, (cfg.overlays ?? []).filter((o) => o.id !== id));
}
