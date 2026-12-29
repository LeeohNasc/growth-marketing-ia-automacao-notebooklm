/**
 * Legendas automáticas do Studio. Regras puras, sem I/O.
 *
 * As legendas ficam ancoradas no tempo da ORIGEM de cada mídia (uma trilha por mediaId), não na linha do tempo:
 * cortar, reordenar ou duplicar clipes não as desalinha. `captionsOnTimeline` projeta as trilhas na edição atual;
 * a prévia e a exportação usam as MESMAS funções (captionAt + layoutCaption), o que garante o mesmo desenho.
 *
 * Destaque palavra a palavra só existe quando há tempos reais por palavra (vindos do provedor). Tempos
 * interpolados não são confiáveis o bastante para isso.
 */
import type { TextMeasurer } from "../editorial/layout";
import { STUDIO_FONTS, STUDIO_FONT_IDS, sanitizeText, type StudioFontId } from "./text";
import { clipSpeed, freezeLength } from "./advanced";
import { clipStarts, locate, type StudioConfig } from "./timeline";
import { balanceRows, emphasisIndex } from "./caption-smart";
import { TRANSCRIBE_LANGUAGES, transcriptWords, wordCut, type TranscribeLanguage, type TranscriptSegment } from "./transcript";

export type CaptionWord = { s: number; e: number; w: string };
/** Trecho de legenda em segundos da ORIGEM. `words` só quando há tempos reais por palavra. */
export type CaptionCue = { id: string; s: number; e: number; t: string; words?: CaptionWord[] };

/**
 * 20 estilos (Creative Library V2). Os 5 primeiros são os originais (ids e parâmetros iguais; só o rótulo mudou):
 * projetos antigos abrem e exportam idênticos. Os campos opcionais do estilo só existem quando usados.
 */
export const CAPTION_PRESET_IDS = [
  "classic", "bold", "box", "karaoke", "minimal",
  "cinematic", "editorial", "ai", "motivational", "creator", "podcast", "interview", "news", "educational",
  "elegant", "neon", "retro", "high_contrast", "word_by_word", "dynamic",
] as const;
export const CAPTION_ANIMS = ["none", "pop", "fade", "rise"] as const;
export type CaptionAnim = (typeof CAPTION_ANIMS)[number];
export const CAPTION_ANIM_LABEL: Record<CaptionAnim, string> = { none: "Nenhuma", pop: "Zoom", fade: "Aparecer", rise: "Subir" };
export type CaptionPreset = (typeof CAPTION_PRESET_IDS)[number];

export type CaptionStyle = {
  preset: CaptionPreset;
  font: StudioFontId;
  weight: number;
  /** altura da fonte em fração do LADO MENOR do quadro (0,02–0,15) */
  size: number;
  /** centro vertical do bloco (0..1) */
  y: number;
  /** largura máxima em fração da largura (0,3–1) */
  maxWidth: number;
  color: string;
  /** cor da palavra falada (destaque) */
  highlight: string;
  stroke: boolean;
  box: boolean;
  uppercase: boolean;
  wordHighlight: boolean;
  /** palavras por bloco exibido (1–12) */
  maxWords: number;
  // ---- opcionais (V2): ausentes = desenho original
  /** cor e espessura do contorno (fração da fonte); padrão preto, 0,14 */
  strokeColor?: string;
  strokeWidth?: number;
  shadow?: boolean;
  /** tarja: cor, opacidade, raio (fração da fonte) e modo (bloco inteiro ou só atrás da palavra falada) */
  boxColor?: string;
  boxOpacity?: number;
  boxRadius?: number;
  boxMode?: "block" | "word";
  /** brilho (neon) da cor indicada */
  glow?: string;
  /** entrada de cada bloco */
  anim?: CaptionAnim;
  /** palavra por palavra: só as palavras já faladas aparecem (precisa de tempos por palavra) */
  reveal?: "words";
  /** escala da palavra falada (1–1,3) */
  activeScale?: number;
  /** V4: cor de destaque da palavra importante do bloco (número, sigla ou palavra de conteúdo longa); ausente = sem destaque */
  emphasis?: string;
  /** V4.1: quebra de linha equilibrada (sem palavra sozinha na última linha). Ausente = quebra original (projetos antigos). */
  balance?: boolean;
};

