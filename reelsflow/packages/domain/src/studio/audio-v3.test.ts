import { describe, expect, it } from "vitest";
import { detectSoundRegions, normalizeAudio, normalizeRegions, trackMuted } from "./audio";
import { audibleSfx } from "./sfx";
import { clipGainAt, duckGainAt, duckRegions, musicGainAt, normalizeStudio, type StudioConfig } from "./timeline";

const base = (audio?: object): StudioConfig =>
  normalizeStudio({
    version: 1,
    clips: [
      { id: "a", mediaId: "m1", sourceDurationS: 10, inS: 2, outS: 6, volume: 1 },
      { id: "b", mediaId: "m2", sourceDurationS: 10, inS: 0, outS: 4, volume: 1 },
    ],
    music: { mediaId: "mu", sourceDurationS: 60, inS: 0, startAtS: 0, volume: 0.5, fadeInS: 0, fadeOutS: 0 },
    audio,
  })!;

describe("V3 áudio — silenciar faixas", () => {
  it("silencia vídeo, música e efeitos sem perder os volumes", () => {
    const c = base({ muted: ["video", "music", "sfx"] });
    expect(trackMuted(c.audio, "video")).toBe(true);
    expect(clipGainAt(c, c.clips[0]!, 1)).toBe(0);
    expect(musicGainAt(c, 1)).toBe(0);
    expect(c.clips[0]!.volume).toBe(1);
    expect(c.music!.volume).toBe(0.5);
    expect(audibleSfx([{ id: "x", sfxId: "whoosh", atS: 1, volume: 1 }] as never, 8, true)).toEqual([]);
    const r = base();
    expect(clipGainAt(r, r.clips[0]!, 1)).toBe(1);
    expect(musicGainAt(r, 1)).toBe(0.5);
  });
  it("ignora faixas desconhecidas e volta ao padrão sem campos", () => {
    expect(normalizeAudio({ muted: ["voz", "music"] }, [])?.muted).toEqual(["music"]);
    expect(normalizeAudio({ muted: [] , duck: 0.42 }, [])).toBeUndefined();
  });
});

describe("V3 áudio — redução da música durante a fala", () => {
  it("mapeia os trechos da origem para a linha do tempo, seguindo o corte", () => {
    // m1 tem som em 3–4 s da origem → clipe a começa em 2 s → linha do tempo 1–2 s. m2: 1–2 s → 5–6 s
    const c = base({ duck: 0.7, speech: { m1: [[3, 4], [8, 9]], m2: [[1, 2]] } });
    expect(duckRegions(c)).toEqual([[1, 2], [5, 6]]);
    expect(duckGainAt(c, 1.5)).toBeCloseTo(0.3, 6);
    expect(duckGainAt(c, 0.5)).toBe(1);
    expect(duckGainAt(c, 1 - 0.075)).toBeCloseTo(1 - 0.7 * 0.5, 6); // metade do ataque
    expect(duckGainAt(c, 2 + 0.2)).toBeCloseTo(1 - 0.7 * 0.5, 6); // metade da liberação
    expect(musicGainAt(c, 1.5)).toBeCloseTo(0.5 * 0.3, 6);
  });
  it("não reduz quando desligada, sem trechos ou com o vídeo silenciado", () => {
    expect(duckGainAt(base({ speech: { m1: [[3, 4]] } }), 1.5)).toBe(1);
    expect(duckGainAt(base({ duck: 0.5 }), 1.5)).toBe(1);
    expect(duckGainAt(base({ duck: 0.5, speech: { m1: [[3, 4]] }, muted: ["video"] }), 1.5)).toBe(1);
  });
  it("clipe mudo não provoca redução", () => {
    const c = base({ duck: 0.5, speech: { m1: [[3, 4]] } });
    const muted = { ...c, clips: [{ ...c.clips[0]!, muted: true }, c.clips[1]!] };
    expect(duckGainAt(muted, 1.5)).toBe(1);
  });
});

describe("V3 áudio — detecção local de som", () => {
  it("encontra o trecho com fala e ignora ruído de fundo", () => {
    const hop = 0.02;
    const rms = Array.from({ length: 250 }, (_, i) => (i >= 50 && i < 150 ? 0.2 : 0.002 * (1 + (i % 3))));
    const r = detectSoundRegions(rms, hop);
    expect(r).toHaveLength(1);
    expect(r[0]![0]).toBeCloseTo(1, 2);
    expect(r[0]![1]).toBeCloseTo(3, 2);
  });
  it("une pausas curtas e descarta estalos", () => {
    const hop = 0.02;
    const rms = new Array(300).fill(0.001);
    for (let i = 20; i < 60; i++) rms[i] = 0.1;
    for (let i = 70; i < 110; i++) rms[i] = 0.1; // pausa de 0,2 s → unida
    rms[200] = 0.3; // estalo de 20 ms → descartado
    expect(detectSoundRegions(rms, hop)).toEqual([[0.4, 2.2]]);
  });
  it("fala contínua, sem pausas, conta como som do começo ao fim", () => {
    const rms = new Array(150).fill(0.09); // ≈ -21 dBFS o tempo todo
    expect(detectSoundRegions(rms, 0.02)).toEqual([[0, 3]]);
  });
  it("silêncio total não gera trechos; listas são limpas", () => {
    expect(detectSoundRegions(new Array(100).fill(0), 0.02)).toEqual([]);
    expect(normalizeRegions([[2, 1], [1.5, 3], ["x", 1], [5, 5]])).toEqual([[1, 3]]);
  });
});
