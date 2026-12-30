/**
 * Edição em massa (fase 1): o MESMO ajuste aplicado a vários vídeos da Biblioteca, gerando um projeto do Studio
 * (rascunho) por vídeo. Não exporta, não publica e não chama IA: legendas só a partir de transcrição já salva.
 */
import { CAPTION_PRESETS, CAPTION_PRESET_IDS, EMPTY_CAPTIONS, segmentsToCues, setCaptionStyle, setTrack, type CaptionPreset, type StudioCaptions } from "./captions";
import { COLOR_PRESET_IDS, NEUTRAL_COLOR, type ColorPreset } from "./color";
import { brandCaptionStyle, brandWatermark, type BrandKit } from "./brand-kit";
import { EMPTY_STUDIO, STUDIO_FORMATS, addClip, makeClip, setClipColor, setWatermark, updateAdvanced, type StudioConfig, type StudioFormat } from "./timeline";
import { TRANSCRIBE_LANGUAGES, type TranscribeLanguage, type TranscriptSegment } from "./transcript";

export const BULK_MAX = 10;
export const BULK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
export type BulkPreset = { format: StudioFormat; color: ColorPreset; speed: number; captions: boolean; captionPreset: CaptionPreset; language: TranscribeLanguage };
export const DEFAULT_BULK_PRESET: BulkPreset = { format: "9:16", color: "none", speed: 1, captions: true, captionPreset: "bold", language: "pt" };

export function normalizeBulkPreset(raw: unknown): BulkPreset {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof BulkPreset, unknown>>;
  const pick = <T extends string>(list: readonly T[], v: unknown, d: T): T => (list.includes(v as T) ? (v as T) : d);
  return {
    format: pick(STUDIO_FORMATS, r.format, DEFAULT_BULK_PRESET.format),
    color: pick(COLOR_PRESET_IDS, r.color, DEFAULT_BULK_PRESET.color),
    speed: (BULK_SPEEDS as readonly number[]).includes(r.speed as number) ? (r.speed as number) : 1,
    captions: r.captions !== false,
    captionPreset: pick(CAPTION_PRESET_IDS, r.captionPreset, DEFAULT_BULK_PRESET.captionPreset),
    language: pick(TRANSCRIBE_LANGUAGES, r.language, DEFAULT_BULK_PRESET.language),
  };
}

export type BulkMedia = { id: string; name: string; durationS: number };

/** V5.0: `brand` (opcional) copia o estilo das legendas e a marca-d'água do kit para cada rascunho. */
export function buildBulkStudio(media: BulkMedia, preset: BulkPreset, segments?: readonly TranscriptSegment[] | null, brand?: BrandKit | null): { title: string; config: StudioConfig; captions: StudioCaptions | null } {
  const clipId = `clip-${media.id.slice(0, 8)}`;
  let config: StudioConfig = addClip({ ...EMPTY_STUDIO, format: preset.format }, makeClip(clipId, media.id, media.durationS));
  if (preset.speed !== 1) config = updateAdvanced(config, clipId, { speed: preset.speed });
  if (preset.color !== "none") config = setClipColor(config, clipId, { ...NEUTRAL_COLOR, preset: preset.color });
  const wm = brand ? brandWatermark(brand) : null;
  if (wm) config = setWatermark(config, wm);
  let captions: StudioCaptions | null = null;
  if (preset.captions && segments?.length) {
    captions = setTrack(brand ? { ...EMPTY_CAPTIONS, style: brandCaptionStyle(brand, preset.format === "9:16" ? {} : { platform: null }) } : setCaptionStyle(EMPTY_CAPTIONS, { ...CAPTION_PRESETS[preset.captionPreset] }), media.id, {
      language: preset.language,
      cues: segmentsToCues(segments, { idPrefix: "b" }),
      source: "transcript",
    });
    if (!captions.tracks[media.id]?.cues.length) captions = null;
  }
  const title = `${media.name}`.trim().slice(0, 100) || "Vídeo";
  return { title: `${title} (em massa)`, config, captions };
}
