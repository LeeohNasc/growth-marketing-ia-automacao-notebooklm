import { describe, expect, it } from "vitest";
import { COLOR_ADJUST_KEYS, ADJUST_RANGE, type ClipColor } from "./color";
import { MAX_CLIPS, makeClip, normalizeStudio } from "./timeline";
import { normalizeSplit } from "../split/layout";

// Pior caso da Creative Library: todos os 15 ajustes com valores longos em todos os clipes.
const full = (): ClipColor => ({
  preset: "teal_orange",
  intensity: 0.73,
  adjust: Object.fromEntries(COLOR_ADJUST_KEYS.map((k) => [k, ADJUST_RANGE[k][1] * 0.37])) as ClipColor["adjust"],
});

describe("Creative Library: limites de tamanho do banco", () => {
  it("Studio: 60 clipes com filtro + 15 ajustes ocupam bem menos que os 60000 bytes do banco", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    const clips = Array.from({ length: MAX_CLIPS }, (_, i) => ({ ...makeClip(`clip-${i}`, id, 600), color: full() }));
    const cfg = normalizeStudio({ version: 1, clips, music: null });
    expect(cfg.clips).toHaveLength(MAX_CLIPS);
    expect(Object.keys(cfg.clips[0]!.color!.adjust)).toHaveLength(15);
    const plain = JSON.stringify(normalizeStudio({ version: 1, clips: clips.map(({ color: _c, ...c }) => c), music: null })).length;
    const withColor = JSON.stringify(cfg).length;
    // a cor custa ~ 300 bytes por clipe; o restante do limite continua para textos, legendas e efeitos
    expect(withColor - plain).toBeLessThan(MAX_CLIPS * 360);
    expect(withColor).toBeLessThan(60000 * 0.6);
  });

  it("Tela Dividida: cor completa nas duas metades cabe nos 20000 bytes", () => {
    const cfg = normalizeSplit({ ratio: "50/50", main: "top", top: { color: full() }, bottom: { color: full() } });
    expect(cfg.top.color).toBeTruthy();
    expect(JSON.stringify(cfg).length).toBeLessThan(2500);
  });
});
