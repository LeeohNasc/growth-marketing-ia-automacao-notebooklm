import { normalizeSfxList, type StudioSfx } from "./sfx";
import { clipSpeed, freezeLength, normalizeAdvanced, sourceAt, type ClipAdvanced, type ClipKeyframe } from "./advanced";
/**
 * Zellon AI Studio — linha do tempo de vídeos curtos. Regras puras, sem I/O.
 * Usadas pela prévia E pelo arquivo final (mesmas contas = mesmo resultado).
 *
 * Modelo NÃO destrutivo: cada clipe aponta para um vídeo da Biblioteca (`mediaId`) e guarda só o trecho
 * (inS–outS) e os ajustes; os arquivos de origem nunca são alterados.
 * Saída: 30 fps, formato do projeto (9:16 padrão, 1:1, 4:5, 16:9). Clipes tocam em sequência, na ordem da lista.
 */

import { MAX_TEXTS, normalizeText, normalizeTexts, type StudioText } from "./text";
import { normalizeColor, type ClipColor } from "./color";
import { DUCK_ATTACK_S, DUCK_RELEASE_S, MAX_CLIP_FADE_S, fadeEnvelope, normalizeAudio, normalizeGain, trackMuted, type StudioAudio } from "./audio";

export const STUDIO_OUTPUT = { width: 1080, height: 1920, fps: 30 } as const;

/**
 * M4 — formatos de saída. O quadro (prévia E arquivo) tem as proporções do formato; o enquadramento "cover" de cada
 * clipe (zoom/posição) e os textos (coordenadas relativas) se adaptam sem mudar a configuração.
 * Tamanho cheio = lado menor 1080 px; "reduzido" = 2/3 (lado menor 720 px).
 */
export const STUDIO_FORMATS = ["9:16", "1:1", "4:5", "16:9"] as const;
export type StudioFormat = (typeof STUDIO_FORMATS)[number];
export const STUDIO_FORMAT_LABEL: Record<StudioFormat, string> = {
  "9:16": "Vertical 9:16 (Reels, TikTok, Shorts)",
  "1:1": "Quadrado 1:1 (feed)",
  "4:5": "Retrato 4:5 (feed Instagram)",
  "16:9": "Horizontal 16:9 (YouTube)",
};
const FORMAT_FULL: Record<StudioFormat, { width: number; height: number }> = {
  "9:16": { width: 1080, height: 1920 },
  "1:1": { width: 1080, height: 1080 },
  "4:5": { width: 1080, height: 1350 },
  "16:9": { width: 1920, height: 1080 },
};
export const studioFormat = (cfg: Pick<StudioConfig, "format">): StudioFormat => cfg.format ?? "9:16";
/** Tamanho do quadro: `resolution` 1920 = cheio, 1280 = reduzido (nomes mantidos por compatibilidade com o 9:16). */
export function studioOutputSize(format: StudioFormat | undefined, resolution: 1920 | 1280 = 1920): { width: number; height: number } {
  const f = FORMAT_FULL[format ?? "9:16"] ?? FORMAT_FULL["9:16"];
  if (resolution === 1920) return { ...f };
  const even = (v: number) => Math.round((v * 2) / 3 / 2) * 2;
  return { width: even(f.width), height: even(f.height) };
}
export function setStudioFormat(cfg: StudioConfig, format: StudioFormat): StudioConfig {
  const { format: _old, ...rest } = cfg;
  return format === "9:16" ? rest : { ...rest, format };
}
/** Clipe mais curto permitido (s) — evita pedaços invisíveis ao cortar/dividir. */
import { normalizeOverlays, overlayDuration, type StudioOverlay } from "./overlay";

export const MIN_CLIP_S = 0.2;
export const MAX_CLIPS = 60;
export const MAX_TOTAL_S = 900;
/**
 * Uma exportação roda na aba do navegador. Se a aba fechar no meio, o projeto fica "renderizando"
 * no banco. Depois deste prazo (bem acima do pior caso medido: 15 min de vídeo levam cerca de 21 min)
 * o estado é tratado como interrompido.
 */
export const STUDIO_STALE_RENDER_S = 3600;
/**
 * Taxa média do arquivo exportado (vídeo + áudio), em Mbit/s, MEDIDA na homologação
 * (e2e-render/studio-long.spec.ts, Chromium, H.264 do navegador): a taxa segue a meta do codificador,
 * quase independente do conteúdo. Usada para avisar ANTES de renderizar que o arquivo passaria do
 * limite de envio, em vez de falhar depois de minutos de trabalho.
 */
export const STUDIO_EXPORT_MBPS: Record<"1920-high" | "1920-medium" | "1280-high" | "1280-medium", number> = {
  "1920-high": 4.0,
  "1920-medium": 2.55,
  "1280-high": 1.94,
  "1280-medium": 1.26,
};
const EXPORT_MARGIN = 1.08; // folga para variação do codificador entre navegadores
export function estimateStudioExportBytes(totalS: number, resolution: 1920 | 1280, quality: "high" | "medium"): number {
  return Math.ceil(((totalS * STUDIO_EXPORT_MBPS[`${resolution}-${quality}`] * 1e6) / 8) * EXPORT_MARGIN);
}
/** Maior duração (s) que cabe em `limitBytes` com essas opções. */
export function maxStudioSecondsFor(limitBytes: number, resolution: 1920 | 1280, quality: "high" | "medium"): number {
  return Math.floor((limitBytes * 8) / (STUDIO_EXPORT_MBPS[`${resolution}-${quality}`] * 1e6 * EXPORT_MARGIN));
}
export const isStaleStudioRender = (status: string, startedAt: string | null, now = Date.now()) =>
  status === "rendering" && (!startedAt || now - Date.parse(startedAt) > STUDIO_STALE_RENDER_S * 1000);
