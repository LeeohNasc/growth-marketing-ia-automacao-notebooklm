/**
 * M3 — textos sobrepostos do Studio. Modelo, normalização, animações básicas e layout (puro: a medição de texto é
 * injetada). A MESMA função de layout é usada pela prévia e pela exportação, o que garante o mesmo desenho.
 *
 * Coordenadas relativas ao quadro de saída: x/y = centro do bloco (0..1); size = altura da fonte em fração do LADO
 * MENOR do quadro; maxWidth = largura máxima do bloco em fração da largura. Tempo = tempo da TIMELINE do projeto.
 * Emoji não são aceitos nesta versão (removidos na entrada): a fonte de emoji varia por aparelho e não é OFL.
 */
import { wrapText, type TextMeasurer } from "../editorial/layout";

export { FONT_CATEGORIES, STUDIO_FONTS, STUDIO_FONT_IDS, type FontCategory, type StudioFontId } from "./fonts";
import { STUDIO_FONTS, STUDIO_FONT_IDS, type StudioFontId } from "./fonts";

/**
 * Animações de entrada/saída (Creative Library V2). As 4 primeiras são as originais (mesma curva de antes).
 * "fade" é "Aparecer" na entrada e "Desaparecer" na saída. Contínuas (flutuar/pulso) ficam em `animLoop`.
 */
export const TEXT_ANIMS = ["none", "fade", "rise", "pop", "slide", "typing", "reveal", "bounce", "spin", "blur", "expand", "contract", "words", "letters"] as const;
export type TextAnim = (typeof TEXT_ANIMS)[number];
export const TEXT_ANIM_LABEL: Record<TextAnim, string> = {
  none: "Nenhuma", fade: "Aparecer", rise: "Deslizar (vertical)", pop: "Zoom", slide: "Deslizar (lateral)", typing: "Digitação",
  reveal: "Revelar", bounce: "Salto", spin: "Rotação suave", blur: "Desfoque", expand: "Expansão", contract: "Contração",
  words: "Palavra por palavra", letters: "Letra por letra",
};
/** Rótulo na saída (o mesmo efeito, ao contrário). */
export const TEXT_ANIM_OUT_LABEL: Partial<Record<TextAnim, string>> = { fade: "Desaparecer", typing: "Apagar (digitação)" };
export const TEXT_LOOPS = ["none", "float", "pulse"] as const;
export type TextLoop = (typeof TEXT_LOOPS)[number];
export const TEXT_LOOP_LABEL: Record<TextLoop, string> = { none: "Nenhuma", float: "Flutuar", pulse: "Pulso" };
export const MAX_ANIM_S = 4;

export const MAX_TEXTS = 20;
export const MAX_TEXT_CHARS = 300;
export const MAX_TEXT_LINES = 6;
export const MIN_TEXT_S = 0.2;
export const MAX_TEXT_END_S = 900;

export type StudioText = {
  id: string;
  text: string;
  startS: number;
  endS: number;
  x: number;
  y: number;
  size: number;
  maxWidth: number;
  font: StudioFontId;
  weight: number;
  align: "left" | "center" | "right";
  color: string;
  /** contorno: largura em fração do tamanho da fonte */
  stroke: { color: string; width: number } | null;
  shadow: boolean;
  /** tarja atrás do bloco */
  box: { color: string; opacity: number } | null;
  animIn: TextAnim;
  animOut: TextAnim;
  animS: number;
  /** animação contínua durante todo o texto (ausente = nenhuma; projetos antigos) */
  animLoop?: TextLoop;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const HEX = /^#[0-9a-f]{6}$/i;
const hex = (v: unknown, d: string) => (typeof v === "string" && HEX.test(v) ? v.toLowerCase() : d);
const anim = (v: unknown): TextAnim => ((TEXT_ANIMS as readonly string[]).includes(v as string) ? (v as TextAnim) : "none");

// Emoji e seus modificadores (seletores de variação, ZWJ, tons de pele, bandeiras, keycap).
const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u{1F3FB}-\u{1F3FF}\u200D\uFE0E\uFE0F\u20E3]/gu;
// Controles invisíveis (exceto quebra de linha).
const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029]/g;