export const CAPTION_PRESETS: Record<CaptionPreset, CaptionStyle> = {
  classic: { preset: "classic", font: "inter", weight: 700, size: 0.055, y: 0.78, maxWidth: 0.85, color: "#ffffff", highlight: "#ffd400", stroke: true, box: false, uppercase: false, wordHighlight: false, maxWords: 12 },
  bold: { preset: "bold", font: "montserrat", weight: 900, size: 0.07, y: 0.72, maxWidth: 0.8, color: "#ffffff", highlight: "#ffd400", stroke: true, box: false, uppercase: true, wordHighlight: true, maxWords: 4 },
  box: { preset: "box", font: "inter", weight: 700, size: 0.05, y: 0.8, maxWidth: 0.85, color: "#ffffff", highlight: "#ffd400", stroke: false, box: true, uppercase: false, wordHighlight: false, maxWords: 12 },
  karaoke: { preset: "karaoke", font: "anton", weight: 400, size: 0.075, y: 0.7, maxWidth: 0.8, color: "#ffffff", highlight: "#22e584", stroke: true, box: false, uppercase: true, wordHighlight: true, maxWords: 3 },
  minimal: { preset: "minimal", font: "inter", weight: 400, size: 0.04, y: 0.86, maxWidth: 0.9, color: "#ffffff", highlight: "#ffffff", stroke: false, box: false, uppercase: false, wordHighlight: false, maxWords: 12 },
  cinematic: { preset: "cinematic", font: "playfair", weight: 700, size: 0.048, y: 0.84, maxWidth: 0.8, color: "#f5efe6", highlight: "#f5efe6", stroke: false, box: false, uppercase: false, wordHighlight: false, maxWords: 12, shadow: true, anim: "fade" },
  editorial: { preset: "editorial", font: "crimson", weight: 700, size: 0.055, y: 0.8, maxWidth: 0.85, color: "#111111", highlight: "#c2410c", stroke: false, box: true, uppercase: false, wordHighlight: false, maxWords: 10, boxColor: "#ffffff", boxOpacity: 0.92, boxRadius: 0.08 },
  ai: { preset: "ai", font: "poppins", weight: 700, size: 0.052, y: 0.78, maxWidth: 0.85, color: "#e0f2fe", highlight: "#22d3ee", stroke: false, box: true, uppercase: false, wordHighlight: true, maxWords: 6, boxColor: "#0b1020", boxOpacity: 0.78, boxRadius: 0.3, glow: "#22d3ee", anim: "fade" },
  motivational: { preset: "motivational", font: "anton", weight: 400, size: 0.08, y: 0.6, maxWidth: 0.82, color: "#ffffff", highlight: "#ff7a00", stroke: true, box: false, uppercase: true, wordHighlight: true, maxWords: 3, strokeWidth: 0.12, shadow: true, anim: "pop" },
  creator: { preset: "creator", font: "montserrat", weight: 900, size: 0.066, y: 0.7, maxWidth: 0.85, color: "#ffffff", highlight: "#a3e635", stroke: true, box: false, uppercase: true, wordHighlight: true, maxWords: 4, strokeWidth: 0.16, anim: "pop", activeScale: 1.12 },
  podcast: { preset: "podcast", font: "nunito", weight: 900, size: 0.06, y: 0.74, maxWidth: 0.85, color: "#ffffff", highlight: "#facc15", stroke: false, box: true, uppercase: false, wordHighlight: true, maxWords: 6, boxColor: "#000000", boxOpacity: 0.7, boxRadius: 0.45 },
  interview: { preset: "interview", font: "inter", weight: 700, size: 0.045, y: 0.86, maxWidth: 0.88, color: "#ffffff", highlight: "#ffd400", stroke: false, box: false, uppercase: false, wordHighlight: false, maxWords: 12, shadow: true },
  news: { preset: "news", font: "oswald", weight: 700, size: 0.05, y: 0.86, maxWidth: 0.94, color: "#ffffff", highlight: "#ffd400", stroke: false, box: true, uppercase: true, wordHighlight: false, maxWords: 10, boxColor: "#b91c1c", boxOpacity: 1, boxRadius: 0 },
  educational: { preset: "educational", font: "poppins", weight: 700, size: 0.05, y: 0.8, maxWidth: 0.85, color: "#ffffff", highlight: "#60a5fa", stroke: false, box: true, uppercase: false, wordHighlight: true, maxWords: 8, boxColor: "#1e293b", boxOpacity: 0.82, boxRadius: 0.2 },
  elegant: { preset: "elegant", font: "great_vibes", weight: 400, size: 0.07, y: 0.8, maxWidth: 0.85, color: "#fff7ed", highlight: "#fff7ed", stroke: false, box: false, uppercase: false, wordHighlight: false, maxWords: 8, shadow: true, anim: "fade" },
  neon: { preset: "neon", font: "bungee", weight: 400, size: 0.058, y: 0.72, maxWidth: 0.85, color: "#fdf4ff", highlight: "#f0abfc", stroke: true, box: false, uppercase: true, wordHighlight: true, maxWords: 4, strokeColor: "#c026d3", strokeWidth: 0.06, glow: "#e879f9" },
  retro: { preset: "retro", font: "bangers", weight: 400, size: 0.074, y: 0.72, maxWidth: 0.85, color: "#fde68a", highlight: "#fb923c", stroke: true, box: false, uppercase: true, wordHighlight: true, maxWords: 4, strokeColor: "#7c2d12", strokeWidth: 0.18, shadow: true, anim: "rise" },
  high_contrast: { preset: "high_contrast", font: "archivo_black", weight: 400, size: 0.06, y: 0.76, maxWidth: 0.85, color: "#000000", highlight: "#000000", stroke: false, box: true, uppercase: true, wordHighlight: false, maxWords: 5, boxColor: "#ffff00", boxOpacity: 1, boxRadius: 0.1 },
  word_by_word: { preset: "word_by_word", font: "montserrat", weight: 900, size: 0.064, y: 0.7, maxWidth: 0.85, color: "#ffffff", highlight: "#ffd400", stroke: true, box: false, uppercase: true, wordHighlight: true, maxWords: 6, reveal: "words", anim: "none" },
  dynamic: { preset: "dynamic", font: "poppins", weight: 900, size: 0.07, y: 0.68, maxWidth: 0.85, color: "#ffffff", highlight: "#ffffff", stroke: false, box: true, uppercase: true, wordHighlight: true, maxWords: 3, boxMode: "word", boxColor: "#7c3aed", boxOpacity: 1, boxRadius: 0.25, activeScale: 1.15, anim: "pop", shadow: true },
};
export const CAPTION_PRESET_LABEL: Record<CaptionPreset, string> = {
  classic: "Clássico", bold: "Impactante", box: "Fundo arredondado", karaoke: "Palavra destacada (karaokê)", minimal: "Minimalista",
  cinematic: "Cinematográfico", editorial: "Editorial", ai: "Inteligência artificial", motivational: "Motivacional",
  creator: "Criador de conteúdo", podcast: "Podcast", interview: "Entrevista", news: "Jornalístico", educational: "Educacional",
  elegant: "Elegante", neon: "Neon", retro: "Retrô", high_contrast: "Alto contraste", word_by_word: "Palavra por palavra",
  dynamic: "Legenda dinâmica",
};

export type CaptionLanguage = TranscribeLanguage;
export type CaptionSource = "transcript" | "manual" | "srt";
export type CaptionTrack = { language: CaptionLanguage; cues: CaptionCue[]; source: CaptionSource };
export type StudioCaptions = { version: 1; style: CaptionStyle; tracks: Record<string, CaptionTrack> };