export const MIN_TOTAL_S = 1;

export type StudioClip = ClipAdvanced & {
  id: string;
  mediaId: string;
  /** Duração do vídeo de origem (s), lida ao adicionar; limita o corte. */
  sourceDurationS: number;
  /** Trecho usado da origem (s). */
  inS: number;
  outS: number;
  /** 0–2 (100% = 1). */
  volume: number;
  muted: boolean;
  /** Enquadramento "cover": 1 = preenche exatamente; até 3×. Posição -1…1. */
  zoom: number;
  offsetX: number;
  offsetY: number;
  /** Filtro/correção de cor (ausente = original). Aplicado igual na prévia e no arquivo final. */
  color?: ClipColor;
  /** Fade de entrada/saída do áudio do clipe (s; ausente = sem fade). */
  fadeInS?: number;
  fadeOutS?: number;
};

export type StudioMusic = {
  /** Áudio enviado pela pessoa (mídia da Biblioteca com faixa de áudio). */
  mediaId: string;
  name: string | null;
  sourceDurationS: number;
  /** Trecho usado da música (s). */
  inS: number;
  outS: number;
  /** Onde a música começa na linha do tempo (s). */
  startAtS: number;
  volume: number;
  fadeInS: number;
  fadeOutS: number;
};

/** `audio` ausente = volume geral 100%, sem normalização. */
export type StudioConfig = {
  version: 1;
  clips: StudioClip[];
  music: StudioMusic | null;
  audio?: StudioAudio;
  texts?: StudioText[];
  /** ausente = 9:16 (projetos anteriores ao M4) */
  format?: StudioFormat;
  /** Marca d'água: imagem da Biblioteca num canto, o vídeo todo (ausente = sem marca). */
  watermark?: StudioWatermark;
  /** 2ª trilha de vídeo (PiP / tela dividida), em tempo absoluto; ausente = sem sobreposição. */
  overlays?: StudioOverlay[];
  /** Efeitos sonoros (Creative Library V2), em tempo absoluto; ausente = nenhum (projetos antigos). */
  sfx?: StudioSfx[];
};

export const WATERMARK_POSITIONS = ["tl", "tr", "bl", "br"] as const;
export type WatermarkPosition = (typeof WATERMARK_POSITIONS)[number];
export type StudioWatermark = {
  mediaId: string;
  position: WatermarkPosition;
  /** Largura da marca em fração da largura do vídeo (0,06–0,4). */
  size: number;
  /** 0,1–1. */
  opacity: number;
  free?: boolean; x?: number; y?: number; rotation?: number; startS?: number; endS?: number;
};
export const WATERMARK_DEFAULT: Omit<StudioWatermark, "mediaId"> = { position: "br", size: 0.18, opacity: 0.85 };
/** Margem até a borda, em fração do lado menor do vídeo. */
export const WATERMARK_MARGIN = 0.04;

export const EMPTY_STUDIO: StudioConfig = { version: 1, clips: [], music: null };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
/** Arredonda a milissegundos (evita lixo de ponto flutuante no JSON e nas comparações). */
const ms = (v: number) => Math.round(v * 1000) / 1000;

export const clipDuration = (c: Pick<StudioClip, "inS" | "outS"> & ClipAdvanced) => freezeLength(c) || Math.max(0, c.outS - c.inS) / clipSpeed(c);
export const totalDuration = (cfg: StudioConfig) => ms(cfg.clips.reduce((a, c) => a + clipDuration(c), 0));

/** Início de cada clipe na linha do tempo (s). */
export function clipStarts(cfg: StudioConfig): number[] {
  const out: number[] = [];
  let t = 0;
  for (const c of cfg.clips) {
    out.push(ms(t));
    t += clipDuration(c);
  }
  return out;
}

export type Located = { index: number; clip: StudioClip; startAtS: number; localS: number; sourceS: number };

/**
 * Qual clipe aparece no tempo `t` e em que instante da origem.
 * Fronteira exata pertence ao clipe seguinte; depois do fim, mostra o último quadro do último clipe.
 */
export function locate(cfg: StudioConfig, t: number): Located | null {
  if (cfg.clips.length === 0) return null;
  let start = 0;
  for (let i = 0; i < cfg.clips.length; i++) {
    const c = cfg.clips[i]!;
    const d = clipDuration(c);
    if (t < start + d - 1e-9 || i === cfg.clips.length - 1) {
      const local = clamp(t - start, 0, Math.max(0, d - 1e-3));
      return { index: i, clip: c, startAtS: start, localS: local, sourceS: sourceAt(c, local) };
    }
    start += d;
  }
  return null;
}

const replace = (cfg: StudioConfig, clips: StudioClip[]): StudioConfig => ({ ...cfg, clips });
const idx = (cfg: StudioConfig, id: string) => cfg.clips.findIndex((c) => c.id === id);

