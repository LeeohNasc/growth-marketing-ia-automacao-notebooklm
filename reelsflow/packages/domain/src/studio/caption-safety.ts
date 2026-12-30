/**
 * V3.1 — revisão de legendas antes de publicar. A transcrição automática pode ouvir errado (na validação real do
 * Auto Clips, "forte" virou um palavrão) e a legenda vai QUEIMADA no MP4. Isto não censura nem bloqueia: só aponta
 * palavras sensíveis para a pessoa revisar. Comparação por palavra inteira, sem acento e sem diferença de maiúsculas.
 */
const SENSITIVE = [
  "foda", "fodase", "foda-se", "foda-te", "fodido", "fodida", "porra", "caralho", "merda", "buceta", "boceta",
  "puta", "puto", "putaria", "arrombado", "arrombada", "cuzao", "viado", "babaca", "otario", "otaria",
  "desgracado", "desgracada", "piranha", "vagabunda", "vagabundo", "fdp", "pqp", "vsf", "tnc", "krl", "crl",
  "fuck", "fucking", "shit", "bitch", "asshole",
] as const;
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const SET = new Set(SENSITIVE.map(fold));

/** Palavras sensíveis encontradas no texto (na forma em que aparecem), sem repetir. */
export function sensitiveWords(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu)) {
    const w = m[0];
    const f = fold(w);
    if ((SET.has(f) || SET.has(f.replace(/-/g, ""))) && !out.some((x) => fold(x) === f)) out.push(w);
  }
  return out;
}

export type CaptionFlag = { s: number; e: number; t: string; words: string[] };
/** Trechos (com tempo) que contêm palavras sensíveis; `range` limita ao intervalo usado (s da origem). */
export function flagCaptions(cues: readonly { s: number; e: number; t: string }[], range?: [number, number]): CaptionFlag[] {
  const out: CaptionFlag[] = [];
  for (const c of cues) {
    if (range && (c.e <= range[0] || c.s >= range[1])) continue;
    const words = sensitiveWords(c.t);
    if (words.length) out.push({ s: c.s, e: c.e, t: c.t, words });
  }
  return out;
}
