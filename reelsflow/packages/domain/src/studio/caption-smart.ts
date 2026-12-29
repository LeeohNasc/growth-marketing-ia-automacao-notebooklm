/**
 * V4 2.2 — legendas inteligentes (funções puras; prévia e exportação usam as mesmas).
 * - destaque de palavras importantes: números, siglas e palavras de conteúdo longas (no máximo 1 por bloco exibido);
 * - quebra de linha equilibrada: evita uma palavra sozinha na última linha;
 * - correções SUGERIDAS de transcrição pelo glossário (nomes de marca/termos do cliente): nunca aplicadas sozinhas;
 * - troca de uma palavra preservando os tempos reais (a fala original não muda de tempo).
 */
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const core = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}%]+$/gu, "");

const STOP = new Set(
  (
    "a o as os um uma uns umas de do da dos das em no na nos nas por pelo pela para com sem que se e ou mas como mais " +
    "muito muita isso isto esse essa este esta aquele aquela voce voces ele ela eles elas nos eu meu minha seu sua " +
    "the and for with that this from your you are was were have has will would could should about there their " +
    "el la los las un una unos unas del con por para que como pero mas muy esto esta ese esa"
  ).split(" "),
);

/** Peso de destaque de uma palavra (0 = não destacar). */
export function emphasisScore(word: string): number {
  const w = core(word);
  if (!w) return 0;
  if (/^\d[\d.,]*%?$/.test(w) || /^R\$/.test(word)) return 3; // números, porcentagens, valores
  if (w.length >= 2 && w === w.toLocaleUpperCase("pt-BR") && /\p{Lu}/u.test(w)) return 2; // siglas / ênfase escrita
  const f = fold(w);
  if (STOP.has(f)) return 0;
  return f.length >= 8 ? 1 : 0;
}

/** Índice da palavra a destacar num bloco (a de maior peso; empate: a mais longa); -1 se nenhuma. */
export function emphasisIndex(words: readonly string[]): number {
  let best = -1;
  let bestScore = 0;
  let bestLen = 0;
  words.forEach((w, i) => {
    const sc = emphasisScore(w);
    const len = core(w).length;
    if (sc > bestScore || (sc === bestScore && sc > 0 && len > bestLen)) {
      best = i;
      bestScore = sc;
      bestLen = len;
    }
  });
  return best;
}

/**
 * Quebra equilibrada: recebe as linhas da quebra gulosa e, se a última tiver 1 palavra e a anterior ≥ 3, desce uma
 * palavra (desde que caiba). `width(row)` devolve a largura da linha; `maxW` a largura máxima.
 */
export function balanceRows<T>(rows: T[][], width: (row: T[]) => number, maxW: number): T[][] {
  if (rows.length < 2) return rows;
  const out = rows.map((r) => [...r]);
  const last = out[out.length - 1]!;
  const prev = out[out.length - 2]!;
  if (last.length === 1 && prev.length >= 3) {
    const moved = [prev[prev.length - 1]!, ...last];
    if (width(moved) <= maxW) {
      prev.pop();
      out[out.length - 1] = moved;
    }
  }
  return out;
}

function lev(a: string, b: string): number {
  if (a === b) return 0;
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j]!;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length]!;
}

export type CaptionFix = { cueId: string; index: number; from: string; to: string; reason: "glossary" };
export const MAX_GLOSSARY_TERMS = 50;

/** Normaliza o glossário do cliente (termos de 2–40 caracteres, sem repetir, até 50). */
export function normalizeGlossary(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== "string") continue;
    const t = v.replace(/\s+/g, " ").trim().slice(0, 40);
    if (t.length >= 2 && !out.some((x) => fold(x) === fold(t))) out.push(t);
    if (out.length >= MAX_GLOSSARY_TERMS) break;
  }
  return out;
}

/**
 * Sugestões pelo glossário: palavra parecida com um termo (mesma inicial, distância ≤ 1 para termos de até 5 letras,
 * ≤ 2 acima) mas escrita diferente. Ex.: "ZELON" → "Zellon". Só termos de uma palavra. A pontuação é preservada.
 */
export function suggestCaptionFixes(cues: readonly { id: string; t: string }[], glossary: readonly string[]): CaptionFix[] {
  const terms = normalizeGlossary(glossary).filter((t) => !t.includes(" "));
  if (!terms.length) return [];
  const out: CaptionFix[] = [];
  for (const c of cues) {
    c.t.split(" ").forEach((tok, index) => {
      const w = core(tok);
      if (w.length < 3) return;
      for (const term of terms) {
        const a = fold(w);
        const b = fold(term);
        if (w === term || a[0] !== b[0]) continue;
        const max = b.length <= 5 ? 1 : 2;
        if (a === b || lev(a, b) <= max) {
          out.push({ cueId: c.id, index, from: tok, to: tok.replace(w, term), reason: "glossary" });
          break;
        }
      }
    });
  }
  return out;
}

/**
 * Troca a palavra `index` do texto do trecho preservando os tempos reais: se o trecho tem `words` com a mesma
 * contagem, só o texto daquela palavra muda. Devolve null se o índice não existir.
 */
export function replaceCueWord<C extends { t: string; words?: { s: number; e: number; w: string }[] }>(cue: C, index: number, to: string): C | null {
  const toks = cue.t.split(" ");
  const clean = to.replace(/\s+/g, " ").trim();
  if (index < 0 || index >= toks.length || !clean || clean.includes(" ")) return null;
  toks[index] = clean;
  const words = cue.words && cue.words.length === toks.length ? cue.words.map((w, i) => (i === index ? { ...w, w: clean } : w)) : cue.words;
  return { ...cue, t: toks.join(" "), ...(words ? { words } : {}) };
}

/** Aplica uma correção aceita pelo cliente no trecho da faixa (tempos preservados). Sem efeito se o texto mudou. */
export function applyCaptionFix<S extends { tracks: Record<string, { cues: { id: string; t: string; words?: { s: number; e: number; w: string }[] }[] }> }>(
  caps: S,
  mediaId: string,
  fix: CaptionFix,
): S {
  const tr = caps.tracks[mediaId];
  if (!tr) return caps;
  let changed = false;
  const cues = tr.cues.map((c) => {
    if (c.id !== fix.cueId || c.t.split(" ")[fix.index] !== fix.from) return c;
    const r = replaceCueWord(c, fix.index, fix.to);
    if (!r) return c;
    changed = true;
    return r;
  });
  return changed ? { ...caps, tracks: { ...caps.tracks, [mediaId]: { ...tr, cues } } } : caps;
}
