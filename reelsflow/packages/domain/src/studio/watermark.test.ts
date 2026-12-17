import { describe, expect, it } from "vitest";
import { EMPTY_STUDIO, normalizeStudio, normalizeWatermark, setWatermark, watermarkRect } from "./timeline";

const ID = "3f1c2b8e-1d2a-4c5b-9e6f-0a1b2c3d4e5f";

describe("marca d'água", () => {
  it("normaliza: id inválido some; faixas ajustadas; padrão no canto inferior direito", () => {
    expect(normalizeWatermark({ mediaId: "x" })).toBeNull();
    expect(normalizeWatermark({ mediaId: ID })).toEqual({ mediaId: ID, position: "br", size: 0.18, opacity: 0.85 });
    expect(normalizeWatermark({ mediaId: ID, position: "zz", size: 9, opacity: -1 })).toEqual({ mediaId: ID, position: "br", size: 0.4, opacity: 0.1 });
  });
  it("sobrevive ao salvar/carregar e pode ser removida", () => {
    const a = setWatermark(EMPTY_STUDIO, { mediaId: ID, position: "tl" });
    const b = normalizeStudio(JSON.parse(JSON.stringify(a)));
    expect(b.watermark).toEqual({ mediaId: ID, position: "tl", size: 0.18, opacity: 0.85 });
    expect(setWatermark(setWatermark(b, { opacity: 0.5 }), null).watermark).toBeUndefined();
    expect(setWatermark(b, { opacity: 0.5 }).watermark?.position).toBe("tl");
  });
  it("retângulo mantém a proporção e respeita a margem nos 4 cantos", () => {
    const img = { width: 400, height: 200 };
    expect(watermarkRect({ position: "br", size: 0.2 }, img, 1080, 1920)).toEqual({ x: 1080 - 43 - 216, y: 1920 - 43 - 108, w: 216, h: 108 });
    expect(watermarkRect({ position: "tl", size: 0.2 }, img, 1080, 1920)).toEqual({ x: 43, y: 43, w: 216, h: 108 });
    expect(watermarkRect({ position: "tr", size: 0.2 }, img, 1920, 1080)).toMatchObject({ x: 1920 - 43 - 384, y: 43 });
    expect(watermarkRect({ position: "bl", size: 0.2 }, { width: 0, height: 0 }, 1080, 1920)).toBeNull();
  });
});