/** Novo clipe com o vídeo inteiro e ajustes neutros. */
export function makeClip(id: string, mediaId: string, sourceDurationS: number): StudioClip {
  const d = Math.max(0, num(sourceDurationS, 0));
  return { id, mediaId, sourceDurationS: ms(d), inS: 0, outS: ms(d), volume: 1, muted: false, zoom: 1, offsetX: 0, offsetY: 0 };
}

/** Acrescenta (ou insere na posição `at`) um clipe. Respeita o limite de clipes. */
export function addClip(cfg: StudioConfig, clip: StudioClip, at = cfg.clips.length): StudioConfig {
  if (cfg.clips.length >= MAX_CLIPS || clipDuration(clip) < MIN_CLIP_S) return cfg;
  const clips = [...cfg.clips];
  clips.splice(clamp(at, 0, clips.length), 0, clip);
  return replace(cfg, clips);
}

/**
 * Divide o clipe sob o tempo `t` da linha do tempo em dois. Não divide a menos de MIN_CLIP_S das bordas
 * (devolve a mesma configuração). `newId` vai para a segunda metade.
 */
export function splitAt(cfg: StudioConfig, t: number, newId: string): StudioConfig {
  const at = locate(cfg, t);
  if (!at || cfg.clips.length >= MAX_CLIPS) return cfg;
  const c = at.clip;
  if (freezeLength(c)) {
    const left = ms(t - at.startAtS), right = ms(clipDuration(c) - left);
    if (left < MIN_CLIP_S || right < MIN_CLIP_S) return cfg;
    const clips = [...cfg.clips];
    const first = { ...c, transition: undefined };
    clips.splice(at.index, 1, { ...first, freezeS: left }, { ...c, id: newId, freezeS: right });
    return replace(cfg, clips);
  }
  const cut = ms(c.inS + (t - at.startAtS) * clipSpeed(c));
  if (cut - c.inS < MIN_CLIP_S || c.outS - cut < MIN_CLIP_S) return cfg;
  const clips = [...cfg.clips];
  // O fade de entrada fica na primeira parte; o de saída, na segunda (o corte não cria fades no meio).
  const { fadeOutS: _fo, transition: _transition, ...first } = c;
  void _transition;
  const { fadeInS: _fi, ...second } = c;
  void _fo;
  void _fi;
  clips.splice(at.index, 1, { ...first, outS: cut }, { ...second, id: newId, inS: cut });
  return replace(cfg, clips);
}

/** Corta início/fim de um clipe (s da ORIGEM), sem sair do vídeo e sem ficar menor que MIN_CLIP_S. */
export function trimClip(cfg: StudioConfig, id: string, patch: { inS?: number; outS?: number }): StudioConfig {
  const i = idx(cfg, id);
  if (i < 0) return cfg;
  const c = cfg.clips[i]!;
  if (freezeLength(c)) return cfg;
  let inS = clamp(num(patch.inS, c.inS), 0, c.sourceDurationS);
  let outS = clamp(num(patch.outS, c.outS), 0, c.sourceDurationS);
  if (patch.inS !== undefined) inS = Math.min(inS, outS - MIN_CLIP_S);
  if (patch.outS !== undefined) outS = Math.max(outS, inS + MIN_CLIP_S);
  inS = clamp(inS, 0, c.sourceDurationS);
  outS = clamp(outS, 0, c.sourceDurationS);
  if (outS - inS < MIN_CLIP_S - 1e-9) return cfg;
  const clips = [...cfg.clips];
  clips[i] = { ...c, inS: ms(inS), outS: ms(outS) };
  return replace(cfg, clips);
}

/** Move um clipe para a posição `to` (reordenar). */
export function moveClip(cfg: StudioConfig, id: string, to: number): StudioConfig {
  const i = idx(cfg, id);
  if (i < 0) return cfg;
  const j = clamp(Math.round(to), 0, cfg.clips.length - 1);
  if (i === j) return cfg;
  const clips = [...cfg.clips];
  const [c] = clips.splice(i, 1);
  clips.splice(j, 0, c!);
  return replace(cfg, clips);
}

/** Duplica o clipe logo depois dele mesmo. */
export function duplicateClip(cfg: StudioConfig, id: string, newId: string): StudioConfig {
  const i = idx(cfg, id);
  if (i < 0 || cfg.clips.length >= MAX_CLIPS) return cfg;
  const clips = [...cfg.clips];
  clips.splice(i + 1, 0, { ...cfg.clips[i]!, id: newId });
  return replace(cfg, clips);
}

