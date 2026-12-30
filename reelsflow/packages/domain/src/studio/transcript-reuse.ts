/**
 * Creative Productivity V5.0 — reutilização de transcrições salvas (sem nova chamada de IA).
 *
 * Compatível = mesmo vídeo E mesma versão do arquivo (sha256), no idioma pedido (ou "auto" com o idioma detectado
 * igual). Preferência: tempos por palavra reais > só trechos; depois a mais recente. Nunca substitui nada sozinha:
 * quem chama decide oferecer o botão. O workspace é garantido pela RLS e pelo filtro explícito da consulta.
 */
import { hasWordTimes, type TranscriptSegment } from "./transcript";

export type SavedTranscriptRow = {
  id: string;
  media_id: string;
  media_sha256: string;
  language: string;
  detected_language?: string | null;
  engine_version: number;
  created_at: string;
  segments: unknown;
};
export type ReusableTranscript = {
  id: string;
  segments: TranscriptSegment[];
  /** idioma da fala (o pedido ou o detectado) */
  language: string | null;
  wordTimes: "real" | "none";
  createdAt: string;
  engineVersion: number;
};
export type ReuseVerdict =
  | { kind: "reusable"; best: ReusableTranscript; others: number }
  | { kind: "none" }
  /** existe, mas de outra versão do arquivo ou de outro idioma (não reutilizável) */
  | { kind: "incompatible"; reason: "file_changed" | "language"; count: number };

const segs = (v: unknown): TranscriptSegment[] | null =>
  Array.isArray(v) && v.every((s) => s && typeof s === "object" && typeof (s as TranscriptSegment).t === "string") ? (v as TranscriptSegment[]) : null;

/**
 * @param want idioma desejado da FALA: "pt" | "en" | "es" | "auto" (qualquer) | null (qualquer)
 */
export function pickReusableTranscript(rows: readonly SavedTranscriptRow[], media: { id: string; sha256: string | null }, want: string | null = null): ReuseVerdict {
  const mine = rows.filter((r) => r.media_id === media.id);
  if (!mine.length) return { kind: "none" };
  const sameFile = mine.filter((r) => media.sha256 && r.media_sha256 === media.sha256);
  if (!sameFile.length) return { kind: "incompatible", reason: "file_changed", count: mine.length };
  const lang = (r: SavedTranscriptRow) => (r.language === "auto" ? (r.detected_language ?? null) : r.language);
  const okLang = sameFile.filter((r) => !want || want === "auto" || lang(r) === want);
  const usable = okLang
    .map((r) => ({ r, s: segs(r.segments) }))
    .filter((x): x is { r: SavedTranscriptRow; s: TranscriptSegment[] } => !!x.s && x.s.some((s) => s.t.trim()));
  if (!usable.length) return okLang.length ? { kind: "none" } : { kind: "incompatible", reason: "language", count: sameFile.length };
  usable.sort((a, b) => Number(hasWordTimes(b.s)) - Number(hasWordTimes(a.s)) || b.r.engine_version - a.r.engine_version || b.r.created_at.localeCompare(a.r.created_at));
  const { r, s } = usable[0]!;
  return {
    kind: "reusable",
    best: { id: r.id, segments: s, language: lang(r), wordTimes: hasWordTimes(s) ? "real" : "none", createdAt: r.created_at, engineVersion: r.engine_version },
    others: usable.length - 1,
  };
}
