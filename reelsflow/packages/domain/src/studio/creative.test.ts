import { describe, expect, it } from "vitest";
import {
  ADJUST_RANGE,
  COLOR_ADJUST_KEYS,
  COLOR_PRESETS,
  FILTER_CATEGORIES,
  FILTER_IDS,
  NEUTRAL_ADJUST,
  applyColorLut,
  buildColorLut,
  colorUsesFrame,
  effectiveColor,
  normalizeColor,
  resetAdjust,
  type ClipColor,
  type ColorAdjustKey,
} from "./color";
import { FONT_CATEGORIES, STUDIO_FONTS, STUDIO_FONT_IDS } from "./text";

const C = (p: { preset?: ClipColor["preset"]; intensity?: number; adjust?: Partial<Record<ColorAdjustKey, number>> }): ClipColor => ({
  preset: p.preset ?? "none",
  intensity: p.intensity ?? 1,
  adjust: { ...NEUTRAL_ADJUST, ...(p.adjust ?? {}) },
});
const one = (c: ClipColor, r: number, g: number, b: number): [number, number, number] => {
  const d = new Uint8ClampedArray([r, g, b, 255]);
  const lut = buildColorLut(c);
  if (lut) applyColorLut(d, 1, lut);
  return [d[0]!, d[1]!, d[2]!];
};
const key = (d: Uint8ClampedArray) => Array.from(d).join(",");
const differs = (a: Uint8ClampedArray, b: Uint8ClampedArray) => key(a) !== key(b);
/** Imagem de teste determinística (gradientes + bordas). */
function sample(w: number, h: number) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      d[i] = (x * 37 + y * 11) & 255;
      d[i + 1] = (x * 5 + y * 23 + 40) & 255;
      d[i + 2] = ((x ^ y) * 9) & 255;
      d[i + 3] = 255;
    }
  return d;
}

// ------------------------------------------------------------ referência congelada da 1ª versão (6 filtros, 5 ajustes)
type LegacyParams = { exposure: number; brightness: number; contrast: number; saturation: number; temperature: number; fade: number };
const LEGACY: Record<string, LegacyParams> = {
  none: { exposure: 0, brightness: 0, contrast: 0, saturation: 0, temperature: 0, fade: 0 },
  clean: { exposure: 0.06, brightness: 0.02, contrast: 0.1, saturation: 0.1, temperature: 0, fade: 0 },
  cinematic: { exposure: -0.04, brightness: 0, contrast: 0.22, saturation: -0.2, temperature: -0.12, fade: 0.04 },
  fashion: { exposure: 0.1, brightness: 0, contrast: 0.14, saturation: 0.28, temperature: 0.05, fade: 0 },
  vintage: { exposure: 0, brightness: 0, contrast: -0.12, saturation: -0.35, temperature: 0.35, fade: 0.12 },
  bw: { exposure: 0, brightness: 0, contrast: 0.15, saturation: -1, temperature: 0, fade: 0 },
};
function legacyApply(rgba: Uint8ClampedArray, c: ClipColor) {
  const cl = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const base = LEGACY[c.preset]!;
  const k = cl(c.intensity, 0, 1);
  const p = { ...base };
  for (const key of ["exposure", "brightness", "contrast", "saturation", "temperature"] as const) p[key] = cl(base[key] * k + c.adjust[key], -1, 1);
  p.fade = cl(base.fade * k, 0, 0.3);
  if (p.fade === 0 && [p.exposure, p.brightness, p.contrast, p.saturation, p.temperature].every((v) => Math.abs(v) < 1e-6)) return;
  const t = p.temperature * 0.15;
  const [R, G, B] = [1 + t, 1 + t * 0.1, 1 - t].map((w) => {
    const lut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      let x = (i / 255) * 2 ** (p.exposure * 1.5);
      x *= w;
      x += p.brightness * 0.25;
      const f = p.contrast >= 0 ? 1 + p.contrast * 1.5 : 1 + p.contrast * 0.75;
      x = (x - 0.5) * f + 0.5;
      x = p.fade + x * (1 - p.fade);
      lut[i] = Math.round(cl(x, 0, 1) * 255);
    }
    return lut;
  }) as [Uint8Array, Uint8Array, Uint8Array];
  const s = Math.round((1 + p.saturation) * 256);
  for (let i = 0; i < rgba.length; i += 4) {
    const r = R[rgba[i]!]!, g = G[rgba[i + 1]!]!, b = B[rgba[i + 2]!]!;
    if (s === 256) {
      rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b;
      continue;
    }
    const yv = (54 * r + 183 * g + 19 * b) >> 8;
    rgba[i] = yv + (((r - yv) * s) >> 8);
    rgba[i + 1] = yv + (((g - yv) * s) >> 8);
    rgba[i + 2] = yv + (((b - yv) * s) >> 8);
  }
}