/** Limpa o texto: sem emoji, sem controles, quebras normalizadas, no máximo 6 linhas e 300 caracteres. */
const MARK = String.fromCharCode(1);
const MARK_RUN = new RegExp(`( *)${MARK}[${MARK} ]*`, "g");

export function sanitizeText(raw: string): { text: string; removedEmoji: boolean } {
  const s = raw.replace(/\r\n?/g, "\n");
  // Emoji removido: a sequência (com os espaços em volta) vira UM espaço entre palavras; nada no fim da linha
  // ou antes de pontuação ("Oi 👋 time 🔥!" → "Oi time!").
  const marked = s.replace(EMOJI, MARK);
  const noEmoji = marked.replace(MARK_RUN, (m: string, _lead: string, at: number, all: string) => {
    const next = all[at + m.length];
    const prev = at > 0 ? all[at - 1] : undefined;
    const spaced = m.includes(" ");
    if (!spaced || next === undefined || next === "\n" || /[.,;:!?)]/.test(next) || prev === undefined || prev === "\n") return "";
    return " ";
  });
  const text = noEmoji
    .replace(CONTROL, "")
    .split("\n")
    .slice(0, MAX_TEXT_LINES)
    .join("\n")
    .slice(0, MAX_TEXT_CHARS);
  return { text, removedEmoji: marked !== s };
}

function weightFor(font: StudioFontId, w: unknown): number {
  const ws = STUDIO_FONTS[font].weights as readonly number[];
  const want = num(w, 700);
  return ws.reduce((best, x) => (Math.abs(x - want) < Math.abs(best - want) ? x : best), ws[0]!);
}

export function normalizeText(raw: unknown): StudioText | null {
  const t = (raw && typeof raw === "object" ? raw : {}) as Partial<StudioText>;
  if (typeof t.id !== "string" || !t.id || t.id.length > 64 || typeof t.text !== "string") return null;
  const text = sanitizeText(t.text).text;
  if (!text.trim()) return null;
  const startS = clamp(num(t.startS, 0), 0, MAX_TEXT_END_S - MIN_TEXT_S);
  const endS = clamp(num(t.endS, startS + 3), startS + MIN_TEXT_S, MAX_TEXT_END_S);
  const font: StudioFontId = STUDIO_FONT_IDS.includes(t.font as StudioFontId) ? (t.font as StudioFontId) : "inter";
  const stroke = t.stroke && typeof t.stroke === "object" ? { color: hex(t.stroke.color, "#000000"), width: r3(clamp(num(t.stroke.width, 0.08), 0.01, 0.3)) } : null;
  const box = t.box && typeof t.box === "object" ? { color: hex(t.box.color, "#000000"), opacity: r3(clamp(num(t.box.opacity, 0.6), 0.05, 1)) } : null;
  return {
    id: t.id,
    text,
    startS: r3(startS),
    endS: r3(endS),
    x: r3(clamp(num(t.x, 0.5), 0, 1)),
    y: r3(clamp(num(t.y, 0.5), 0, 1)),
    size: r3(clamp(num(t.size, 0.07), 0.02, 0.3)),
    maxWidth: r3(clamp(num(t.maxWidth, 0.85), 0.2, 1)),
    font,
    weight: weightFor(font, t.weight),
    align: t.align === "left" || t.align === "right" ? t.align : "center",
    color: hex(t.color, "#ffffff"),
    stroke,
    shadow: t.shadow === true,
    box,
    animIn: anim(t.animIn),
    animOut: anim(t.animOut),
    animS: r3(clamp(num(t.animS, 0.4), 0.1, MAX_ANIM_S)),
    ...((TEXT_LOOPS as readonly string[]).includes(t.animLoop as string) && t.animLoop !== "none" ? { animLoop: t.animLoop as TextLoop } : {}),
  };
}

