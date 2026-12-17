import { describe, expect, it } from "vitest";
import { CLIPS_MAX_WINDOWS, chunkTranscript, dedupeCandidates, findClipCandidates, type ClipCandidate } from "./clips";

const long = (n: number) => Array.from({ length: n }, (_, k) => ({ s: k * 5, e: k * 5 + 4.5, t: `Frase número ${k} com algum conteúdo falado aqui.` }));

describe("Auto Clips — janelas", () => {
  it("cobre a transcrição inteira com tempos absolutos e sobreposição", () => {
    const segs = long(1200); // 100 min, ~60 mil caracteres
    const w = chunkTranscript(segs, { maxChars: 10_000, overlapS: 30 });
    expect(w.length).toBeGreaterThan(5);
    expect(w[0]!.startS).toBe(0);
    expect(w[w.length - 1]!.endS).toBe(segs[segs.length - 1]!.e);
    for (const x of w) expect(x.segments.reduce((a, g) => a + g.t.length + 16, 0)).toBeLessThanOrEqual(10_000);
    for (let k = 1; k < w.length; k++) {
      expect(w[k]!.startS).toBeLessThan(w[k - 1]!.endS); // sobreposição
      expect(w[k - 1]!.endS - w[k]!.startS).toBeGreaterThanOrEqual(25);
      expect(w[k]!.startS).toBeGreaterThan(w[k - 1]!.startS); // sempre avança
    }
    // segmentos são os originais (tempos absolutos)
    expect(w[3]!.segments[0]).toEqual(segs.find((g) => g.s === w[3]!.startS));
  });
  it("respeita o máximo de janelas, ignora segmentos inválidos e um segmento gigante sozinho não trava", () => {
    expect(chunkTranscript(long(20_000)).length).toBe(CLIPS_MAX_WINDOWS);
    expect(chunkTranscript([{ s: 5, e: 1, t: "x" }, { s: 0, e: 1, t: "  " }])).toEqual([]);
    const w = chunkTranscript([{ s: 0, e: 10, t: "a".repeat(20_000) }, { s: 10, e: 20, t: "b" }], { maxChars: 1000 });
    expect(w.map((x) => x.segments.length)).toEqual([1, 1]);
  });
  it("dedupe: remove repetidos/sobrepostos de janelas vizinhas e mantém o de maior nota", () => {
    const segs = long(60);
    const a = findClipCandidates(segs, { mediaDurationS: 300, target: 30, max: 8 });
    const b = a.map((c) => ({ ...c, score: c.score - 1 }));
    const shifted: ClipCandidate = { ...a[0]!, id: "ai_x", startS: a[0]!.startS + 2, endS: a[0]!.endS + 2, score: 99 };
    const out = dedupeCandidates([a, b, [shifted]], 20);
    expect(out[0]!.id).toBe("ai_x");
    expect(new Set(out.map((c) => c.id)).size).toBe(out.length);
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
      const ov = Math.min(out[i]!.endS, out[j]!.endS) - Math.max(out[i]!.startS, out[j]!.startS);
      expect(ov).toBeLessThanOrEqual(Math.min(out[i]!.durationS, out[j]!.durationS) * 0.5);
    }
  });
});