describe("Creative Library: filtros", () => {
  it("30 filtros, 5 categorias com 6 cada, nomes únicos", () => {
    expect(FILTER_IDS).toHaveLength(30);
    for (const cat of FILTER_CATEGORIES) expect(FILTER_IDS.filter((id) => COLOR_PRESETS[id].category === cat.id)).toHaveLength(6);
    expect(new Set(FILTER_IDS.map((id) => COLOR_PRESETS[id].label)).size).toBe(30);
  });

  it("cada filtro produz uma imagem diferente do original e de todos os outros", () => {
    const src = sample(24, 24);
    const seen = new Map<string, string>();
    for (const id of FILTER_IDS) {
      const d = src.slice();
      applyColorLut(d, 24, buildColorLut(C({ preset: id }))!);
      const k = key(d);
      expect(k).not.toBe(key(src));
      expect(seen.get(k), `${id} igual a ${seen.get(k)}`).toBeUndefined();
      seen.set(k, id);
    }
  });

  it("intensidade 0 devolve o original; intensidade escala a tonalização dividida", () => {
    for (const id of FILTER_IDS) {
      expect(buildColorLut(C({ preset: id, intensity: 0 }))).toBeNull();
    }
    expect(effectiveColor(C({ preset: "teal_orange", intensity: 0.5 })).tone!.amount).toBeCloseTo(COLOR_PRESETS.teal_orange.params.tone!.amount / 2);
  });

  it("filtros P&B saem cinza (R=G=B) quando não têm tonalização; Sépia e P&B quente puxam para o quente", () => {
    for (const id of ["bw", "silver", "mono_soft"] as const) {
      const [r, g, b] = one(C({ preset: id }), 200, 60, 30);
      expect(r).toBe(g);
      expect(g).toBe(b);
    }
    for (const id of ["sepia", "mono_warm"] as const) {
      const [r, , b] = one(C({ preset: id }), 120, 120, 120);
      expect(r).toBeGreaterThan(b);
    }
    const [r, , b] = one(C({ preset: "mono_cool" }), 120, 120, 120);
    expect(b).toBeGreaterThan(r);
  });
});

describe("Creative Library: 15 ajustes", () => {
  it("são 15, com faixas declaradas", () => {
    expect(COLOR_ADJUST_KEYS).toHaveLength(15);
    for (const k of COLOR_ADJUST_KEYS) expect(ADJUST_RANGE[k]).toBeDefined();
  });

  it("cada ajuste, sozinho, altera a imagem", () => {
    const src = sample(16, 16);
    for (const k of COLOR_ADJUST_KEYS) {
      const d = src.slice();
      const lut = buildColorLut(C({ adjust: { [k]: ADJUST_RANGE[k][1] * 0.6 } }));
      expect(lut, k).not.toBeNull();
      applyColorLut(d, 16, lut!, 0, 16, { frame: 3 });
      expect(differs(d, src), k).toBe(true);
    }
  });

  it("matiz, vibração, sombras, realces, pretos, brancos e esmaecimento vão na direção esperada", () => {
    const [rm, gm] = one(C({ adjust: { tint: 0.8 } }), 120, 120, 120);
    expect(rm).toBeGreaterThan(gm); // magenta
    const [rg, gg] = one(C({ adjust: { tint: -0.8 } }), 120, 120, 120);
    expect(gg).toBeGreaterThan(rg); // verde
    // vibração realça o pouco saturado mais que o muito saturado
    const lowSat = one(C({ adjust: { vibrance: 0.8 } }), 140, 120, 110);
    const hiSat = one(C({ adjust: { vibrance: 0.8 } }), 250, 20, 10);
    expect(lowSat[0]! - lowSat[2]!).toBeGreaterThan(30 + 5);
    expect(hiSat[0]! - hiSat[2]!).toBeLessThanOrEqual(255);
    expect(one(C({ adjust: { shadows: 0.8 } }), 60, 60, 60)[0]).toBeGreaterThan(60);
    expect(one(C({ adjust: { shadows: 0.8 } }), 0, 0, 0)[0]).toBe(0); // preto puro intocado
    expect(one(C({ adjust: { highlights: -0.8 } }), 190, 190, 190)[0]).toBeLessThan(190);
    expect(one(C({ adjust: { highlights: -0.8 } }), 255, 255, 255)[0]).toBe(255); // branco puro intocado
    expect(one(C({ adjust: { blacks: 0.8 } }), 0, 0, 0)[0]).toBeGreaterThan(0);
    expect(one(C({ adjust: { whites: -0.8 } }), 255, 255, 255)[0]).toBeLessThan(255);
    expect(one(C({ adjust: { fade: 1 } }), 0, 0, 0)[0]).toBe(Math.round(0.3 * 255));
  });

  it("vinheta escurece os cantos e preserva o centro", () => {
    const w = 41;
    const d = new Uint8ClampedArray(w * w * 4).fill(200);
    applyColorLut(d, w, buildColorLut(C({ adjust: { vignette: 1 } }))!);
    const at = (x: number, y: number) => d[(y * w + x) * 4]!;
    expect(at(20, 20)).toBe(200);
    expect(at(0, 0)).toBeLessThan(80);
  });

  it("nitidez aumenta o contraste de uma borda", () => {
    const w = 8;
    const d = new Uint8ClampedArray(w * w * 4);
    for (let i = 0; i < w * w; i++) {
      const v = i % w < 4 ? 80 : 160;
      d.set([v, v, v, 255], i * 4);
    }
    applyColorLut(d, w, buildColorLut(C({ adjust: { sharpness: 1 } }))!);
    const row = 4 * w * 4;
    expect(d[row + 3 * 4]!).toBeLessThan(80);
    expect(d[row + 4 * 4]!).toBeGreaterThan(160);
  });

  it("grão é determinístico por quadro e muda entre quadros", () => {
    const lut = buildColorLut(C({ adjust: { grain: 1 } }))!;
    expect(colorUsesFrame(lut)).toBe(true);
    const run = (frame: number) => {
      const d = new Uint8ClampedArray(16 * 16 * 4).fill(128);
      applyColorLut(d, 16, lut, 0, 16, { frame });
      return key(d);
    };
    expect(run(5)).toBe(run(5));
    expect(run(5)).not.toBe(run(6));
  });

  it("limita às linhas e colunas pedidas (Tela Dividida, comparação antes/depois)", () => {
    const w = 6;
    const src = new Uint8ClampedArray(w * 6 * 4).fill(120);
    const d = src.slice();
    applyColorLut(d, w, buildColorLut(C({ preset: "neon" }))!, 3, 6, { y0: 2, y1: 4 });
    for (let y = 0; y < 6; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const changed = d[i] !== 120 || d[i + 1] !== 120 || d[i + 2] !== 120;
        expect(changed, `${x},${y}`).toBe(x >= 3 && y >= 2 && y < 4);
      }
  });
});