export const MAX_CAPTION_CUES = 3000;
export const MAX_CUE_CHARS = 200;
export const MAX_CAPTION_TRACKS = 60;
export const MIN_CUE_S = 0.2;
export const MAX_CAPTIONS_BYTES = 512_000;
export const MAX_CUE_WORDS = 100;
/** Maior instante aceito na origem (s): 6 h. */
export const MAX_CAPTION_SOURCE_S = 21_600;
export const MAX_SRT_CHARS = 2_000_000;

export const EMPTY_CAPTIONS: StudioCaptions = { version: 1, style: CAPTION_PRESETS.classic, tracks: {} };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const EPS = 1e-6;
const HEX = /^#[0-9a-f]{6}$/i;
const hex = (v: unknown, d: string) => (typeof v === "string" && HEX.test(v) ? v.toLowerCase() : d);
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
// Controles invisíveis (inclusive quebras): legenda é uma linha lógica; a quebra visual vem do layout.
const CONTROL = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g;

/** Texto de legenda: sem emoji, sem controles, espaços colapsados, até MAX_CUE_CHARS. */
function cleanText(raw: string, max = MAX_CUE_CHARS): string {
  return sanitizeText(raw.replace(/[\r\n\t]+/g, " "))
    .text.replace(CONTROL, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}
const joinWords = (ws: readonly { w: string }[]) => ws.map((x) => x.w).join(" ");
const mid = (w: { s: number; e: number }) => (w.s + w.e) / 2;

function weightFor(font: StudioFontId, w: unknown): number {
  const ws = STUDIO_FONTS[font].weights as readonly number[];
  const want = num(w, 700);
  return ws.reduce((best, x) => (Math.abs(x - want) < Math.abs(best - want) ? x : best), ws[0]!);
}

/* ------------------------------------------------------------------ normalização */

export function normalizeCaptionStyle(raw: unknown): CaptionStyle {
  const o = obj(raw);
  const preset: CaptionPreset = (CAPTION_PRESET_IDS as readonly string[]).includes(o.preset as string) ? (o.preset as CaptionPreset) : "classic";
  const d = CAPTION_PRESETS[preset];
  const font: StudioFontId = STUDIO_FONT_IDS.includes(o.font as StudioFontId) ? (o.font as StudioFontId) : d.font;
  return {
    preset,
    font,
    weight: weightFor(font, typeof o.weight === "number" ? o.weight : d.weight),
    size: r3(clamp(num(o.size, d.size), 0.02, 0.15)),
    y: r3(clamp(num(o.y, d.y), 0, 1)),
    maxWidth: r3(clamp(num(o.maxWidth, d.maxWidth), 0.3, 1)),
    color: hex(o.color, d.color),
    highlight: hex(o.highlight, d.highlight),
    stroke: bool(o.stroke, d.stroke),
    box: bool(o.box, d.box),
    uppercase: bool(o.uppercase, d.uppercase),
    wordHighlight: bool(o.wordHighlight, d.wordHighlight),
    maxWords: Math.round(clamp(num(o.maxWords, d.maxWords), 1, 12)),
    ...optionalStyle(o, d),
  };
}

/** Campos opcionais: do pedido, se válidos; senão os do preset; ausentes nos dois = não gravados (desenho original). */
function optionalStyle(o: Record<string, unknown>, d: CaptionStyle): Partial<CaptionStyle> {
  const out: Partial<CaptionStyle> = {};
  const pick = <K extends keyof CaptionStyle>(k: K, parse: (v: unknown) => CaptionStyle[K] | undefined) => {
    const v = parse(o[k]) ?? d[k];
    if (v !== undefined) out[k] = v;
  };
  const hx = (v: unknown) => (typeof v === "string" && HEX.test(v) ? v.toLowerCase() : undefined);
  const nr = (lo: number, hi: number) => (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? r3(clamp(v, lo, hi)) : undefined);
  const bl = (v: unknown) => (typeof v === "boolean" ? v : undefined);
  pick("strokeColor", hx);
  pick("strokeWidth", nr(0.02, 0.3));
  pick("shadow", bl);
  pick("boxColor", hx);
  pick("boxOpacity", nr(0.1, 1));
  pick("boxRadius", nr(0, 0.6));
  pick("boxMode", (v) => (v === "block" || v === "word" ? v : undefined));
  pick("glow", hx);
  pick("anim", (v) => ((CAPTION_ANIMS as readonly string[]).includes(v as string) ? (v as CaptionAnim) : undefined));
  pick("reveal", (v) => (v === "words" ? "words" : undefined));
  pick("activeScale", nr(1, 1.3));
  pick("emphasis", hx);
  pick("balance", bl);
  return out;
}

/** Palavras dentro do trecho [s, e]: ordenadas, limitadas à janela e monotônicas (cada uma começa após a anterior). */
function clampWords(words: readonly CaptionWord[], s: number, e: number): CaptionWord[] {
  const out: CaptionWord[] = [];
  let prevE = s;
  for (const w of [...words].sort((a, b) => a.s - b.s)) {
    const ws = clamp(w.s, prevE, e);
    const we = clamp(w.e, ws, e);
    out.push({ s: r3(ws), e: r3(we), w: w.w });
    prevE = we;
  }
  return out;
}

/** Ao encurtar um trecho: mantém as palavras só se TODAS continuam dentro (senão o texto deixaria de bater). */
function fitWords(words: readonly CaptionWord[] | undefined, s: number, e: number): CaptionWord[] | undefined {
  if (!words?.length) return undefined;
  if (words.some((w) => mid(w) < s - EPS || mid(w) > e + EPS)) return undefined;
  return clampWords(words, s, e);
}

function normalizeWords(raw: unknown, s: number, e: number): CaptionWord[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const ws: CaptionWord[] = [];
  for (const x of raw) {
    if (ws.length >= MAX_CUE_WORDS) return undefined; // longo demais para destacar: sem palavras
    const o = obj(x);
    if (typeof o.w !== "string" || typeof o.s !== "number" || !Number.isFinite(o.s)) continue;
    const w = cleanText(o.w, 60).replace(/ /g, "");
    if (!w) continue;
    ws.push({ s: o.s, e: num(o.e, o.s), w });
  }
  return ws.length ? clampWords(ws, s, e) : undefined;
}

function normalizeCue(raw: unknown): CaptionCue | null {
  const o = obj(raw);
  if (typeof o.id !== "string" || !o.id || o.id.length > 64 || typeof o.t !== "string") return null;
  const t = cleanText(o.t);
  if (!t) return null;
  const s = r3(clamp(num(o.s, NaN), 0, MAX_CAPTION_SOURCE_S));
  const e = r3(clamp(num(o.e, NaN), 0, MAX_CAPTION_SOURCE_S));
  if (!Number.isFinite(s) || !Number.isFinite(e) || e - s < MIN_CUE_S - EPS) return null;
  const words = t.length === cleanText(o.t, Infinity).length ? normalizeWords(o.words, s, e) : undefined; // texto cortado: palavras não batem
  return words ? { id: o.id, s, e, t, words } : { id: o.id, s, e, t };
}

/**
 * Ordena e remove sobreposições: o trecho anterior termina onde o seguinte começa; se ficaria curto demais,
 * o seguinte é que começa depois. Trechos com menos de MIN_CUE_S são descartados.
 */
function tidyCues(cues: readonly CaptionCue[]): CaptionCue[] {
  const sorted = [...cues].sort((a, b) => a.s - b.s || a.e - b.e);
  const out: CaptionCue[] = [];
  const ids = new Set<string>();
  for (const c of sorted) {
    if (ids.has(c.id)) continue;
    const cur: CaptionCue = { ...c };
    const prev = out[out.length - 1];
    if (prev && cur.s < prev.e - EPS) {
      if (cur.s - prev.s >= MIN_CUE_S - EPS) {
        prev.e = cur.s;
        setWords(prev, fitWords(prev.words, prev.s, prev.e));
      } else cur.s = prev.e;
    }
    if (cur.e - cur.s < MIN_CUE_S - EPS) continue;
    setWords(cur, fitWords(cur.words, cur.s, cur.e));
    ids.add(cur.id);
    out.push(cur);
  }
  return out;
}
function setWords(c: CaptionCue, words: CaptionWord[] | undefined) {
  if (words?.length) c.words = words;
  else delete c.words;
}

function validMediaId(k: string) {
  return k.length > 0 && k.length <= 128 && k !== "__proto__" && !/[\u0000-\u001F\u007F]/.test(k);
}

function normalizeTrack(raw: unknown, budget: number): CaptionTrack {
  const o = obj(raw);
  const cues: CaptionCue[] = [];
  for (const x of Array.isArray(o.cues) ? o.cues : []) {
    if (cues.length >= MAX_CAPTION_CUES) break;
    const c = normalizeCue(x);
    if (c) cues.push(c);
  }
  return {
    language: (TRANSCRIBE_LANGUAGES as readonly string[]).includes(o.language as string) ? (o.language as CaptionLanguage) : "pt",
    source: o.source === "transcript" || o.source === "srt" ? o.source : "manual",
    cues: tidyCues(cues).slice(0, Math.max(0, budget)),
  };
}

/** Tamanho em bytes (UTF-8) do JSON das legendas. */
export function captionsByteSize(caps: StudioCaptions): number {
  return utf8Length(JSON.stringify(caps));
}
function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

/** Aceita qualquer entrada (banco, cliente) e devolve legendas válidas. Nunca lança. */
export function normalizeCaptions(raw: unknown): StudioCaptions {
  try {
    const o = obj(raw);
    const style = normalizeCaptionStyle(o.style);
    const tracks: Record<string, CaptionTrack> = {};
    let budget = MAX_CAPTION_CUES;
    let n = 0;
    for (const [k, v] of Object.entries(obj(o.tracks))) {
      if (n >= MAX_CAPTION_TRACKS) break;
      if (!validMediaId(k)) continue;
      const tr = normalizeTrack(v, budget);
      budget -= tr.cues.length;
      tracks[k] = tr;
      n++;
    }
    return fitBytes({ version: 1, style, tracks });
  } catch {
    return { version: 1, style: CAPTION_PRESETS.classic, tracks: {} };
  }
}

/** Corta trechos do fim das trilhas (da última para a primeira) até o JSON caber em MAX_CAPTIONS_BYTES. */
function fitBytes(caps: StudioCaptions): StudioCaptions {
  let size = captionsByteSize(caps);
  if (size <= MAX_CAPTIONS_BYTES) return caps;
  const keys = Object.keys(caps.tracks);
  for (let guard = 0; guard < 8 && size > MAX_CAPTIONS_BYTES; guard++) {
    let excess = size - MAX_CAPTIONS_BYTES;
    for (let k = keys.length - 1; k >= 0 && excess > 0; k--) {
      const cues = caps.tracks[keys[k]!]!.cues;
      while (cues.length && excess > 0) excess -= utf8Length(JSON.stringify(cues.pop())) + 1;
    }
    size = captionsByteSize(caps);
  }
  return caps;
}

/* ------------------------------------------------------------------ transcrição → trechos */

type Tok = { w: string; s: number; e: number };

/**
 * Divide segmentos da transcrição em trechos legíveis (padrão: até 84 caracteres ≈ 2 linhas de 42, até 5 s),
 * sempre entre palavras. Com tempos reais por palavra, os cortes usam esses tempos e as palavras ficam no trecho;
 * sem eles, os cortes são interpolados pela proporção de caracteres e o trecho NÃO recebe palavras.
 */
export function segmentsToCues(
  segments: readonly TranscriptSegment[],
  opts: { words?: readonly CaptionWord[]; maxChars?: number; maxDurS?: number; idPrefix?: string } = {},
): CaptionCue[] {
  const maxChars = Math.round(clamp(num(opts.maxChars, 84), 10, MAX_CUE_CHARS));
  const maxDur = clamp(num(opts.maxDurS, 5), 1, 30);
  const prefix = opts.idPrefix ?? "c";
  // V4: sem `opts.words`, usa os tempos reais gravados na própria transcrição (se houver).
  const words: Tok[] = (opts.words ?? transcriptWords(segments))
    .filter((w) => w && Number.isFinite(w.s) && Number.isFinite(w.e) && typeof w.w === "string")
    .map((w) => ({ s: Math.max(0, w.s), e: Math.max(w.s, w.e), w: cleanText(w.w, 60).replace(/ /g, "") }))
    .filter((w) => w.w)
    .sort((a, b) => a.s - b.s);
  const segs = segments
    .filter((g) => g && Number.isFinite(g.s) && Number.isFinite(g.e) && typeof g.t === "string")
    .map((g) => ({ s: Math.max(0, g.s), e: Math.max(0, g.e), t: cleanText(g.t, Infinity) }))
    .filter((g) => g.t && g.e > g.s)
    .sort((a, b) => a.s - b.s);

  const out: Omit<CaptionCue, "id">[] = [];
  let wi = 0;
  for (let si = 0; si < segs.length; si++) {
    const seg = segs[si]!;
    // V4.1: mesma regra de attachWords — a palavra pertence ao trecho até o início do próximo (tolerância de 0,5 s
    // antes do início). Antes, uma palavra com o meio poucos centésimos antes do trecho sumia da legenda.
    const cut = wordCut(seg, segs[si + 1]);
    while (wi < words.length && mid(words[wi]!) < seg.s - 0.5) wi++;
    const segWords: Tok[] = [];
    while (wi < words.length && mid(words[wi]!) < cut - 1e-3) segWords.push(words[wi++]!);
    const timed = segWords.length > 0;
    let toks: Tok[];
    if (timed) toks = segWords;
    else {
      // Tempo proporcional aos caracteres; o espaço depois da palavra conta para ela (trechos contíguos).
      const parts = seg.t.split(" ");
      const total = seg.t.length;
      const dur = seg.e - seg.s;
      let off = 0;
      toks = parts.map((w) => {
        const end = Math.min(total, off + w.length + 1);
        const t: Tok = { w, s: seg.s + (dur * off) / total, e: seg.s + (dur * end) / total };
        off = end;
        return t;
      });
    }
    const chunks: Tok[][] = [];
    let cur: Tok[] = [];
    let len = 0;
    for (const tok of toks) {
      const nextLen = cur.length ? len + 1 + tok.w.length : tok.w.length;
      if (cur.length && (nextLen > maxChars || tok.e - cur[0]!.s > maxDur)) {
        chunks.push(cur);
        cur = [];
      }
      len = cur.length ? len + 1 + tok.w.length : tok.w.length;
      cur.push(tok);
      // Fim de frase com o trecho já razoável: corta aqui (leitura mais natural).
      if (len >= maxChars * 0.5 && /[.!?…]$/.test(tok.w)) {
        chunks.push(cur);
        cur = [];
        len = 0;
      }
    }
    if (cur.length) chunks.push(cur);

    const made = chunks.map((ch) => {
      const t = cleanText(joinWords(ch));
      const keep = timed && t === joinWords(ch) && ch.length <= MAX_CUE_WORDS;
      return { s: ch[0]!.s, e: ch[ch.length - 1]!.e, t, words: keep ? ch.map((w) => ({ s: w.s, e: w.e, w: w.w })) : undefined };
    });
    for (let i = 0; i < made.length; i++) {
      const c = made[i]!;
      const next = made[i + 1];
      if (!timed) {
        // Sem tempos reais: trechos contíguos cobrindo o segmento inteiro.
        if (i === 0) c.s = seg.s;
        c.e = next ? next.s : seg.e;
      } else if (next && next.s - c.e < 0.3) c.e = next.s; // pausa curta: evita piscar entre trechos
      if (c.e - c.s < MIN_CUE_S) c.e = c.s + MIN_CUE_S; // a limpeza final resolve sobreposições
      out.push({ s: r3(c.s), e: r3(c.e), t: c.t, ...(c.words ? { words: clampWords(c.words, r3(c.s), r3(c.e)) } : {}) });
    }
  }
  const cues = out.filter((c) => c.t).map((c, i) => ({ ...c, id: `tmp${i}` }));
  return tidyCues(cues)
    .slice(0, MAX_CAPTION_CUES)
    .map((c, i) => ({ ...c, id: `${prefix}${i}` }));
}

/* ------------------------------------------------------------------ projeção na edição */

/** Trecho na linha do tempo (s). `words` em tempo da LINHA DO TEMPO. */
export type TimelineCue = { cueId: string; mediaId: string; clipId: string; start: number; end: number; t: string; words?: CaptionWord[] };

/** Primeiro índice cujo fim passa de `t` (trechos ordenados e sem sobreposição ⇒ fins crescentes). */
function firstEndingAfter(cues: readonly CaptionCue[], t: number): number {
  let lo = 0;
  let hi = cues.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (cues[m]!.e > t + EPS) hi = m;
    else lo = m + 1;
  }
  return lo;
}

