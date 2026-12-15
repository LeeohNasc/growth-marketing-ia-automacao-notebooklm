import { describe, expect, it } from "vitest";
import {
  COLOR_PRESET_IDS,
  NEUTRAL_ADJUST,
  applyColorLut,
  buildColorLut,
  colorKey,
  effectiveColor,
  isNeutralColor,
  normalizeColor,
  type ClipColor,
} from "./color";
import { EMPTY_STUDIO, addClip, applyColorToAll, makeClip, normalizeStudio, setClipColor, splitAt } from "./timeline";

const px = (r: number, g: number, b: number) => new Uint8ClampedArray([r, g, b, 255]);
const run = (c: ClipColor, r: number, g: number, b: number): [number, number, number, number] => {
  const d = px(r, g, b);
  const lut = buildColorLut(c);
  if (lut) applyColorLut(d, 1, lut);
  return [d[0]!, d[1]!, d[2]!, d[3]!];
};
const C = (p: { preset?: ClipColor["preset"]; intensity?: number; adjust?: Partial<ClipColor["adjust"]> }): ClipColor => ({
  preset: p.preset ?? "none",
  intensity: p.intensity ?? 1,
  adjust: { ...NEUTRAL_ADJUST, ...(p.adjust ?? {}) },
});

describe("cor do Studio", () => {
  it("neutro não gera tabela nem ocupa o projeto", () => {
    expect(buildColorLut(C({}))).toBeNull();
    expect(isNeutralColor(undefined)).toBe(true);
    expect(normalizeColor(C({}))).toBeUndefined();
    expect(normalizeColor(C({ preset: "vintage", intensity: 0 }))).toBeUndefined();
    expect(colorKey(C({}))).toBe("");
  });

  it("Black & White: saída cinza (R=G=B) e alfa intocado", () => {
    for (const [r, g, b] of [[200, 30, 60], [10, 240, 90], [128, 128, 255]] as const) {
      const [R, G, B, A] = run(C({ preset: "bw" }), r, g, b);
      expect(R).toBe(G);
      expect(G).toBe(B);
      expect(A).toBe(255);
    }
  });

  it("brilho, exposição, contraste, saturação e temperatura vão na direção esperada", () => {
    expect(run(C({ adjust: { brightness: 0.5 } }), 100, 100, 100)[0]).toBeGreaterThan(100);
    expect(run(C({ adjust: { brightness: -0.5 } }), 100, 100, 100)[0]).toBeLessThan(100);
    expect(run(C({ adjust: { exposure: 0.5 } }), 100, 100, 100)[0]).toBeGreaterThan(100);
    // contraste: claro fica mais claro, escuro mais escuro
    expect(run(C({ adjust: { contrast: 0.6 } }), 200, 200, 200)[0]).toBeGreaterThan(200);
    expect(run(C({ adjust: { contrast: 0.6 } }), 50, 50, 50)[0]).toBeLessThan(50);
    // saturação: a diferença entre canais aumenta / diminui
    const [r1, , b1] = run(C({ adjust: { saturation: 0.6 } }), 180, 120, 90);
    expect(r1 - b1).toBeGreaterThan(90);
    const [r2, , b2] = run(C({ adjust: { saturation: -0.6 } }), 180, 120, 90);
    expect(r2 - b2).toBeLessThan(90);
    // temperatura: quente puxa vermelho e reduz azul
    const [rw, , bw] = run(C({ adjust: { temperature: 0.8 } }), 120, 120, 120);
    expect(rw).toBeGreaterThan(120);
    expect(bw).toBeLessThan(120);
  });

  it("intensidade escala o preset (0 = original, 1 = preset completo, meio-termo entre os dois)", () => {
    const full = run(C({ preset: "vintage", intensity: 1 }), 30, 120, 200);
    const half = run(C({ preset: "vintage", intensity: 0.5 }), 30, 120, 200);
    expect(run(C({ preset: "vintage", intensity: 0 }), 30, 120, 200)).toEqual([30, 120, 200, 255]);
    for (let k = 0; k < 3; k++) {
      const lo = Math.min([30, 120, 200][k]!, full[k]!);
      const hi = Math.max([30, 120, 200][k]!, full[k]!);
      expect(half[k]!).toBeGreaterThanOrEqual(lo - 1);
      expect(half[k]!).toBeLessThanOrEqual(hi + 1);
    }
  });

  it("ajustes manuais somam ao preset e ficam limitados a −1…1", () => {
    const p = effectiveColor(C({ preset: "bw", adjust: { saturation: -1 } }));
    expect(p.saturation).toBe(-1);
    const q = effectiveColor(C({ preset: "fashion", adjust: { saturation: 0.9 } }));
    expect(q.saturation).toBe(1);
  });

  it("todos os presets são válidos e diferentes do original", () => {
    for (const id of COLOR_PRESET_IDS.filter((x) => x !== "none")) {
      expect(buildColorLut(C({ preset: id }))).not.toBeNull();
      expect(run(C({ preset: id }), 90, 140, 200)).not.toEqual([90, 140, 200, 255]);
    }
  });

  it("determinístico e restrito às colunas pedidas (comparação antes/depois)", () => {
    const w = 4;
    const img = new Uint8ClampedArray(w * 2 * 4).fill(120);
    const lut = buildColorLut(C({ preset: "fashion" }))!;
    const a = img.slice();
    applyColorLut(a, w, lut, 2, 4);
    for (let y = 0; y < 2; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (x < 2) expect([a[i], a[i + 1], a[i + 2]]).toEqual([120, 120, 120]);
        else expect([a[i], a[i + 1], a[i + 2]]).not.toEqual([120, 120, 120]);
      }
    const b = img.slice();
    applyColorLut(b, w, lut);
    const c = img.slice();
    applyColorLut(c, w, buildColorLut(C({ preset: "fashion" }))!);
    expect(Array.from(b)).toEqual(Array.from(c));
  });

  it("normaliza valores inválidos e preserva a cor no projeto, ao dividir e ao aplicar a todos", () => {
    expect(normalizeColor({ preset: "xx", intensity: 5, adjust: { brightness: 9, contrast: "a" } })).toEqual({
      preset: "none",
      intensity: 1,
      adjust: { ...NEUTRAL_ADJUST, brightness: 1 },
    });
    let cfg = addClip(addClip(EMPTY_STUDIO, makeClip("a", "m1", 10)), makeClip("b", "m2", 5));
    cfg = setClipColor(cfg, "a", C({ preset: "cinematic", intensity: 0.7 }));
    expect(cfg.clips[0]!.color?.preset).toBe("cinematic");
    expect(cfg.clips[1]!.color).toBeUndefined();
    const split = splitAt(cfg, 4, "a2");
    expect(split.clips.map((c) => c.color?.preset)).toEqual(["cinematic", "cinematic", undefined]);
    const all = applyColorToAll(cfg, "a");
    expect(all.clips.every((c) => c.color?.preset === "cinematic")).toBe(true);
    // ida e volta pelo banco
    expect(normalizeStudio(JSON.parse(JSON.stringify(all)))).toEqual(all);
    // remover
    expect(setClipColor(all, "a", null).clips[0]!.color).toBeUndefined();
    expect("color" in setClipColor(all, "a", null).clips[0]!).toBe(false);
  });
});
