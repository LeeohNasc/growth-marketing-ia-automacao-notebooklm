/**
 * Transcrição (M5): validação da resposta do Whisper (formato verbose_json da API compatível com OpenAI) e conversão
 * para os segmentos guardados em studio_transcripts. Função pura: nada de rede aqui.
 */

export const TRANSCRIBE_LANGUAGES = ["pt", "en", "es"] as const;
export type TranscribeLanguage = (typeof TRANSCRIBE_LANGUAGES)[number];

/**
 * Segmento em tempo do arquivo de origem (segundos). V4: `w` = tempos REAIS de cada palavra devolvidos pelo provedor,
 * compactos `[início, fim, palavra]` (centésimos de segundo). Ausente em transcrições antigas: nesse caso qualquer tempo
 * por palavra é estimado e NUNCA deve ser apresentado como real (ver `hasWordTimes`).
 */
export type TranscriptWordTuple = [number, number, string];
export type TranscriptSegment = { s: number; e: number; t: string; w?: TranscriptWordTuple[] };
export type TranscriptWord = { s: number; e: number; w: string };

/** Limite do JSON gravado (a coluna aceita 400 KB): acima disso as palavras são descartadas e os segmentos ficam. */
export const TRANSCRIPT_MAX_BYTES_WITH_WORDS = 380_000;
export const TRANSCRIPT_MAX_WORDS = 40_000;

export const TRANSCRIPT_MAX_SEGMENTS = 5000;
export const TRANSCRIPT_MAX_TEXT = 1000;
/** Folga aceita entre a duração devolvida pelo provedor e a duração da mídia (s). */
export const TRANSCRIPT_DURATION_SLACK_S = 2;

export type ParsedTranscript =
  | { ok: true; segments: TranscriptSegment[]; durationMs: number; words: "real" | "none" | "dropped_size" }
  | { ok: false; code: "invalid_output" | "duration_mismatch" };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Valida e normaliza a resposta. `mediaDurationS` é a duração conhecida da mídia (banco): uma resposta mais longa
 * indica que o áudio enviado não é o da mídia — rejeitada (não grava no cache).
 */
export function parseWhisperVerbose(raw: unknown, mediaDurationS: number): ParsedTranscript {
  if (!raw || typeof raw !== "object") return { ok: false, code: "invalid_output" };
  const o = raw as { duration?: unknown; segments?: unknown };
  const dur = num(o.duration);
  if (dur == null || dur < 0) return { ok: false, code: "invalid_output" };
  if (dur > mediaDurationS + TRANSCRIPT_DURATION_SLACK_S) return { ok: false, code: "duration_mismatch" };
  if (!Array.isArray(o.segments) || o.segments.length > TRANSCRIPT_MAX_SEGMENTS) return { ok: false, code: "invalid_output" };
  const out: TranscriptSegment[] = [];
  for (const seg of o.segments as unknown[]) {
    if (!seg || typeof seg !== "object") return { ok: false, code: "invalid_output" };
    const g = seg as { start?: unknown; end?: unknown; text?: unknown };
    const s = num(g.start);
    const e = num(g.end);
    if (s == null || e == null || typeof g.text !== "string") return { ok: false, code: "invalid_output" };
    const t = g.text.replace(/\s+/g, " ").trim().slice(0, TRANSCRIPT_MAX_TEXT);
    if (!t) continue;
    const start = Math.max(0, Math.min(s, dur));
    const end = Math.max(start, Math.min(e, dur));
    out.push({ s: r3(start), e: r3(end), t });
  }
  out.sort((a, b) => a.s - b.s);
  const words = parseWords((o as { words?: unknown }).words, dur);
  if (!words) return { ok: true, segments: out, durationMs: Math.round(dur * 1000), words: "none" };
  const withWords = attachWords(out, words);
  if (JSON.stringify(withWords).length > TRANSCRIPT_MAX_BYTES_WITH_WORDS) {
    return { ok: true, segments: out, durationMs: Math.round(dur * 1000), words: "dropped_size" };
  }
  return { ok: true, segments: withWords, durationMs: Math.round(dur * 1000), words: withWords.some((g) => g.w?.length) ? "real" : "none" };
}

