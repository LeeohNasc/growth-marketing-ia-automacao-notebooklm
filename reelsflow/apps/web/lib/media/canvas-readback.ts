"use client";
/**
 * Leitura dos pixels do quadro composto SEM alocar um ImageData novo por quadro (getImageData cria ~8 MB a cada quadro
 * em 1080p — 240 MB/s de lixo a 30 fps). Copia para UM buffer reaproveitado via VideoFrame.copyTo (RGBA, sRGB);
 * se o navegador não suportar a conversão, volta para getImageData (comportamento anterior).
 */
type Ctx2D = CanvasRenderingContext2D;
export function canvasReader(canvas: HTMLCanvasElement, ctx: Ctx2D, W: number, H: number) {
  const reuse = new ImageData(W, H);
  let mode: "copy" | "get" | null = null;
  return async function read(): Promise<ImageData> {
    if (mode !== "get" && typeof VideoFrame !== "undefined") {
      let vf: VideoFrame | null = null;
      try {
        vf = new VideoFrame(canvas, { timestamp: 0, alpha: "discard" });
        await vf.copyTo(reuse.data, { format: "RGBA", colorSpace: "srgb" } as VideoFrameCopyToOptions);
        mode = "copy";
        return reuse;
      } catch {
        if (mode === "copy") throw new Error("Falha ao ler o quadro composto.");
        mode = "get";
      } finally {
        vf?.close();
      }
    }
    return ctx.getImageData(0, 0, W, H);
  };
}