/**
 * Projeta as trilhas na edição: para cada clipe (em ordem), os trechos da sua mídia que caem em [inS, outS],
 * deslocados para a linha do tempo e limitados à janela do clipe. Trecho cortado pela borda: com palavras,
 * fica só o que tem o meio da palavra dentro (nunca meia palavra); sem palavras, fica se ≥ 50% da duração
 * está dentro. Pedaços menores que MIN_CUE_S somem.
 */
export function captionsOnTimeline(cfg: StudioConfig, caps: StudioCaptions): TimelineCue[] {
  const starts = clipStarts(cfg);
  const out: TimelineCue[] = [];
  cfg.clips.forEach((clip, i) => {
    if (freezeLength(clip)) return;
    const cues = caps.tracks[clip.mediaId]?.cues;
    if (!cues?.length) return;
    const map = (sourceS: number) => starts[i]! + (sourceS - clip.inS) / clipSpeed(clip);
    for (let k = firstEndingAfter(cues, clip.inS); k < cues.length; k++) {
      const c = cues[k]!;
      if (c.s >= clip.outS - EPS) break;
      const a = Math.max(c.s, clip.inS);
      const b = Math.min(c.e, clip.outS);
      if (b - a < MIN_CUE_S - EPS) continue;
      const cut = c.s < clip.inS - EPS || c.e > clip.outS + EPS;
      let t = c.t;
      let words: CaptionWord[] | undefined;
      if (c.words?.length) {
        const ws = cut ? c.words.filter((w) => mid(w) >= clip.inS - EPS && mid(w) <= clip.outS + EPS) : c.words;
        if (!ws.length) continue;
        if (ws.length !== c.words.length) t = joinWords(ws);
        words = ws.map((w) => ({ w: w.w, s: r3(map(clamp(w.s, a, b))), e: r3(map(clamp(w.e, a, b))) }));
      } else if (cut && (b - a) / (c.e - c.s) < 0.5 - EPS) continue;
      out.push({ cueId: c.id, mediaId: clip.mediaId, clipId: clip.id, start: r3(map(a)), end: r3(map(b)), t, ...(words ? { words } : {}) });
    }
  });
  return out;
}

