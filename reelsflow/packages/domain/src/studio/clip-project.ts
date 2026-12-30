/**
 * Auto Clips → projeto do Studio. Um corte aprovado vira um projeto NÃO destrutivo (mesma mídia, trecho in/out),
 * no formato escolhido (9:16 padrão), com enquadramento manual (posição horizontal) e, opcionalmente, as legendas
 * do trecho (cues da transcrição em tempo da origem). Puro: o app grava e renderiza.
 */
import { CAPTION_PRESETS, normalizeCaptions, segmentsToCues, type CaptionPreset, type StudioCaptions } from "./captions";
import type { ClipCandidate } from "./clips";
import { makeClip, normalizeStudio, type StudioConfig, type StudioFormat } from "./timeline";
import type { TranscribeLanguage, TranscriptSegment } from "./transcript";
import { normalizeColor, type ClipColor } from "./color";
import type { StudioFontId } from "./fonts";
import { SAFE_ZONES, fitCaptionToSafeZone, type SafePlatform } from "./safe-zones";
import { brandCaptionStyle, brandWatermark, type BrandKit } from "./brand-kit";
import { setWatermark } from "./timeline";

/**
 * Destinos: formato do quadro + altura da legenda fora das áreas que a interface de cada app cobre (botões laterais,
 * nome e descrição embaixo). Valores conservadores de "zona segura"; não são regras oficiais das plataformas.
 */
export const CLIP_DESTINATIONS = ["reels", "shorts", "tiktok", "feed"] as const;
export type ClipDestination = (typeof CLIP_DESTINATIONS)[number];
export const CLIP_DESTINATION_SPEC: Record<ClipDestination, { label: string; format: StudioFormat; captionY: number; safe?: SafePlatform }> = {
  reels: { label: "Instagram Reels (9:16)", format: "9:16", captionY: 0.68, safe: "instagram_reels" },
  shorts: { label: "YouTube Shorts (9:16)", format: "9:16", captionY: 0.7, safe: "youtube_shorts" },
  tiktok: { label: "TikTok (9:16)", format: "9:16", captionY: 0.62, safe: "tiktok" },
  feed: { label: "Feed (4:5)", format: "4:5", captionY: 0.8 },
};

/** V4 2.4: largura máxima de um bloco CENTRADO que não invade as margens laterais do destino. */
export const safeCaptionWidth = (p: SafePlatform) => Math.round((1 - 2 * Math.max(SAFE_ZONES[p].left, SAFE_ZONES[p].right)) * 1000) / 1000;

export type ClipProjectInput = {
  candidate: Pick<ClipCandidate, "startS" | "endS" | "title">;
  mediaId: string;
  sourceDurationS: number;
  format?: StudioFormat;
  /** -1 (esquerda) … 1 (direita): enquadramento manual no lugar de rastreamento de rosto */
  offsetX?: number;
  zoom?: number;
  /** define formato e altura da legenda (sobrepõe `format`) */
  destination?: ClipDestination;
  captions?: { segments: TranscriptSegment[]; language: TranscribeLanguage; preset: CaptionPreset; font?: StudioFontId } | null;
  /** Creative Library: filtro + ajustes do corte inteiro (mesma cor do Editor de vídeo; a mídia original não muda). */
  color?: ClipColor | null;
  /** V5.0: kit de identidade visual (cópia do estilo: legenda e marca-d'água); ausente = comportamento anterior */
  brand?: BrandKit | null;
};

export function buildClipProject(x: ClipProjectInput): { title: string; config: StudioConfig; captions: StudioCaptions | null } {
  const inS = Math.max(0, Math.min(x.candidate.startS, x.sourceDurationS));
  const outS = Math.max(inS, Math.min(x.candidate.endS, x.sourceDurationS));
  const color = normalizeColor(x.color);
  const clip = { ...makeClip("c1", x.mediaId, x.sourceDurationS), inS, outS, offsetX: x.offsetX ?? 0, zoom: x.zoom ?? 1, ...(color ? { color } : {}) };
  const dest = x.destination ? CLIP_DESTINATION_SPEC[x.destination] : null;
  const format = dest?.format ?? x.format;
  let config = normalizeStudio({ version: 1, clips: [clip], music: null, ...(format && format !== "9:16" ? { format } : {}) });
  const wm = x.brand ? brandWatermark(x.brand) : null;
  if (wm) config = setWatermark(config, wm);
  let captions: StudioCaptions | null = null;
  if (x.captions) {
    // só os segmentos que tocam o trecho (o resto não aparece e ocupa espaço)
    const segs = x.captions.segments.filter((s) => s.e > inS && s.s < outS);
    const cues = segmentsToCues(segs, { idPrefix: "a" });
    if (cues.length) {
      const style = x.brand
        ? brandCaptionStyle(x.brand, { platform: dest ? (dest.safe ?? null) : undefined, ...(dest ? { y: dest.captionY } : {}) })
        : null;
      if (style) captions = normalizeCaptions({ version: 1, style, tracks: { [x.mediaId]: { language: x.captions.language, source: "transcript", cues } } });
      else captions = normalizeCaptions({ version: 1, style: { balance: true, ...(dest?.safe ? fitCaptionToSafeZone({ ...CAPTION_PRESETS[x.captions.preset], y: dest.captionY }, dest.safe) : { ...CAPTION_PRESETS[x.captions.preset], ...(dest ? { y: dest.captionY } : {}) }), ...(x.captions.font ? { font: x.captions.font } : {}) }, tracks: { [x.mediaId]: { language: x.captions.language, source: "transcript", cues } } });
    }
  }
  const title = (x.candidate.title || "Corte").replace(/\s+/g, " ").trim().slice(0, 110);
  return { title, config, captions };
}
