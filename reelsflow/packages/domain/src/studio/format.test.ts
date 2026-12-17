import { describe, expect, it } from "vitest";
import { EMPTY_STUDIO, STUDIO_FORMATS, normalizeStudio, setStudioFormat, studioFormat, studioOutputSize } from "./timeline";

describe("M4 formatos", () => {
  it("tamanhos cheio e reduzido, sempre pares", () => {
    expect(studioOutputSize("9:16")).toEqual({ width: 1080, height: 1920 });
    expect(studioOutputSize("9:16", 1280)).toEqual({ width: 720, height: 1280 });
    expect(studioOutputSize("1:1")).toEqual({ width: 1080, height: 1080 });
    expect(studioOutputSize("1:1", 1280)).toEqual({ width: 720, height: 720 });
    expect(studioOutputSize("4:5")).toEqual({ width: 1080, height: 1350 });
    expect(studioOutputSize("4:5", 1280)).toEqual({ width: 720, height: 900 });
    expect(studioOutputSize("16:9")).toEqual({ width: 1920, height: 1080 });
    expect(studioOutputSize("16:9", 1280)).toEqual({ width: 1280, height: 720 });
    expect(studioOutputSize(undefined)).toEqual({ width: 1080, height: 1920 });
    for (const f of STUDIO_FORMATS) for (const r of [1920, 1280] as const) {
      const d = studioOutputSize(f, r);
      expect(d.width % 2).toBe(0);
      expect(d.height % 2).toBe(0);
    }
  });
  it("proporção exata por formato", () => {
    const ratio = (f: (typeof STUDIO_FORMATS)[number]) => { const d = studioOutputSize(f); return d.width / d.height; };
    expect(ratio("9:16")).toBeCloseTo(9 / 16, 6);
    expect(ratio("1:1")).toBe(1);
    expect(ratio("4:5")).toBeCloseTo(0.8, 6);
    expect(ratio("16:9")).toBeCloseTo(16 / 9, 6);
  });
  it("9:16 é o padrão e não é gravado (compatível com projetos antigos)", () => {
    expect(studioFormat(EMPTY_STUDIO)).toBe("9:16");
    const sq = setStudioFormat(EMPTY_STUDIO, "1:1");
    expect(sq.format).toBe("1:1");
    expect("format" in setStudioFormat(sq, "9:16")).toBe(false);
  });
  it("normalize mantém formato válido e descarta inválido", () => {
    expect(normalizeStudio({ version: 1, clips: [], music: null, format: "4:5" }).format).toBe("4:5");
    expect(normalizeStudio({ version: 1, clips: [], music: null, format: "21:9" }).format).toBeUndefined();
    expect(normalizeStudio({ version: 1, clips: [], music: null, format: 3 }).format).toBeUndefined();
    expect("format" in normalizeStudio({ version: 1, clips: [], music: null, format: "9:16" })).toBe(false);
  });
});
