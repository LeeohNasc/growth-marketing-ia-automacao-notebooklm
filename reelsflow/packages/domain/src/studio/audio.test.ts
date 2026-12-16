import { describe, expect, it } from "vitest";
import { LoudnessMeter, MAX_NORMALIZE_GAIN, NORMALIZE_PEAK_CEIL, fadeEnvelope, masterGain, normalizeGain, type StudioAudio } from "./audio";
import { addClip, clipGainAt, makeClip, normalizeStudio, setStudioAudio, splitAt, updateClip, applyFadesToAll, EMPTY_STUDIO } from "./timeline";

const RATE = 48000;
const sine = (amp: number, freq: number, secs: number, rate = RATE) => {
  const out = new Float32Array(Math.round(secs * rate));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate);
  return out;
};
const measure = (l: Float32Array, r: Float32Array = l, rate = RATE) => {
  const m = new LoudnessMeter(rate);
  for (let i = 0; i < l.length; i += 4800) m.push(l.subarray(i, i + 4800), r.subarray(i, i + 4800));
  return m.result();
};

describe("loudness BS.1770", () => {
  it("seno de 1 kHz a 0 dBFS nos dois canais ≈ 0 LUFS; -20 dBFS ≈ -20 LUFS (48 kHz e 44,1 kHz)", () => {
    expect(measure(sine(1, 997, 5)).lufs!).toBeCloseTo(0, 0);
    expect(measure(sine(0.1, 997, 5)).lufs!).toBeCloseTo(-20, 0);
    const s441 = sine(0.1, 997, 5, 44100);
    expect(measure(s441, s441, 44100).lufs!).toBeCloseTo(-20, 0);
  });
  it("um canal só fica 3 dB abaixo; pico de amostra medido", () => {
    const r = measure(sine(0.5, 997, 4), new Float32Array(4 * RATE));
    expect(r.lufs!).toBeCloseTo(-6.02 - 3.01, 0);
    expect(r.peak).toBeCloseTo(0.5, 2);
  });
  it("silêncio e trechos curtos → null; o gate ignora o silêncio no meio do áudio", () => {
    expect(measure(new Float32Array(3 * RATE)).lufs).toBeNull();
    expect(measure(sine(0.5, 997, 0.3)).lufs).toBeNull();
    const half = new Float32Array(8 * RATE);
    half.set(sine(0.1, 997, 4));
    expect(measure(half).lufs!).toBeCloseTo(-20, 0);
  });
  it("graves muito baixos pesam menos (filtro K)", () => {
    expect(measure(sine(0.1, 30, 5)).lufs!).toBeLessThan(-21);
  });
});

describe("fades, normalização e volume geral", () => {
  it("fade linear de entrada e saída; fades maiores que o clipe são reduzidos", () => {
    expect(fadeEnvelope(0, 10, 2, 3)).toBe(0);
    expect(fadeEnvelope(1, 10, 2, 3)).toBeCloseTo(0.5);
    expect(fadeEnvelope(5, 10, 2, 3)).toBe(1);
    expect(fadeEnvelope(8.5, 10, 2, 3)).toBeCloseTo(0.5);
    expect(fadeEnvelope(10, 10, 2, 3)).toBe(0);
    expect(fadeEnvelope(1, 2, 2, 2)).toBeCloseTo(1); // 1 s + 1 s
    expect(fadeEnvelope(0.5, 2, 2, 2)).toBeCloseTo(0.5);
  });
  it("normalização: alvo, teto de +12 dB e pico em -1 dBFS; desligada = 1", () => {
    const a = (lufs: number | null, peak: number, normalize = true): StudioAudio => ({ master: 1, normalize, targetLufs: -14, loudness: { m: { lufs, peak } } });
    expect(normalizeGain(a(-20, 0.1), "m")).toBeCloseTo(10 ** (6 / 20), 5);
    expect(normalizeGain(a(-8, 0.2), "m")).toBeCloseTo(10 ** (-6 / 20), 5);
    expect(normalizeGain(a(-40, 0.01), "m")).toBeCloseTo(MAX_NORMALIZE_GAIN, 5);
    expect(normalizeGain(a(-20, 0.8), "m")).toBeCloseTo(NORMALIZE_PEAK_CEIL / 0.8, 5);
    expect(normalizeGain(a(null, 0), "m")).toBe(1);
    expect(normalizeGain(a(-20, 0.1, false), "m")).toBe(1);
    expect(normalizeGain(a(-20, 0.1), "outra")).toBe(1);
    expect(masterGain(undefined)).toBe(1);
    expect(masterGain({ ...a(null, 0), master: 5 })).toBe(2);
  });
  it("clipGainAt = volume × fade × normalização; mudo = 0", () => {
    let cfg = addClip(EMPTY_STUDIO, makeClip("a", "m", 10));
    cfg = updateClip(cfg, "a", { volume: 1.5, fadeInS: 2 });
    cfg = setStudioAudio(cfg, { normalize: true, loudness: { m: { lufs: -20, peak: 0.1 } } });
    expect(clipGainAt(cfg, cfg.clips[0]!, 1)).toBeCloseTo(1.5 * 0.5 * 10 ** (6 / 20), 5);
    cfg = updateClip(cfg, "a", { muted: true });
    expect(clipGainAt(cfg, cfg.clips[0]!, 5)).toBe(0);
  });
});

