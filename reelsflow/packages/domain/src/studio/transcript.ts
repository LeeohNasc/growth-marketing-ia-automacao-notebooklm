/**
 * Transcrição (M5): validação da resposta do Whisper (formato verbose_json da API compatível com OpenAI) e conversão
 * para os segmentos guardados em studio_transcripts. Função pura: nada de rede aqui.
 */

export const TRANSCRIBE_LANGUAGES = ["pt", "en", "es"] as const;
export type TranscribeLanguage = (typeof TRANSCRIBE_LANGUAGES)[number];

/** Segmento em tempo do arquivo de origem (segundos). */
export type TranscriptSegment = { s: number; e: number; t: string };

export const TRANSCRIPT_MAX_SEGMENTS = 5000;
export const TRANSCRIPT_MAX_TEXT = 1000;
/** Folga aceita entre a duração devolvida pelo provedor e a duração da mídia (s). */
export const TRANSCRIPT_DURATION_SLACK_S = 2;

export type ParsedTranscript =
  | { ok: true; segments: TranscriptSegment[]; durationMs: number }
  | { ok: false; code: "invalid_output" | "duration_mismatch" };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const r3 = (n: number) => Math.round(n * 1000) / 1000;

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
  return { ok: true, segments: out, durationMs: Math.round(dur * 1000) };
}
