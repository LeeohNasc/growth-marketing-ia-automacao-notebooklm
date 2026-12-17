/**
 * M5 — desenho das legendas. UMA função para a prévia e para a exportação (burn-in no MP4): mesmo mapeamento pelos
 * cortes (captionsOnTimeline), mesmo bloco (captionAt) e mesmo layout (layoutCaption). Desenhada por cima dos textos.
 */
import { captionAt, captionFont, layoutCaption, type CaptionStyle, type TimelineCue } from "@reelsflow/domain";
import { canvasMeasure, ensureFontFor } from "./text-draw";

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const ensureCaptionFont = (style: CaptionStyle) => ensureFontFor(style.font, captionFont(style, 40));

/** Desenha a legenda ativa no instante t (tempo da timeline) num quadro W×H. Devolve true se desenhou. */
export function drawCaptions(ctx: Ctx, cues: readonly TimelineCue[], style: CaptionStyle, t: number, W: number, H: number): boolean {
  if (!cues.length) return false;
  const chunk = captionAt(cues, t, style);
  if (!chunk || !chunk.words.length) return false;
  const L = layoutCaption(chunk, style, W, H, canvasMeasure(ctx));
  ctx.save();
  if (style.box) {
    ctx.fillStyle = "rgba(0, 0, 0, 0.62)";
    const r = L.fontPx * 0.25;
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") ctx.roundRect(L.box.x, L.box.y, L.box.w, L.box.h, r);
    else ctx.rect(L.box.x, L.box.y, L.box.w, L.box.h);
    ctx.fill();
  }
  ctx.font = L.font;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  for (const line of L.lines) {
    for (const w of line.words) {
      if (style.stroke) {
        ctx.lineWidth = Math.max(2, L.fontPx * 0.14);
        ctx.strokeStyle = "#000000";
        ctx.strokeText(w.w, w.x, w.y);
      }
      ctx.fillStyle = w.active ? style.highlight : style.color;
      ctx.fillText(w.w, w.x, w.y);
    }
  }
  ctx.restore();
  return true;
}