export function normalizeTexts(raw: unknown): StudioText[] {
  const out: StudioText[] = [];
  const ids = new Set<string>();
  for (const x of Array.isArray(raw) ? raw : []) {
    if (out.length >= MAX_TEXTS) break;
    const t = normalizeText(x);
    if (!t || ids.has(t.id)) continue;
    ids.add(t.id);
    out.push(t);
  }
  return out;
}

/** Texto novo no instante `atS`, centralizado, 3 s (limitado ao fim do vídeo quando possível). */
export function makeText(id: string, atS: number, totalS: number, text = "Seu texto"): StudioText {
  const start = clamp(atS, 0, Math.max(0, totalS - MIN_TEXT_S));
  const end = totalS > start + MIN_TEXT_S ? Math.min(totalS, start + 3) : start + 3;
  return normalizeText({ id, text, startS: start, endS: end, animIn: "fade", animOut: "fade", shadow: true })!;
}

/** Textos ativos no instante t, na ordem de camada (o último fica por cima). Fim exclusivo. */
export const textsAt = (texts: readonly StudioText[] | undefined, t: number) => (texts ?? []).filter((x) => t >= x.startS && t < x.endS);

/** Estado da animação no instante t (prévia e exportação usam esta mesma função). */
export type TextAnimState = {
  alpha: number;
  /** deslocamento em fração da altura (dy) e da largura (dx) */
  dy: number;
  dx: number;
  scale: number;
  /** escala só horizontal (expansão) */
  scaleX: number;
  /** graus */
  rotate: number;
  /** desfoque em fração do tamanho da fonte */
  blur: number;
  /** fração visível da largura do bloco, da esquerda (revelar); 1 = inteira */
  reveal: number;
  /** progressivo: fração do texto visível (0..1) e unidade; null = texto inteiro */
  progress: { unit: "char" | "word"; p: number; soft: boolean } | null;
};

const easeOut = (p: number) => 1 - Math.pow(1 - clamp(p, 0, 1), 3);
function bounceOut(p: number) {
  const n = 7.5625, d = 2.75;
  let x = clamp(p, 0, 1);
  if (x < 1 / d) return n * x * x;
  if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75;
  if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375;
  return n * (x -= 2.625 / d) * x + 0.984375;
}

export function textAnimState(x: Pick<StudioText, "startS" | "endS" | "animIn" | "animOut" | "animS" | "animLoop">, t: number): TextAnimState {
  const dur = x.endS - x.startS;
  const a = Math.min(x.animS, dur / 2);
  const st: TextAnimState = { alpha: 1, dy: 0, dx: 0, scale: 1, scaleX: 1, rotate: 0, blur: 0, reveal: 1, progress: null };
  const apply = (kind: TextAnim, p: number, dir: 1 | -1) => {
    // p: 0 = invisível/fora, 1 = em repouso. Curva suave (ease-out cúbica), como na versão original.
    if (kind === "none") return;
    const q = clamp(p, 0, 1);
    const e = easeOut(q);
    switch (kind) {
      case "fade": st.alpha *= e; break;
      case "rise": st.alpha *= e; st.dy += (1 - e) * 0.04 * dir; break;
      case "pop": st.alpha *= e; st.scale *= 0.6 + 0.4 * e; break;
      case "slide": st.alpha *= e; st.dx += (1 - e) * -0.12 * dir; break;
      case "typing": st.progress = { unit: "char", p: q, soft: false }; break;
      case "letters": st.progress = { unit: "char", p: q, soft: true }; break;
      case "words": st.progress = { unit: "word", p: q, soft: true }; break;
      case "reveal": st.reveal = Math.min(st.reveal, e); break;
      case "bounce": st.alpha *= Math.min(1, q * 4); st.dy += -(1 - bounceOut(q)) * 0.1 * dir; break;
      case "spin": st.alpha *= e; st.rotate += (1 - e) * -14 * dir; st.scale *= 0.85 + 0.15 * e; break;
      case "blur": st.alpha *= Math.min(1, 0.2 + e); st.blur = Math.max(st.blur, (1 - e) * 0.35); break;
      case "expand": st.alpha *= e; st.scaleX *= 0.3 + 0.7 * e; break;
      case "contract": st.alpha *= e; st.scale *= 1 + 0.6 * (1 - e); break;
    }
  };
  if (a > 0) {
    if (t - x.startS < a) apply(x.animIn, (t - x.startS) / a, 1);
    if (x.endS - t < a) apply(x.animOut, (x.endS - t) / a, -1);
  }
  const local = Math.max(0, t - x.startS);
  if (x.animLoop === "float") st.dy += Math.sin((2 * Math.PI * local) / 2.4) * 0.008;
  if (x.animLoop === "pulse") st.scale *= 1 + 0.045 * (0.5 - 0.5 * Math.cos((2 * Math.PI * local) / 1.1));
  return {
    alpha: r3(st.alpha), dy: r3(st.dy), dx: r3(st.dx), scale: r3(st.scale), scaleX: r3(st.scaleX), rotate: r3(st.rotate),
    blur: r3(st.blur), reveal: r3(st.reveal), progress: st.progress ? { ...st.progress, p: r3(st.progress.p) } : null,
  };
}