/** Insere uma pausa visual sem substituir o original. */
export function freezeAt(cfg: StudioConfig, t: number, splitId: string, freezeId: string, seconds = 2): StudioConfig {
  const loc = locate(cfg, t);
  if (!loc || freezeLength(loc.clip) || cfg.clips.length >= MAX_CLIPS - 1 || totalDuration(cfg) + seconds > MAX_TOTAL_S) return cfg;
  const c = loc.clip, split = splitAt(cfg, t, splitId);
  const at = split === cfg ? (loc.localS < clipDuration(c) / 2 ? loc.index : loc.index + 1) : loc.index + 1;
  const begin = Math.min(loc.sourceS, Math.max(0, c.sourceDurationS - MIN_CLIP_S));
  const freeze = { ...c, id: freezeId, inS: ms(begin), outS: ms(Math.min(c.sourceDurationS, begin + MIN_CLIP_S)),
    freezeS: ms(clamp(seconds, .2, 30)), freezeFrameS: loc.sourceS, muted: true, transition: undefined };
  return addClip(split, freeze, at);
}
export function updateAdvanced(cfg: StudioConfig, id: string, patch: Partial<ClipAdvanced>): StudioConfig {
  const i = idx(cfg, id);
  if (i < 0) return cfg;
  const { speed, freezeS, freezeFrameS, rotation, opacity, transition, keyframes, ...base } = cfg.clips[i]!;
  const next = { ...base, ...normalizeAdvanced({ ...{speed,freezeS,freezeFrameS,rotation,opacity,transition,keyframes}, ...patch, sourceDurationS: base.sourceDurationS }) };
  const clips = [...cfg.clips]; clips[i] = next;
  const result = replace(cfg, clips);
  return totalDuration(result) <= MAX_TOTAL_S ? result : cfg;
}
export function setClipKeyframe(cfg: StudioConfig, id: string, frame: ClipKeyframe): StudioConfig {
  const c = cfg.clips.find(x => x.id === id); if (!c) return cfg;
  return updateAdvanced(cfg, id, { keyframes: [...(c.keyframes ?? []).filter(k => Math.abs(k.sourceS - frame.sourceS) > .01), frame] });
}

/** Recorte revisado pelo usuário, em segundos da origem; preserva os trechos ao redor. */
export function removeSourceRange(cfg: StudioConfig, id: string, from: number, to: number, splitId: string): StudioConfig {
  const i = idx(cfg, id);
  if (i < 0 || !Number.isFinite(from) || !Number.isFinite(to)) return cfg;
  const c = cfg.clips[i]!;
  if (freezeLength(c)) return cfg;
  const a = ms(clamp(from, c.inS, c.outS)), b = ms(clamp(to, c.inS, c.outS));
  if (b - a < MIN_CLIP_S) return cfg;
  const left = a - c.inS >= MIN_CLIP_S, right = c.outS - b >= MIN_CLIP_S;
  if (left && right && cfg.clips.length >= MAX_CLIPS) return cfg;
  if (!left && !right && cfg.clips.length === 1) return cfg;
  const parts: StudioClip[] = [];
  if (left) parts.push({ ...c, outS: a, ...(right ? {fadeOutS: undefined, transition: undefined} : {}) });
  if (right) parts.push({ ...c, id: left ? splitId : c.id, inS: b, ...(left ? {fadeInS: undefined} : {}) });
  const clips = [...cfg.clips]; clips.splice(i, 1, ...parts);
  return replace(cfg, clips);
}

export function removeClip(cfg: StudioConfig, id: string): StudioConfig {
  return idx(cfg, id) < 0 ? cfg : replace(cfg, cfg.clips.filter((c) => c.id !== id));
}

/** Ajustes do clipe (volume, mudo, enquadramento), dentro das faixas válidas. */
export function updateClip(
  cfg: StudioConfig,
  id: string,
  patch: Partial<Pick<StudioClip, "volume" | "muted" | "zoom" | "offsetX" | "offsetY" | "fadeInS" | "fadeOutS">>,
): StudioConfig {
  const i = idx(cfg, id);
  if (i < 0) return cfg;
  const { fadeInS: fi0, fadeOutS: fo0, ...c } = cfg.clips[i]!;
  const clips = [...cfg.clips];
  clips[i] = {
    ...c,
    ...fades(num(patch.fadeInS, fi0 ?? 0), num(patch.fadeOutS, fo0 ?? 0)),
    volume: clamp(num(patch.volume, c.volume), 0, 2),
    muted: typeof patch.muted === "boolean" ? patch.muted : c.muted,
    zoom: clamp(num(patch.zoom, c.zoom), 1, 3),
    offsetX: clamp(num(patch.offsetX, c.offsetX), -1, 1),
    offsetY: clamp(num(patch.offsetY, c.offsetY), -1, 1),
  };
  return replace(cfg, clips);
}

/** Fades válidos; zero = chave ausente (config enxuta e igual à de projetos antigos). */
const fades = (fi: number, fo: number) => {
  const a = ms(clamp(fi, 0, MAX_CLIP_FADE_S));
  const b = ms(clamp(fo, 0, MAX_CLIP_FADE_S));
  return { ...(a > 0 ? { fadeInS: a } : {}), ...(b > 0 ? { fadeOutS: b } : {}) };
};

/** Volume geral, normalização e medições de loudness do projeto. */
export function setStudioAudio(cfg: StudioConfig, patch: Partial<StudioAudio>): StudioConfig {
  const cur = cfg.audio ?? { master: 1, normalize: false, targetLufs: -14, loudness: {} };
  const next = normalizeAudio({ ...cur, ...patch, loudness: { ...cur.loudness, ...(patch.loudness ?? {}) } }, studioMediaIds(cfg));
  const { audio: _old, ...rest } = cfg;
  void _old;
  return next ? { ...rest, audio: next } : rest;
}

/** Copia os fades de um clipe para todos. */
export function applyFadesToAll(cfg: StudioConfig, fromId: string): StudioConfig {
  const src = cfg.clips.find((c) => c.id === fromId);
  if (!src) return cfg;
  return replace(
    cfg,
    cfg.clips.map(({ fadeInS: _a, fadeOutS: _b, ...rest }) => {
      void _a;
      void _b;
      return { ...rest, ...fades(src.fadeInS ?? 0, src.fadeOutS ?? 0) };
    }),
  );
}

