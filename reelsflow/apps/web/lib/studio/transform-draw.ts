import { coverCrop, type ClipTransform } from "@reelsflow/domain";
type Rect = { x: number; y: number; w: number; h: number };
type Source = { width: number; height: number };
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
/** Mesmo desenho na prévia e no MP4, com rotação em torno do centro da região. */
export function paintTransformed(ctx: Ctx, source: Source, box: Rect, t: ClipTransform, draw: (crop: Rect, dest: Rect) => void) {
  if (t.rotation === 0 && t.opacity === 1) { draw(coverCrop(source, box, t), box); return; }
  const radians = t.rotation * Math.PI / 180;
  const w = Math.abs(Math.cos(radians)) * box.w + Math.abs(Math.sin(radians)) * box.h;
  const h = Math.abs(Math.sin(radians)) * box.w + Math.abs(Math.cos(radians)) * box.h;
  ctx.save(); ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.clip();
  ctx.translate(box.x + box.w / 2, box.y + box.h / 2); ctx.rotate(radians); ctx.globalAlpha = t.opacity;
  draw(coverCrop(source, { w, h }, t), { x: -w / 2, y: -h / 2, w, h }); ctx.restore();
}
export function paintTransition(ctx: Ctx, f: { color: string; alpha: number } | null, w: number, h: number) {
  if (!f?.alpha) return;
  ctx.save(); ctx.fillStyle = f.color; ctx.globalAlpha = f.alpha; ctx.fillRect(0, 0, w, h); ctx.restore();
}