/** Parte visível de um texto progressivo: n unidades inteiras + fração da próxima (para o "suave"). */
export function progressiveCut(text: string, unit: "char" | "word", p: number): { full: number; frac: number; parts: string[] } {
  const parts = unit === "char" ? Array.from(text) : text.split(/(\s+)/).filter((x) => x.length);
  // palavras: espaços não contam como unidade
  const units = unit === "char" ? parts.map((x) => x !== " " && x !== "\n") : parts.map((x) => !/^\s+$/.test(x));
  const total = units.filter(Boolean).length;
  const v = clamp(p, 0, 1) * total;
  return { full: Math.floor(v + 1e-9), frac: r3(v - Math.floor(v + 1e-9)), parts };
}

export const textFont = (x: Pick<StudioText, "font" | "weight">, px: number) => `${x.weight} ${Math.round(px * 100) / 100}px "${STUDIO_FONTS[x.font].family}"`;

export type TextLayout = {
  font: string;
  fontPx: number;
  lineH: number;
  lines: { text: string; x: number; y: number; w: number }[];
  /** caixa do bloco (para tarja, seleção e arrastar), em px, sem animação */
  box: { x: number; y: number; w: number; h: number };
  textAlign: "left" | "center" | "right";
};

const LINE_H = 1.2;
/** Layout em px para um quadro W×H. Linhas centradas verticalmente em y; alinhamento horizontal dentro do bloco. */
export function layoutText(x: StudioText, W: number, H: number, measure: TextMeasurer): TextLayout {
  const fontPx = x.size * Math.min(W, H);
  const font = textFont(x, fontPx);
  const maxW = x.maxWidth * W;
  const lines = wrapText(x.text, maxW, font, measure).slice(0, MAX_TEXT_LINES * 2);
  const widths = lines.map((l) => measure(l, font));
  const blockW = Math.min(maxW, Math.max(1, ...widths));
  const lineH = fontPx * LINE_H;
  const blockH = lineH * lines.length;
  const cx = x.x * W;
  const top = x.y * H - blockH / 2;
  const left = cx - blockW / 2;
  const ax = x.align === "left" ? left : x.align === "right" ? left + blockW : cx;
  const pad = fontPx * 0.3;
  return {
    font,
    fontPx,
    lineH,
    textAlign: x.align,
    lines: lines.map((text, i) => ({ text, x: ax, y: top + lineH * (i + 0.5), w: widths[i]! })),
    box: { x: left - pad, y: top - pad * 0.5, w: blockW + pad * 2, h: blockH + pad },
  };
}

/** Avisos de texto (não bloqueiam a exportação). */
export function textIssues(texts: readonly StudioText[] | undefined, totalS: number): { id: string; message: string }[] {
  return (texts ?? []).flatMap((x) =>
    x.startS >= totalS - 1e-6 ? [{ id: x.id, message: `"${x.text.slice(0, 30)}" começa depois do fim do vídeo e não aparece.` }] : [],
  );
}