/** Define (ou remove, com `null`/neutro) a cor de um clipe. */
export function setClipColor(cfg: StudioConfig, id: string, color: ClipColor | null): StudioConfig {
  const i = idx(cfg, id);
  if (i < 0) return cfg;
  const clips = [...cfg.clips];
  const { color: _old, ...rest } = cfg.clips[i]!;
  void _old;
  const c = normalizeColor(color);
  clips[i] = c ? { ...rest, color: c } : rest;
  return replace(cfg, clips);
}

/** Copia a cor de um clipe para todos os clipes. */
export function applyColorToAll(cfg: StudioConfig, fromId: string): StudioConfig {
  const src = cfg.clips.find((c) => c.id === fromId);
  if (!src) return cfg;
  const c = normalizeColor(src.color);
  return replace(
    cfg,
    cfg.clips.map(({ color: _old, ...rest }) => {
      void _old;
      return c ? { ...rest, color: c } : rest;
    }),
  );
}

// ---------------------------------------------------------------- música de fundo

export function makeMusic(mediaId: string, name: string | null, sourceDurationS: number): StudioMusic {
  const d = ms(Math.max(0, num(sourceDurationS, 0)));
  return { mediaId, name, sourceDurationS: d, inS: 0, outS: d, startAtS: 0, volume: 0.6, fadeInS: 0, fadeOutS: 1 };
}

/** Ajusta a música dentro das faixas válidas (corte, posição, volume e fades). */
export function updateMusic(cfg: StudioConfig, patch: Partial<Omit<StudioMusic, "mediaId" | "name" | "sourceDurationS">>): StudioConfig {
  const m = cfg.music;
  if (!m) return cfg;
  let inS = clamp(num(patch.inS, m.inS), 0, m.sourceDurationS);
  let outS = clamp(num(patch.outS, m.outS), 0, m.sourceDurationS);
  if (patch.inS !== undefined) inS = Math.min(inS, Math.max(0, outS - MIN_CLIP_S));
  if (patch.outS !== undefined) outS = Math.max(outS, Math.min(m.sourceDurationS, inS + MIN_CLIP_S));
  return {
    ...cfg,
    music: {
      ...m,
      inS: ms(inS),
      outS: ms(outS),
      startAtS: ms(clamp(num(patch.startAtS, m.startAtS), 0, MAX_TOTAL_S)),
      volume: clamp(num(patch.volume, m.volume), 0, 2),
      fadeInS: ms(clamp(num(patch.fadeInS, m.fadeInS), 0, 10)),
      fadeOutS: ms(clamp(num(patch.fadeOutS, m.fadeOutS), 0, 10)),
    },
  };
}

/** Janela em que a música toca na linha do tempo: [início, fim), limitada ao fim do vídeo. */
export function musicWindow(cfg: StudioConfig): { from: number; to: number } | null {
  const m = cfg.music;
  if (!m) return null;
  const total = totalDuration(cfg);
  const from = Math.min(m.startAtS, total);
  const to = Math.min(total, m.startAtS + Math.max(0, m.outS - m.inS));
  return to - from > 1e-3 ? { from, to } : null;
}

/** Instante da música (s da origem) no tempo `t` do vídeo; null = a música não toca nesse instante. */
export function musicSourceTime(cfg: StudioConfig, t: number): number | null {
  const w = musicWindow(cfg);
  if (!w || t < w.from || t >= w.to) return null;
  return cfg.music!.inS + (t - w.from);
}

/**
 * Ganho da música no tempo `t` (volume × fades). Fade de entrada a partir do início da janela; fade de saída
 * terminando no fim da janela (fim da música ou do vídeo, o que vier primeiro). Fades maiores que a janela
 * são reduzidos proporcionalmente para não se sobreporem.
 */
export function musicGainAt(cfg: StudioConfig, t: number): number {
  const w = musicWindow(cfg);
  const m = cfg.music;
  if (!w || !m || t < w.from || t >= w.to) return 0;
  const len = w.to - w.from;
  const scale = m.fadeInS + m.fadeOutS > len ? len / (m.fadeInS + m.fadeOutS) : 1;
  const fi = m.fadeInS * scale;
  const fo = m.fadeOutS * scale;
  let g = 1;
  if (fi > 0 && t - w.from < fi) g = Math.min(g, (t - w.from) / fi);
  if (fo > 0 && w.to - t < fo) g = Math.min(g, (w.to - t) / fo);
  return clamp(g, 0, 1) * m.volume * (trackMuted(cfg.audio, "music") ? 0 : 1) * duckGainAt(cfg, t);
}

const duckCache = new WeakMap<StudioConfig, [number, number][]>();
/**
 * Trechos da LINHA DO TEMPO em que algum clipe com áudio audível tem som (a partir de `audio.speech`, em segundos da
 * origem). Derivado dos clipes a cada configuração: cortar, mover ou mudar a velocidade mantém os trechos certos.
 */