/** Instante da linha do tempo → mídia e instante da origem (para editar tempos na linha do tempo). */
export function timelineToSource(cfg: StudioConfig, t: number): { mediaId: string; clipId: string; sourceS: number } | null {
  const at = locate(cfg, t);
  return at ? { mediaId: at.clip.mediaId, clipId: at.clip.id, sourceS: r3(at.sourceS) } : null;
}

/* ------------------------------------------------------------------ exibição */

export type CaptionChunk = { cueId: string; text: string; words: { w: string; active: boolean; shown?: boolean; emph?: boolean }[]; /** início do bloco na timeline (animação de entrada) */ start?: number };

/** Último índice com início ≤ t (busca binária). */
function lastStartingBy(cues: readonly TimelineCue[], t: number): number {
  let lo = 0;
  let hi = cues.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (cues[m]!.start <= t + EPS) {
      ans = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  return ans;
}

/** Divide n palavras em grupos equilibrados de no máximo `max` (ex.: 7 em 3 → 3, 2, 2). Devolve [início, fim) do grupo de `i`. */
function groupOf(n: number, max: number, i: number): [number, number] {
  const g = Math.ceil(n / max);
  const base = Math.floor(n / g);
  const extra = n % g;
  let from = 0;
  for (let k = 0; k < g; k++) {
    const size = base + (k < extra ? 1 : 0);
    if (i < from + size) return [from, from + size];
    from += size;
  }
  return [from - base, n];
}

/**
 * Bloco visível no instante t (fim exclusivo). Com palavras, mostra o grupo de até `maxWords` que contém a
 * palavra atual; `active` marca a palavra falada (a última que já começou) quando há destaque por palavra.
 */
export function captionAt(cues: readonly TimelineCue[], t: number, style: CaptionStyle): CaptionChunk | null {
  const i = lastStartingBy(cues, t);
  const c = i >= 0 ? cues[i]! : null;
  if (!c || t >= c.end - EPS) return null;
  const up = (s: string) => (style.uppercase ? s.toLocaleUpperCase("pt-BR") : s);
  const ws = c.words;
  if (!ws?.length) {
    const text = up(c.t);
    const list = text.split(" ");
    const ei = style.emphasis ? emphasisIndex(list) : -1;
    return { cueId: c.cueId, text, words: list.map((w, k) => ({ w, active: false, ...(k === ei ? { emph: true } : {}) })), ...(style.anim ? { start: c.start } : {}) };
  }
  let cur = -1;
  for (let k = 0; k < ws.length && ws[k]!.s <= t + EPS; k++) cur = k;
  const [from, to] = ws.length > style.maxWords ? groupOf(ws.length, style.maxWords, Math.max(0, cur)) : [0, ws.length];
  const ei = style.emphasis ? emphasisIndex(ws.slice(from, to).map((w) => w.w)) : -1;
  const words = ws.slice(from, to).map((w, k) => ({
    w: up(w.w),
    active: style.wordHighlight && from + k === cur,
    ...(style.reveal === "words" ? { shown: from + k <= cur } : {}),
    ...(k === ei ? { emph: true } : {}),
  }));
  // início do bloco: o do trecho (1º grupo) ou o da 1ª palavra do grupo
  const start = from === 0 ? c.start : Math.max(c.start, ws[from]!.s);
  return { cueId: c.cueId, text: joinWords(words), words, ...(style.anim ? { start } : {}) };
}

export type CaptionLayout = {
  fontPx: number;
  font: string;
  lineH: number;
  /** x = esquerda da palavra; y = meio da linha (desenhar com textBaseline "middle", textAlign "left") */
  lines: { words: { w: string; x: number; y: number; width: number; active: boolean; shown?: boolean; emph?: boolean }[] }[];
  box: { x: number; y: number; w: number; h: number };
};

const LINE_H = 1.2;
export const captionFont = (style: Pick<CaptionStyle, "font" | "weight">, px: number) => `${style.weight} ${Math.round(px * 100) / 100}px "${STUDIO_FONTS[style.font].family}"`;

/** Layout em px para um quadro W×H (mesma quebra gulosa de wrapText, mas guardando a posição de cada palavra): quebra em maxWidth×W, linhas centradas, bloco centrado em y×H. */
export function layoutCaption(chunk: Pick<CaptionChunk, "words">, style: CaptionStyle, W: number, H: number, measure: TextMeasurer): CaptionLayout {
  const fontPx = style.size * Math.min(W, H);
  const font = captionFont(style, fontPx);
  const maxW = style.maxWidth * W;
  const space = measure(" ", font);
  const items = chunk.words.filter((x) => x.w).map((x) => ({ ...x, width: measure(x.w, font) }));
  const rows: (typeof items)[] = [];
  let row: typeof items = [];
  let rowW = 0;
  for (const it of items) {
    const next = row.length ? rowW + space + it.width : it.width;
    if (row.length && next > maxW) {
      rows.push(row);
      row = [];
    }
    rowW = row.length ? rowW + space + it.width : it.width;
    row.push(it);
  }
  if (row.length) rows.push(row);
  // V4: evita uma palavra sozinha na última linha (só quando cabe e o estilo pede; projetos antigos ficam iguais)
  if (style.balance) {
    const balanced = balanceRows(rows, (r) => r.reduce((a, x) => a + x.width, 0) + space * (r.length - 1), maxW);
    rows.splice(0, rows.length, ...balanced);
  }
  const lineH = fontPx * LINE_H;
  const blockH = lineH * rows.length;
  const top = style.y * H - blockH / 2;
  const cx = W / 2;
  let blockW = 0;
  const lines = rows.map((r, li) => {
    const w = r.reduce((a, x) => a + x.width, 0) + space * (r.length - 1);
    blockW = Math.max(blockW, w);
    let x = cx - w / 2;
    const y = top + lineH * (li + 0.5);
    return {
      words: r.map((it) => {
        const out = { w: it.w, x, y, width: it.width, active: it.active, ...(it.shown === false ? { shown: false } : {}), ...(it.emph ? { emph: true } : {}) };
        x += it.width + space;
        return out;
      }),
    };
  });
  const pad = fontPx * 0.3;
  return { fontPx, font, lineH, lines, box: { x: cx - blockW / 2 - pad, y: top - pad * 0.5, w: blockW + pad * 2, h: blockH + pad } };
}

/* ------------------------------------------------------------------ edição (funções puras) */

function withCues(caps: StudioCaptions, mediaId: string, f: (cues: CaptionCue[]) => CaptionCue[] | null): StudioCaptions {
  const tr = caps.tracks[mediaId];
  if (!tr) return caps;
  const cues = f(tr.cues.map((c) => ({ ...c })));
  if (!cues) return caps;
  return { ...caps, tracks: { ...caps.tracks, [mediaId]: { ...tr, cues } } };
}

/**
 * Altera texto e/ou tempos de um trecho (s da origem). Texto novo apaga as palavras (os tempos não batem mais).
 * Tempos ficam entre os vizinhos e com pelo menos MIN_CUE_S; se não couber, nada muda.
 */
export function updateCue(caps: StudioCaptions, mediaId: string, cueId: string, patch: { t?: string; s?: number; e?: number }): StudioCaptions {
  return withCues(caps, mediaId, (cues) => {
    const i = cues.findIndex((c) => c.id === cueId);
    if (i < 0) return null;
    const c = cues[i]!;
    const lo = cues[i - 1]?.e ?? 0;
    const hi = cues[i + 1]?.s ?? MAX_CAPTION_SOURCE_S;
    if (patch.t !== undefined) {
      const t = cleanText(patch.t);
      if (!t) return null;
      if (t !== c.t) {
        c.t = t;
        delete c.words;
      }
    }
    if (patch.s !== undefined || patch.e !== undefined) {
      if (hi - lo < MIN_CUE_S - EPS) return null;
      const s = r3(clamp(num(patch.s, c.s), lo, hi - MIN_CUE_S));
      const e = r3(clamp(num(patch.e, c.e), s + MIN_CUE_S, hi));
      c.s = s;
      c.e = e;
      setWords(c, fitWords(c.words, s, e));
    }
    return cues;
  });
}

export const removeCue = (caps: StudioCaptions, mediaId: string, cueId: string): StudioCaptions =>
  withCues(caps, mediaId, (cues) => (cues.some((c) => c.id === cueId) ? cues.filter((c) => c.id !== cueId) : null));

/**
 * Divide um trecho no instante `atS` (origem). Com palavras, cada lado fica com as suas (pelo meio da palavra);
 * sem palavras, o texto é dividido no espaço mais próximo da proporção de tempo. `newId` vai para a segunda parte.
 */
export function splitCue(caps: StudioCaptions, mediaId: string, cueId: string, atS: number, newId: string): StudioCaptions {
  return withCues(caps, mediaId, (cues) => {
    const i = cues.findIndex((c) => c.id === cueId);
    if (i < 0 || !newId || newId.length > 64 || cues.some((c) => c.id === newId)) return null;
    const c = cues[i]!;
    const at = r3(atS);
    if (at - c.s < MIN_CUE_S - EPS || c.e - at < MIN_CUE_S - EPS) return null;
    let a: CaptionCue;
    let b: CaptionCue;
    if (c.words?.length) {
      const wa = c.words.filter((w) => mid(w) < at);
      const wb = c.words.filter((w) => mid(w) >= at);
      if (!wa.length || !wb.length) return null;
      a = { id: c.id, s: c.s, e: at, t: joinWords(wa), words: clampWords(wa, c.s, at) };
      b = { id: newId, s: at, e: c.e, t: joinWords(wb), words: clampWords(wb, at, c.e) };
    } else {
      const target = (c.t.length * (at - c.s)) / (c.e - c.s);
      let best = -1;
      for (let k = c.t.indexOf(" "); k >= 0; k = c.t.indexOf(" ", k + 1)) if (best < 0 || Math.abs(k - target) < Math.abs(best - target)) best = k;
      if (best < 0) return null;
      a = { id: c.id, s: c.s, e: at, t: c.t.slice(0, best).trim() };
      b = { id: newId, s: at, e: c.e, t: c.t.slice(best + 1).trim() };
      if (!a.t || !b.t) return null;
    }
    cues.splice(i, 1, a, b);
    return cues;
  });
}

/** Junta o trecho com o seguinte (o id do primeiro é mantido). */
export function mergeCues(caps: StudioCaptions, mediaId: string, cueId: string): StudioCaptions {
  return withCues(caps, mediaId, (cues) => {
    const i = cues.findIndex((c) => c.id === cueId);
    const a = cues[i];
    const b = cues[i + 1];
    if (!a || !b) return null;
    const full = `${a.t} ${b.t}`;
    const t = cleanText(full);
    const m: CaptionCue = { id: a.id, s: a.s, e: b.e, t };
    if (a.words?.length && b.words?.length && t === full && a.words.length + b.words.length <= MAX_CUE_WORDS) m.words = [...a.words, ...b.words];
    cues.splice(i, 2, m);
    return cues;
  });
}

/** Desloca a trilha inteira (s). O que cair antes de 0 é cortado/descartado. */
export function shiftTrack(caps: StudioCaptions, mediaId: string, deltaS: number): StudioCaptions {
  const d = num(deltaS, 0);
  if (!d) return caps;
  return withCues(caps, mediaId, (cues) =>
    tidyCues(
      cues.flatMap((c) => {
        const s = r3(clamp(c.s + d, 0, MAX_CAPTION_SOURCE_S));
        const e = r3(clamp(c.e + d, 0, MAX_CAPTION_SOURCE_S));
        if (e - s < MIN_CUE_S - EPS) return [];
        const moved = c.words?.map((w) => ({ ...w, s: w.s + d, e: w.e + d }));
        const out: CaptionCue = { id: c.id, s, e, t: c.t };
        setWords(out, fitWords(moved, s, e));
        return [out];
      }),
    ),
  );
}

/** Muda o estilo. Trocar de `preset` parte dos padrões do novo preset; os demais campos do patch se aplicam por cima. */
export function setCaptionStyle(caps: StudioCaptions, patch: Partial<CaptionStyle>): StudioCaptions {
  const presetChange = patch.preset !== undefined && patch.preset !== caps.style.preset;
  const baseStyle = presetChange ? normalizeCaptionStyle({ preset: patch.preset }) : caps.style;
  return { ...caps, style: normalizeCaptionStyle({ ...baseStyle, ...patch }) };
}

/** Grava (ou substitui) a trilha de uma mídia, normalizada e dentro dos limites. */
export function setTrack(caps: StudioCaptions, mediaId: string, track: { language?: string; cues: unknown[]; source?: string }): StudioCaptions {
  if (!validMediaId(mediaId)) return caps;
  if (!caps.tracks[mediaId] && Object.keys(caps.tracks).length >= MAX_CAPTION_TRACKS) return caps;
  return normalizeCaptions({ ...caps, tracks: { ...caps.tracks, [mediaId]: track } });
}

export function removeTrack(caps: StudioCaptions, mediaId: string): StudioCaptions {
  if (!caps.tracks[mediaId]) return caps;
  const tracks = { ...caps.tracks };
  delete tracks[mediaId];
  return { ...caps, tracks };
}

/* ------------------------------------------------------------------ SRT */

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
function srtTime(sec: number): string {
  const totalMs = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(totalMs / 3_600_000);
  const m = Math.floor((totalMs % 3_600_000) / 60_000);
  const s = Math.floor((totalMs % 60_000) / 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(totalMs % 1000, 3)}`;
}

/** SRT em tempo da linha do tempo (o que se vê no vídeo exportado). */
export function captionsToSrt(cues: readonly TimelineCue[]): string {
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.t}\n`).join("\n");
}