describe("modelo: persistência e edição", () => {
  it("fades zerados não aparecem no JSON; projeto antigo continua igual", () => {
    let cfg = addClip(EMPTY_STUDIO, makeClip("a", "m", 10));
    cfg = updateClip(cfg, "a", { fadeInS: 1.5, fadeOutS: 0 });
    expect(cfg.clips[0]).toMatchObject({ fadeInS: 1.5 });
    expect("fadeOutS" in cfg.clips[0]!).toBe(false);
    cfg = updateClip(cfg, "a", { fadeInS: 0 });
    expect("fadeInS" in cfg.clips[0]!).toBe(false);
    expect(updateClip(cfg, "a", { fadeInS: 99 }).clips[0]!.fadeInS).toBe(10);
    const old = { version: 1, clips: [{ id: "a", mediaId: "m", sourceDurationS: 10, inS: 0, outS: 10, volume: 1, muted: false, zoom: 1, offsetX: 0, offsetY: 0 }], music: null };
    expect(normalizeStudio(old)).toEqual(old);
  });
  it("dividir: fade de entrada fica na 1ª parte e o de saída na 2ª; aplicar a todos", () => {
    let cfg = addClip(EMPTY_STUDIO, makeClip("a", "m", 10));
    cfg = addClip(cfg, makeClip("b", "n", 6));
    cfg = updateClip(cfg, "a", { fadeInS: 1, fadeOutS: 2 });
    const s = splitAt(cfg, 5, "a2");
    expect(s.clips[0]).toMatchObject({ fadeInS: 1 });
    expect("fadeOutS" in s.clips[0]!).toBe(false);
    expect(s.clips[1]).toMatchObject({ fadeOutS: 2 });
    expect("fadeInS" in s.clips[1]!).toBe(false);
    const all = applyFadesToAll(cfg, "a");
    expect(all.clips.map((c) => [c.fadeInS, c.fadeOutS])).toEqual([[1, 2], [1, 2]]);
  });
  it("áudio do projeto: ida e volta pelo banco; medições de mídias fora do projeto saem; padrão = sem chave", () => {
    let cfg = addClip(EMPTY_STUDIO, makeClip("a", "m", 10));
    cfg = setStudioAudio(cfg, { master: 1.25, normalize: true, targetLufs: -16, loudness: { m: { lufs: -18.1234, peak: 0.5 }, x: { lufs: -10, peak: 1 } } });
    expect(cfg.audio).toEqual({ master: 1.25, normalize: true, targetLufs: -16, loudness: { m: { lufs: -18.123, peak: 0.5 } } });
    expect(normalizeStudio(JSON.parse(JSON.stringify(cfg)))).toEqual(cfg);
    expect(normalizeStudio({ ...cfg, audio: { ...cfg.audio, targetLufs: -3 } }).audio!.targetLufs).toBe(-14);
    const off = setStudioAudio(cfg, { master: 1, normalize: false, targetLufs: -14 });
    expect(off.audio?.loudness).toEqual({ m: { lufs: -18.123, peak: 0.5 } }); // medição continua guardada
    expect("audio" in setStudioAudio(addClip(EMPTY_STUDIO, makeClip("a", "m", 10)), { master: 1 })).toBe(false);
  });
});

import { LIMITER_CEILING, PeakLimiter } from "./audio";
describe("PeakLimiter", () => {
  const RATE = 48000;
  const sine = (amp: number, n: number, f = 440) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / RATE));
  it("abaixo do teto: bit a bit igual (volume e qualidade preservados)", () => {
    const l = sine(0.5, RATE), r = sine(0.5, RATE);
    const l0 = l.slice(), r0 = r.slice();
    new PeakLimiter(RATE).process(l, r);
    expect(Array.from(l)).toEqual(Array.from(l0));
    expect(Array.from(r)).toEqual(Array.from(r0));
  });
  it("soma acima de 0 dBFS: nunca passa do teto, sem atraso (o pico continua no mesmo sample)", () => {
    const l = sine(1.8, RATE), r = sine(1.8, RATE);
    const lim = new PeakLimiter(RATE);
    lim.process(l.subarray(0, 1000), r.subarray(0, 1000));
    lim.process(l.subarray(1000), r.subarray(1000)); // estado entre blocos
    expect(Math.max(...Array.from(l, Math.abs))).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
    // sincronia: cruzamentos por zero continuam nos mesmos samples
    const zc = (a: Float32Array) => Array.from(a).findIndex((v, i) => i > 50 && a[i - 1]! > 0 && v <= 0);
    expect(zc(l)).toBe(zc(sine(1.8, RATE)));
    expect(lim.reductionMaxDb).toBeGreaterThan(5);
  });
  it("estéreo ligado: o canal alto não muda a imagem (mesmo ganho nos dois)", () => {
    const l = sine(1.6, 4800), r = sine(0.4, 4800);
    const r0 = r.slice();
    new PeakLimiter(RATE).process(l, r);
    for (let i = 100; i < 4800; i += 97) if (Math.abs(r0[i]!) > 0.05) expect(l[i]! / r[i]!).toBeCloseTo(4, 3);
  });
  it("libera depois do pico: volta ao ganho ~1 em < 1 s", () => {
    const n = RATE;
    const l = new Float32Array(n), r = new Float32Array(n);
    l[10] = r[10] = 1.5; // pico isolado
    for (let i = 11; i < n; i++) l[i] = r[i] = 0.3;
    new PeakLimiter(RATE).process(l, r);
    expect(l[n - 1]).toBeCloseTo(0.3, 3);
  });
});
