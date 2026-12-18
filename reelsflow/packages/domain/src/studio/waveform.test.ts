import { describe, expect, it } from "vitest";
import { accumulatePeaks, createPeakEnvelope, MAX_WAVEFORM_SECONDS, waveformBars } from "./waveform";

describe("forma de onda de áudio", () => {
  it("mede picos reais, incluindo amostras negativas e múltiplos canais", () => {
    const e = createPeakEnvelope(1);
    accumulatePeaks(e, new Float32Array([0, -0.5, 0.25, 0.125]), 0, 40);
    accumulatePeaks(e, new Float32Array([0.125, 0.25, -0.75, 0]), 0, 40);
    expect([...e.peaks.slice(0, 3)]).toEqual([0.5, 0.75, 0]);
  });
  it("ignora tempo negativo, extrapolação e valores inválidos", () => {
    const e = createPeakEnvelope(0.1);
    accumulatePeaks(e, new Float32Array([1, 0.25, NaN, 2, 1]), -0.025, 40);
    expect([...e.peaks]).toEqual([0.25, 1]);
  });
  it("recorta pelo tempo da mídia, mantendo os picos mesmo com zoom reduzido", () => {
    const e = createPeakEnvelope(2);
    accumulatePeaks(e, new Float32Array([0.25]), 0.2, 100);
    accumulatePeaks(e, new Float32Array([-0.75]), 1.2, 100);
    expect([...waveformBars(e, 0, 2, 2)]).toEqual([0.25, 0.75]);
    expect([...waveformBars(e, 1, 2, 1)]).toEqual([0.75]);
    expect([...waveformBars(e, 0, 1, 1)]).toEqual([0.25]);
  });
  it("silêncio permanece silêncio e a memória é limitada", () => {
    const e = createPeakEnvelope(MAX_WAVEFORM_SECONDS);
    expect(e.peaks.byteLength).toBe(72_000);
    expect([...waveformBars(e, 0, 1, 3)]).toEqual([0, 0, 0]);
    expect(waveformBars(e, 0, 1, 10_000).length).toBe(240);
    expect(() => createPeakEnvelope(MAX_WAVEFORM_SECONDS + 1)).toThrow(RangeError);
    expect(() => createPeakEnvelope(NaN)).toThrow(RangeError);
  });
});