function vttTime(sec: number): string {
  return srtTime(sec).replace(",", ".");
}

/** WebVTT em tempo da linha do tempo (players web, YouTube). Texto escapado (&, <, >) e sem linhas em branco internas. */
export function captionsToVtt(cues: readonly TimelineCue[]): string {
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n\s*\n/g, "\n");
  return `WEBVTT\n\n${cues.map((c, i) => `${i + 1}\n${vttTime(c.start)} --> ${vttTime(c.end)}\n${esc(c.t)}\n`).join("\n")}`;
}

const SRT_TIME = /(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})/;
function parseSrtTime(s: string): number | null {
  const m = SRT_TIME.exec(s);
  if (!m) return null;
  const v = Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]!.padEnd(3, "0")) / 1000;
  return Number.isFinite(v) ? v : null;
}

/**
 * Lê SRT tolerante: CRLF, BOM, sem linha de índice, milissegundos com vírgula ou ponto, tags (<i>, {\an8}).
 * Blocos inválidos são ignorados; nenhum válido = erro. Tempos como estão no arquivo (o chamador decide a base).
 */
export function parseSrt(text: string): { ok: true; cues: { s: number; e: number; t: string }[] } | { ok: false; code: "invalid_srt" } {
  if (typeof text !== "string" || text.length > MAX_SRT_CHARS) return { ok: false, code: "invalid_srt" };
  const cues: { s: number; e: number; t: string }[] = [];
  const lines = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length && cues.length < MAX_CAPTION_CUES) {
    const line = lines[i]!;
    const arrow = line.indexOf("-->");
    if (arrow < 0) {
      i++;
      continue;
    }
    const s = parseSrtTime(line.slice(0, arrow));
    const e = parseSrtTime(line.slice(arrow + 3));
    const body: string[] = [];
    i++;
    while (i < lines.length && lines[i]!.trim() !== "" && !lines[i]!.includes("-->")) body.push(lines[i++]!);
    // Sem linha em branco antes do próximo bloco: um número solto no fim é o índice seguinte, não texto.
    if (i < lines.length && lines[i]!.includes("-->") && body.length > 0 && /^\s*\d+\s*$/.test(body[body.length - 1]!)) body.pop();
    const t = cleanText(body.join(" ").replace(/<[^>]*>/g, "").replace(/\{[^}]*\}/g, ""));
    if (s == null || e == null || e - s < MIN_CUE_S - EPS || !t) continue;
    cues.push({ s: r3(s), e: r3(e), t });
  }
  if (!cues.length) return { ok: false, code: "invalid_srt" };
  cues.sort((a, b) => a.s - b.s);
  return { ok: true, cues };
}