export function duckRegions(cfg: StudioConfig): [number, number][] {
  const hit = duckCache.get(cfg);
  if (hit) return hit;
  const out: [number, number][] = [];
  const speech = cfg.audio?.speech;
  if (speech && !trackMuted(cfg.audio, "video")) {
    const starts = clipStarts(cfg);
    cfg.clips.forEach((c, i) => {
      if (clipGain(c) === 0 || freezeLength(c)) return;
      const sp = clipSpeed(c);
      for (const [a, b] of speech[c.mediaId] ?? []) {
        const from = Math.max(a, c.inS), to = Math.min(b, c.outS);
        if (to > from) out.push([starts[i]! + (from - c.inS) / sp, starts[i]! + (to - c.inS) / sp]);
      }
    });
  }
  out.sort((x, y) => x[0] - y[0]);
  const merged: [number, number][] = [];
  for (const r of out) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1] + DUCK_ATTACK_S + DUCK_RELEASE_S) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  duckCache.set(cfg, merged);
  return merged;
}

/** Ganho da música pela redução automática: 1 fora da fala; 1 − duck dentro; rampas lineares de ataque e liberação. */
export function duckGainAt(cfg: StudioConfig, t: number): number {
  const duck = cfg.audio?.duck ?? 0;
  if (!duck) return 1;
  const regions = duckRegions(cfg);
  if (!regions.length) return 1;
  // busca binária do último trecho que começa antes de t + ataque
  let lo = 0, hi = regions.length - 1, k = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (regions[mid]![0] - DUCK_ATTACK_S <= t) { k = mid; lo = mid + 1; } else hi = mid - 1;
  }
  let env = 0;
  for (const j of [k, k + 1]) {
    const r = regions[j];
    if (!r) continue;
    const [a, b] = r;
    const e = t < a ? 1 - (a - t) / DUCK_ATTACK_S : t <= b ? 1 : 1 - (t - b) / DUCK_RELEASE_S;
    env = Math.max(env, clamp(e, 0, 1));
  }
  return 1 - duck * env;
}

/** Ganho do áudio original do clipe (0 se mudo). */
export const clipGain = (c: Pick<StudioClip, "volume" | "muted">) => (c.muted ? 0 : c.volume);

/**
 * Ganho do áudio do clipe no instante `localS` do clipe: volume × fade × normalização (sem o volume geral,
 * que vale para a mistura inteira — ver `masterGain`).
 */
export function clipGainAt(cfg: StudioConfig, c: StudioClip, localS: number): number {
  if (freezeLength(c) || trackMuted(cfg.audio, "video")) return 0;
  const g = clipGain(c);
  if (g === 0) return 0;
  return g * fadeEnvelope(localS, clipDuration(c), c.fadeInS, c.fadeOutS) * normalizeGain(cfg.audio, c.mediaId);
}

// ---------------------------------------------------------------- validação e normalização

export type StudioSourceInfo = { durationS: number; hasAudio: boolean; width: number; height: number };
export type StudioIssue = { code: string; message: string; blocking: boolean };

/** Bloqueios e avisos antes de exportar. `sources` por mediaId (null = não encontrado/ilegível). */
export function validateStudio(cfg: StudioConfig, sources: Record<string, StudioSourceInfo | null>): StudioIssue[] {
  const out: StudioIssue[] = [];
  if (cfg.clips.length === 0) return [{ code: "empty", message: "Adicione pelo menos um vídeo à linha do tempo.", blocking: true }];
  const total = totalDuration(cfg);
  if (total < MIN_TOTAL_S) out.push({ code: "too_short", message: "O vídeo final teria menos de 1 segundo.", blocking: true });
  if (total > MAX_TOTAL_S) out.push({ code: "too_long", message: "O vídeo final passaria de 15 minutos. Corte ou remova clipes.", blocking: true });
  const seen = new Set<string>();
  cfg.clips.forEach((c, i) => {
    const s = sources[c.mediaId];
    if (!s) {
      if (!seen.has(c.mediaId)) out.push({ code: `missing_${c.mediaId}`, message: `O vídeo do clipe ${i + 1} não está mais disponível na Biblioteca.`, blocking: true });
      seen.add(c.mediaId);
      return;
    }
    if (!(s.width > 0 && s.height > 0)) {
      if (!seen.has(c.mediaId)) out.push({ code: `not_video_${c.mediaId}`, message: `O clipe ${i + 1} aponta para um arquivo sem imagem (só áudio). Use-o como música.`, blocking: true });
      seen.add(c.mediaId);
      return;
    }
    if (c.outS > s.durationS + 0.05) out.push({ code: `range_${c.id}`, message: `O corte do clipe ${i + 1} passa do fim do vídeo.`, blocking: true });
  });
  (cfg.overlays ?? []).forEach((o, i) => {
    const s = sources[o.mediaId];
    if (!s) {
      if (!seen.has(o.mediaId)) out.push({ code: `missing_${o.mediaId}`, message: `O vídeo da sobreposição ${i + 1} não está mais disponível na Biblioteca.`, blocking: true });
      seen.add(o.mediaId);
    } else if (!(s.width > 0 && s.height > 0)) {
      out.push({ code: `overlay_not_video_${o.id}`, message: `A sobreposição ${i + 1} aponta para um arquivo sem imagem.`, blocking: true });
    } else if (o.outS > s.durationS + 0.05) {
      out.push({ code: `overlay_range_${o.id}`, message: `O corte da sobreposição ${i + 1} passa do fim do vídeo.`, blocking: true });
    } else if (o.startAtS + overlayDuration(o) > total + 0.05) {
      out.push({ code: `overlay_after_end_${o.id}`, message: `A sobreposição ${i + 1} passa do fim do vídeo e será cortada.`, blocking: false });
    }
  });
  if (cfg.music) {
    const s = sources[cfg.music.mediaId];
    if (!s) out.push({ code: "music_missing", message: "A música de fundo não está mais disponível na Biblioteca.", blocking: true });
    else if (!s.hasAudio) out.push({ code: "music_no_audio", message: "O arquivo escolhido como música não tem áudio.", blocking: true });
    if (cfg.music.startAtS >= total) out.push({ code: "music_after_end", message: "A música começa depois do fim do vídeo e não vai tocar.", blocking: false });
  }
  return out;
}

