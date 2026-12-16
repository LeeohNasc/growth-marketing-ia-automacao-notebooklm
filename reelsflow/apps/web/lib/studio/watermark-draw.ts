import { watermarkRect, type StudioWatermark } from "@reelsflow/domain";

/** Imagem já decodificada da marca d'água (mesma na prévia e na exportação). */
export type WatermarkImage = {
  image: CanvasImageSource;
  width: number;
  height: number;
};
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function drawWatermark(
  ctx: Ctx,
  wm: StudioWatermark | undefined,
  img: WatermarkImage | null | undefined,
  W: number,
  H: number,
): boolean {
  if (!wm || !img) return false;
  const r = watermarkRect(wm, img, W, H);
  if (!r) return false;
  ctx.save();
  ctx.globalAlpha = wm.opacity;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img.image, r.x, r.y, r.w, r.h);
  ctx.restore();
  return true;
}

/** Baixa e decodifica a imagem (PNG/JPEG/WebP). Limite de 8 MB para não travar o navegador. */
export async function loadWatermarkImage(blob: Blob): Promise<WatermarkImage> {
  if (blob.size > 8 * 1024 * 1024)
    throw new Error("A imagem da marca d'água passa de 8 MB.");
  const bmp = await createImageBitmap(blob);
  return { image: bmp, width: bmp.width, height: bmp.height };
}
