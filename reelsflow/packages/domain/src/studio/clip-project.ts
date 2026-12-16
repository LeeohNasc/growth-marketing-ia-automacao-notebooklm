/**
 * Auto Clips → projeto do Studio. Um corte aprovado vira um projeto NÃO destrutivo (mesma mídia, trecho in/out),
 * no formato escolhido (9:16 padrão), com enquadramento manual (posição horizontal) e, opcionalmente, as legendas
 * do trecho (cues da transcrição em tempo da origem). Puro: o app grava e renderiza.
 */
import { CAPTION_PRESETS, normalizeCaptions, segmentsToCues, type CaptionPreset, type StudioCaptions } from "./captions";
import type { ClipCandidate } from "./clips";
import { makeClip, normalizeStudio, type StudioConfig, type StudioFormat } from "./timeline";
import type { TranscribeLanguage, TranscriptSegment } from "./transcript";

export type ClipProjectInput = {
  candidate: Pick<ClipCandidate, "startS" | "endS" | "title">;
  mediaId: string;
  sourceDurationS: number;
  format?: StudioFormat;
  /** -1 (esquerda) … 1 (direita): enquadramento manual no lugar de rastreamento de rosto */
  offsetX?: number;
  zoom?: number;
  captions?: { segments: TranscriptSegment[]; language: TranscribeLanguage; preset: CaptionPreset } | null;
};

export function buildClipProject(x: ClipProjectInput): { title: string; config: StudioConfig; captions: StudioCaptions | null } {
  const inS = Math.max(0, Math.min(x.candidate.startS, x.sourceDurationS));
  const outS = Math.max(inS, Math.min(x.candidate.endS, x.sourceDurationS));
  const clip = { ...makeClip("c1", x.mediaId, x.sourceDurationS), inS, outS, offsetX: x.offsetX ?? 0, zoom: x.zoom ?? 1 };
  const config = normalizeStudio({ version: 1, clips: [clip], music: null, ...(x.format && x.format !== "9:16" ? { format: x.format } : {}) });
  let captions: StudioCaptions | null = null;
  if (x.captions) {
    // só os segmentos que tocam o trecho (o resto não aparece e ocupa espaço)
    const segs = x.captions.segments.filter((s) => s.e > inS && s.s < outS);
    const cues = segmentsToCues(segs, { idPrefix: "a" });
    if (cues.length) {
      captions = normalizeCaptions({ version: 1, style: CAPTION_PRESETS[x.captions.preset], tracks: { [x.mediaId]: { language: x.captions.language, source: "transcript", cues } } });
    }
  }
  const title = (x.candidate.title || "Corte").replace(/\s+/g, " ").trim().slice(0, 110);
  return { title, config, captions };
}