/** Normaliza uma configuração vinda do banco (valores fora da faixa viram o padrão; clipes inválidos saem). */
export function normalizeStudio(raw: unknown): StudioConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<StudioConfig>;
  const clips: StudioClip[] = [];
  const ids = new Set<string>();
  for (const x of Array.isArray(r.clips) ? r.clips.slice(0, MAX_CLIPS) : []) {
    const c = (x && typeof x === "object" ? x : {}) as Partial<StudioClip>;
    if (typeof c.id !== "string" || !c.id || ids.has(c.id) || typeof c.mediaId !== "string" || !c.mediaId) continue;
    const dur = Math.max(0, num(c.sourceDurationS, 0));
    const inS = clamp(num(c.inS, 0), 0, dur);
    const outS = clamp(num(c.outS, dur), inS, dur);
    if (outS - inS < MIN_CLIP_S - 1e-9) continue;
    ids.add(c.id);
    const color = normalizeColor(c.color);
    clips.push({
      id: c.id,
      mediaId: c.mediaId,
      sourceDurationS: ms(dur),
      inS: ms(inS),
      outS: ms(outS),
      volume: clamp(num(c.volume, 1), 0, 2),
      muted: c.muted === true,
      zoom: clamp(num(c.zoom, 1), 1, 3),
      offsetX: clamp(num(c.offsetX, 0), -1, 1),
      offsetY: clamp(num(c.offsetY, 0), -1, 1),
      ...normalizeAdvanced({ ...c, sourceDurationS: dur }),
      ...(color ? { color } : {}),
      ...fades(num(c.fadeInS, 0), num(c.fadeOutS, 0)),
    });
  }
  let music: StudioMusic | null = null;
  const m = (r.music && typeof r.music === "object" ? r.music : null) as Partial<StudioMusic> | null;
  if (m && typeof m.mediaId === "string" && m.mediaId) {
    const dur = Math.max(0, num(m.sourceDurationS, 0));
    const inS = clamp(num(m.inS, 0), 0, dur);
    const outS = clamp(num(m.outS, dur), inS, dur);
    if (outS - inS >= MIN_CLIP_S - 1e-9) {
      music = {
        mediaId: m.mediaId,
        name: typeof m.name === "string" ? m.name.slice(0, 200) : null,
        sourceDurationS: ms(dur),
        inS: ms(inS),
        outS: ms(outS),
        startAtS: ms(clamp(num(m.startAtS, 0), 0, MAX_TOTAL_S)),
        volume: clamp(num(m.volume, 0.6), 0, 2),
        fadeInS: ms(clamp(num(m.fadeInS, 0), 0, 10)),
        fadeOutS: ms(clamp(num(m.fadeOutS, 1), 0, 10)),
      };
    }
  }
  const base: StudioConfig = { version: 1, clips, music };
  const audio = normalizeAudio(r.audio, studioMediaIds(base));
  const texts = normalizeTexts(r.texts);
  const format = (STUDIO_FORMATS as readonly unknown[]).includes(r.format) && r.format !== "9:16" ? (r.format as StudioFormat) : null;
  const watermark = normalizeWatermark(r.watermark);
  const overlays = normalizeOverlays(r.overlays, totalDuration(base));
  const sfx = normalizeSfxList(r.sfx);
  return {
    ...base,
    ...(audio ? { audio } : {}),
    ...(texts.length ? { texts } : {}),
    ...(format ? { format } : {}),
    ...(watermark ? { watermark } : {}),
    ...(overlays.length ? { overlays } : {}),
    ...(sfx.length ? { sfx } : {}),
  };
}

// ---------------------------------------------------------------- marca d'água

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeWatermark(raw: unknown): StudioWatermark | null {
  const w = (raw && typeof raw === "object" ? raw : null) as Partial<StudioWatermark> | null;
  if (!w || typeof w.mediaId !== "string" || !UUID_RE.test(w.mediaId)) return null;
  return {
    mediaId: w.mediaId,
    position: (WATERMARK_POSITIONS as readonly unknown[]).includes(w.position) ? (w.position as WatermarkPosition) : WATERMARK_DEFAULT.position,
    size: Math.round(clamp(num(w.size, WATERMARK_DEFAULT.size), 0.06, w.free === true ? 0.9 : 0.4) * 1000) / 1000,
    opacity: Math.round(clamp(num(w.opacity, WATERMARK_DEFAULT.opacity), 0.1, 1) * 100) / 100,
    ...(w.free === true ? {free: true, x: ms(clamp(num(w.x, .5), 0, 1)), y: ms(clamp(num(w.y, .5), 0, 1)), rotation: ms(clamp(num(w.rotation, 0), -180, 180)), startS: ms(clamp(num(w.startS, 0), 0, MAX_TOTAL_S)), ...(typeof w.endS === "number" && Number.isFinite(w.endS) ? {endS: ms(clamp(w.endS, Math.min(MAX_TOTAL_S, num(w.startS, 0) + .1), MAX_TOTAL_S))} : {})} : {}),
  };
}