/** Palavras do `verbose_json` (`timestamp_granularities[]=word`). Formato inválido → null (segue só com segmentos). */
function parseWords(raw: unknown, dur: number): TranscriptWord[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > TRANSCRIPT_MAX_WORDS) return null;
  const out: TranscriptWord[] = [];
  for (const it of raw as unknown[]) {
    if (!it || typeof it !== "object") return null;
    const x = it as { word?: unknown; start?: unknown; end?: unknown };
    const s = num(x.start);
    const e = num(x.end);
    if (s == null || e == null || typeof x.word !== "string") return null;
    const w = x.word.replace(/\s+/g, " ").trim().slice(0, 60);
    if (!w) continue;
    const start = Math.max(0, Math.min(s, dur));
    out.push({ s: start, e: Math.max(start, Math.min(e, dur)), w });
  }
  out.sort((a, b) => a.s - b.s);
  return out.length ? out : null;
}

/**
 * Cada palavra vai para o segmento em que o seu ponto médio cai, contando até o início do segmento seguinte (o provedor
 * devolve palavras contíguas: a última antes de uma pausa costuma "esticar" sobre o silêncio e o seu meio cai depois do
 * fim do segmento; sem isso ela se perderia). Medido na homologação: o fim do segmento é mais fiel que o da palavra
 * esticada, então o fim da palavra é limitado a `fim do segmento + WORD_END_SLACK_S`. Nenhum tempo é inventado.
 */
export const WORD_END_SLACK_S = 0.12;
/**
 * V4.1: ponto de corte entre o trecho atual e o próximo para atribuir palavras (pelo meio da palavra).
 * O provedor começa a 1ª palavra de um trecho um pouco ANTES do início do trecho; por isso o corte é 0,5 s antes do
 * próximo início, mas nunca antes do fim do trecho atual nem depois do início do próximo.
 */
export function wordCut(seg: { e: number }, next: { s: number } | undefined): number {
  if (!next) return Infinity;
  return Math.min(next.s, Math.max(seg.e, next.s - 0.5));
}

function attachWords(segs: TranscriptSegment[], words: TranscriptWord[]): TranscriptSegment[] {
  let wi = 0;
  return segs.map((g, i) => {
    const mine: TranscriptWordTuple[] = [];
    const next = segs[i + 1];
    const limit = wordCut(g, next);
    while (wi < words.length && (words[wi]!.s + words[wi]!.e) / 2 < g.s - 0.5) wi++;
    while (wi < words.length && (words[wi]!.s + words[wi]!.e) / 2 < limit - 1e-3) {
      const w = words[wi++]!;
      const e = Math.min(w.e, g.e + WORD_END_SLACK_S);
      const st = Math.min(w.s, e);
      mine.push([r2(st), r2(Math.max(st, e)), w.w]);
    }
    return mine.length ? { ...g, w: mine } : g;
  });
}

/** Verdadeiro só quando a transcrição tem tempos reais por palavra (transcrições antigas: falso). */
export const hasWordTimes = (segments: readonly TranscriptSegment[]): boolean => segments.some((g) => Array.isArray(g.w) && g.w.length > 0);

/** Palavras com tempo real, em ordem; tuplas malformadas são descartadas (dados antigos ou editados). */
export function transcriptWords(segments: readonly TranscriptSegment[]): TranscriptWord[] {
  const out: TranscriptWord[] = [];
  for (const g of segments) {
    if (!Array.isArray(g.w)) continue;
    for (const t of g.w) {
      if (!Array.isArray(t) || t.length !== 3) continue;
      const [s, e, w] = t;
      if (typeof s === "number" && typeof e === "number" && Number.isFinite(s) && Number.isFinite(e) && e >= s && typeof w === "string" && w) out.push({ s, e, w });
    }
  }
  return out.sort((a, b) => a.s - b.s);
}

