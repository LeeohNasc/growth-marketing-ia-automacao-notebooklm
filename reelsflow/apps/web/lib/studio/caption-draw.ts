/**
 * M5 — desenho das legendas. UMA função para a prévia e para a exportação (burn-in no MP4): mesmo mapeamento pelos
 * cortes (captionsOnTimeline), mesmo bloco (captionAt) e mesmo layout (layoutCaption). Desenhada por cima dos textos.
 */
import { captionAt, captionFont, layoutCaption, type CaptionStyle, type TimelineCue } from "@reelsflow/domain";
import { canvasMeasure, ensureFontFor } from "./text-draw";

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const ensureCaptionFont = (style: CaptionStyle) => ensureFontFor(style.font, captionFont(style, 40));

function rgba(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** Entrada do bloco (Creative Library V2): 0,22 s a partir do início do bloco. */
const CAPTION_ANIM_S = 0.22;

/**
 * Desenha a legenda ativa no instante t (tempo da timeline) num quadro W×H. Devolve true se desenhou.
 * Sem os campos opcionais do estilo, o desenho é exatamente o original (tarja preta 62%, contorno preto 0,14).
 */
export function drawCaptions(ctx: Ctx, cues: readonly TimelineCue[], style: CaptionStyle, t: number, W: number, H: number): boolean {
  if (!cues.length) return false;
  const chunk = captionAt(cues, t, style);
  if (!chunk || !chunk.words.length) return false;
  const L = layoutCaption(chunk, style, W, H, canvasMeasure(ctx));
  ctx.save();
  // entrada do bloco
  if (style.anim && style.anim !== "none" && chunk.start !== undefined) {
    const p = Math.min(1, Math.max(0, (t - chunk.start) / CAPTION_ANIM_S));
    const e = 1 - Math.pow(1 - p, 3);
    if (p < 1) {
      const cx = L.box.x + L.box.w / 2;
      const cy = L.box.y + L.box.h / 2;
      if (style.anim === "fade") ctx.globalAlpha *= e;
      if (style.anim === "rise") {
        ctx.globalAlpha *= e;
        ctx.translate(0, (1 - e) * L.fontPx * 0.6);
      }
      if (style.anim === "pop") {
        const k = 0.75 + 0.25 * e;
        ctx.translate(cx, cy);
        ctx.scale(k, k);
        ctx.translate(-cx, -cy);
      }
    }
  }
  const m = ctx.getTransform();
  const dk = Math.hypot(m.a, m.b);
  const boxFill = style.boxColor ? rgba(style.boxColor, style.boxOpacity ?? 0.62) : style.boxOpacity !== undefined ? rgba("#000000", style.boxOpacity) : "rgba(0, 0, 0, 0.62)";
  const radius = L.fontPx * (style.boxRadius ?? 0.25);
  const rrect = (x: number, y: number, w: number, h: number) => {
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, radius);
    else ctx.rect(x, y, w, h);
    ctx.fill();
  };
  if (style.box && style.boxMode !== "word") {
    ctx.fillStyle = boxFill;
    rrect(L.box.x, L.box.y, L.box.w, L.box.h);
  }
  ctx.font = L.font;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  const scaleOf = (w: { active: boolean }) => (w.active && style.activeScale ? style.activeScale : 1);
  for (const line of L.lines) {
    for (const w of line.words) {
      if (w.shown === false) continue;
      const k = scaleOf(w);
      ctx.save();
      if (k !== 1) {
        const cx = w.x + w.width / 2;
        ctx.translate(cx, w.y);
        ctx.scale(k, k);
        ctx.translate(-cx, -w.y);
      }
      if (style.box && style.boxMode === "word" && w.active) {
        const pad = L.fontPx * 0.18;
        ctx.fillStyle = boxFill;
        rrect(w.x - pad, w.y - L.lineH / 2 + pad * 0.3, w.width + pad * 2, L.lineH - pad * 0.6);
      }
      if (style.shadow) {
        ctx.shadowColor = "rgba(0, 0, 0, 0.6)";
        ctx.shadowBlur = L.fontPx * 0.15 * dk;
        ctx.shadowOffsetY = L.fontPx * 0.05 * dk;
      }
      if (style.stroke) {
        ctx.lineWidth = Math.max(2, L.fontPx * (style.strokeWidth ?? 0.14));
        ctx.strokeStyle = style.strokeColor ?? "#000000";
        ctx.strokeText(w.w, w.x, w.y);
        if (style.shadow) ctx.shadowColor = "transparent";
      }
      if (style.glow) {
        ctx.shadowColor = style.glow;
        ctx.shadowBlur = L.fontPx * 0.35 * dk;
        ctx.shadowOffsetY = 0;
      }
      ctx.fillStyle = w.active ? style.highlight : w.emph && style.emphasis ? style.emphasis : style.color;
      ctx.fillText(w.w, w.x, w.y);
      ctx.restore();
    }
  }
  ctx.restore();
  return true;
}