/** Define (ou remove, com null) a marca d'água; valores fora da faixa são ajustados. */
export function setWatermark(cfg: StudioConfig, wm: Partial<StudioWatermark> | null): StudioConfig {
  const { watermark: old, ...rest } = cfg;
  if (!wm) return rest;
  const next = normalizeWatermark({ ...WATERMARK_DEFAULT, ...old, ...wm });
  return next ? { ...rest, watermark: next } : rest;
}

/** Retângulo da marca no quadro W×H (mesma conta na prévia e no arquivo final). Mantém a proporção da imagem. */
export function watermarkRect(wm: Pick<StudioWatermark, "position" | "size" | "free" | "x" | "y">, img: { width: number; height: number }, W: number, H: number) {
  if (!(img.width > 0 && img.height > 0)) return null;
  const w = Math.round(wm.free ? Math.min(W * wm.size, H * img.width / img.height) : W * wm.size);
  const h = Math.max(1, Math.round((w * img.height) / img.width));
  if (wm.free) return { x: Math.round(clamp((wm.x ?? .5) * W - w / 2, 0, W-w)), y: Math.round(clamp((wm.y ?? .5) * H - h / 2, 0, H-h)), w, h };
  const m = Math.round(Math.min(W, H) * WATERMARK_MARGIN);
  const x = wm.position.endsWith("l") ? m : W - m - w;
  const y = wm.position.startsWith("t") ? m : H - m - h;
  return { x, y, w, h };
}

// ---------------------------------------------------------------- textos (M3)

const withTexts = (cfg: StudioConfig, texts: StudioText[]): StudioConfig => {
  const { texts: _old, ...rest } = cfg;
  return texts.length ? { ...rest, texts } : rest;
};

export function addText(cfg: StudioConfig, text: StudioText): StudioConfig {
  const list = cfg.texts ?? [];
  if (list.length >= MAX_TEXTS || list.some((x) => x.id === text.id)) return cfg;
  const t = normalizeText(text);
  return t ? withTexts(cfg, [...list, t]) : cfg;
}

/** Atualiza campos de um texto; texto vazio depois da limpeza é recusado (use removeText). */
export function updateText(cfg: StudioConfig, id: string, patch: Partial<Omit<StudioText, "id">>): StudioConfig {
  const list = cfg.texts ?? [];
  const i = list.findIndex((x) => x.id === id);
  if (i < 0) return cfg;
  const cur = list[i]!;
  // mover o início preserva a duração quando só startS muda
  const merged = { ...cur, ...patch };
  if (patch.startS !== undefined && patch.endS === undefined) merged.endS = patch.startS + (cur.endS - cur.startS);
  const t = normalizeText(merged);
  if (!t) return cfg;
  const next = list.slice();
  next[i] = t;
  return withTexts(cfg, next);
}

export const removeText = (cfg: StudioConfig, id: string): StudioConfig => withTexts(cfg, (cfg.texts ?? []).filter((x) => x.id !== id));

export function duplicateText(cfg: StudioConfig, id: string, newId: string): StudioConfig {
  const src = (cfg.texts ?? []).find((x) => x.id === id);
  return src ? addText(cfg, { ...src, id: newId, y: Math.min(1, src.y + 0.05) }) : cfg;
}

/** Muda a camada: +1 traz para frente, -1 manda para trás. */
export function moveTextLayer(cfg: StudioConfig, id: string, dir: 1 | -1): StudioConfig {
  const list = (cfg.texts ?? []).slice();
  const i = list.findIndex((x) => x.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return cfg;
  [list[i], list[j]] = [list[j]!, list[i]!];
  return withTexts(cfg, list);
}

/** IDs de mídia usados pelo projeto (vídeos e música), sem repetição. */
export function studioMediaIds(cfg: StudioConfig): string[] {
  return [...new Set([...cfg.clips.map((c) => c.mediaId), ...(cfg.overlays ?? []).map((o) => o.mediaId), ...(cfg.music ? [cfg.music.mediaId] : [])])];
}

// ---------------------------------------------------------------- desfazer / refazer

export type History<T> = { past: T[]; present: T; future: T[] };
export const HISTORY_LIMIT = 100;

export const startHistory = <T>(present: T): History<T> => ({ past: [], present, future: [] });

/** Registra um novo estado (descarta o "refazer"). Estado idêntico (mesma referência) não entra. */
export function pushHistory<T>(h: History<T>, next: T, limit = HISTORY_LIMIT): History<T> {
  if (next === h.present) return h;
  const past = [...h.past, h.present];
  return { past: past.length > limit ? past.slice(past.length - limit) : past, present: next, future: [] };
}

export function undoHistory<T>(h: History<T>): History<T> {
  if (h.past.length === 0) return h;
  return { past: h.past.slice(0, -1), present: h.past.at(-1)!, future: [h.present, ...h.future] };
}

export function redoHistory<T>(h: History<T>): History<T> {
  if (h.future.length === 0) return h;
  return { past: [...h.past, h.present], present: h.future[0]!, future: h.future.slice(1) };
}