/** Escritas que não são o alfabeto latino (pt/en/es usam o latino). Nome em pt-BR para a mensagem. */
const FOREIGN_SCRIPTS: { name: string; re: RegExp }[] = [
  { name: "coreano", re: /[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7AF]/gu },
  { name: "japonês", re: /[\u3040-\u30FF]/gu },
  { name: "chinês", re: /[\u3400-\u4DBF\u4E00-\u9FFF]/gu },
  { name: "russo (cirílico)", re: /[\u0400-\u04FF]/gu },
  { name: "árabe", re: /[\u0600-\u06FF]/gu },
  { name: "hebraico", re: /[\u0590-\u05FF]/gu },
  { name: "tailandês", re: /[\u0E00-\u0E7F]/gu },
  { name: "hindi (devanágari)", re: /[\u0900-\u097F]/gu },
  { name: "grego", re: /[\u0370-\u03FF]/gu },
];

/**
 * O Whisper pode ignorar o idioma pedido quando o áudio está claramente em outra língua e devolver o texto nessa
 * língua (ex.: pede "pt", vem coreano). Os idiomas aceitos (pt, en, es) usam o alfabeto latino: se a maior parte das
 * letras estiver em outra escrita, a transcrição não corresponde ao idioma escolhido e NÃO deve virar legenda nem cache.
 * Kana tem prioridade sobre ideogramas (japonês usa os dois).
 */
export function transcriptLanguageMismatch(segments: TranscriptSegment[]): { mismatch: false } | { mismatch: true; detected: string } {
  const text = segments.map((s) => s.t).join(" ");
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  if (letters < 4) return { mismatch: false };
  let best = { name: "", n: 0 };
  let foreign = 0;
  for (const s of FOREIGN_SCRIPTS) {
    const n = (text.match(s.re) ?? []).length;
    foreign += n;
    if (n > best.n || (s.name === "japonês" && n > 0 && best.name === "chinês")) best = { name: s.name, n };
  }
  if (best.name === "chinês" && (text.match(FOREIGN_SCRIPTS[1]!.re) ?? []).length > 0) best.name = "japonês";
  return foreign / letters > 0.3 ? { mismatch: true, detected: best.name } : { mismatch: false };
}

/** Idioma falado: um dos idiomas de legenda ou detecção automática pelo provedor. */
export const TRANSCRIBE_SPOKEN = [...TRANSCRIBE_LANGUAGES, "auto"] as const;
export type TranscribeSpoken = (typeof TRANSCRIBE_SPOKEN)[number];

const WHISPER_NAMES: Record<string, string> = {
  portuguese: "pt", english: "en", spanish: "es", korean: "ko", japanese: "ja", chinese: "zh", french: "fr", german: "de",
  italian: "it", russian: "ru", arabic: "ar", hindi: "hi", turkish: "tr", dutch: "nl", polish: "pl", ukrainian: "uk",
  thai: "th", vietnamese: "vi", indonesian: "id", hebrew: "he", greek: "el", swedish: "sv", catalan: "ca", romanian: "ro",
  tagalog: "tl", malay: "ms", czech: "cs", hungarian: "hu", danish: "da", finnish: "fi", norwegian: "no",
};
/** Nome devolvido pelo Whisper ("korean", "Korean" ou "ko") → código curto; desconhecido/ inválido → null. */
export function whisperLanguageCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  if (/^[a-z]{2}$/.test(v)) return v;
  return WHISPER_NAMES[v] ?? (/^[a-z]{3,24}$/.test(v) ? v : null);
}
const LANGUAGE_NAME_PT: Record<string, string> = {
  pt: "português", en: "inglês", es: "espanhol", ko: "coreano", ja: "japonês", zh: "chinês", fr: "francês", de: "alemão",
  it: "italiano", ru: "russo", ar: "árabe", hi: "hindi", tr: "turco", nl: "holandês", pl: "polonês", uk: "ucraniano",
  th: "tailandês", vi: "vietnamita", id: "indonésio", he: "hebraico", el: "grego",
};
/** Nome do idioma em português para mensagens ("ko" → "coreano"); desconhecido → o próprio código. */
export const languageNamePt = (code: string | null | undefined) => (code ? (LANGUAGE_NAME_PT[code] ?? code) : "idioma desconhecido");