describe("Creative Library: compatibilidade com projetos salvos", () => {
  it("os 6 filtros e 5 ajustes da 1ª versão geram exatamente os mesmos bytes", () => {
    const src = sample(32, 32);
    const combos: ClipColor[] = [];
    for (const preset of Object.keys(LEGACY) as ClipColor["preset"][])
      for (const intensity of [0.35, 1])
        for (const adjust of [{}, { exposure: 0.3, contrast: -0.4 }, { saturation: 0.5, temperature: -0.7, brightness: 0.2 }])
          combos.push(C({ preset, intensity, adjust }));
    for (const c of combos) {
      const a = src.slice();
      const lut = buildColorLut(c);
      if (lut) applyColorLut(a, 32, lut);
      const b = src.slice();
      legacyApply(b, c);
      expect(differs(a, b), JSON.stringify(c)).toBe(false);
    }
  });

  it("projeto antigo normaliza para o mesmo JSON; ajustes novos só são gravados quando diferentes de zero", () => {
    const old = { preset: "cinematic", intensity: 0.7, adjust: { exposure: 0.1, brightness: 0, contrast: 0, saturation: 0, temperature: 0 } };
    expect(normalizeColor(old)).toEqual(old);
    const n = normalizeColor({ preset: "none", intensity: 1, adjust: { grain: 0.5, vignette: 7, tint: 0 } })!;
    expect(n.adjust).toEqual({ ...NEUTRAL_ADJUST, grain: 0.5, vignette: 1 });
    expect("tint" in n.adjust).toBe(false);
  });

  it("restaurar ajustes mantém o filtro; tudo neutro vira undefined", () => {
    expect(resetAdjust(C({ preset: "film", adjust: { grain: 0.4, exposure: 0.2 } }))).toEqual(C({ preset: "film" }));
    expect(resetAdjust(C({ adjust: { grain: 0.4 } }))).toBeUndefined();
  });
});

describe("Creative Library: fontes", () => {
  it("15 famílias em 4 categorias, cada uma com pelo menos um peso", () => {
    expect(STUDIO_FONT_IDS).toHaveLength(15);
    for (const id of STUDIO_FONT_IDS) {
      const f = STUDIO_FONTS[id];
      expect(FONT_CATEGORIES.some((c) => c.id === f.category)).toBe(true);
      expect(f.weights.length).toBeGreaterThan(0);
    }
    expect(new Set(STUDIO_FONT_IDS.map((id) => STUDIO_FONTS[id].family)).size).toBe(15);
  });
});
