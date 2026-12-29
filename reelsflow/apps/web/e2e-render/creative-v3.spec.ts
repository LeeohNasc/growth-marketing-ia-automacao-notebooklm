import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { duckGainAt, normalizeStudio } from "@reelsflow/domain";

/**
 * Creative Studio V3 — prova no ARQUIVO FINAL (renderização real no Chromium + ffmpeg):
 *  - redução da música durante a fala: detecção local dos trechos com som + mistura; o nível da música no MP4
 *    segue a mesma função usada pela prévia (duckGainAt);
 *  - silenciar faixas (vídeos, música, efeitos) sem perder os volumes individuais.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "samples", "creative-v3");
mkdirSync(OUT, { recursive: true });
const ID = { S: "00000000-0000-4000-8000-0000000000d1", M: "00000000-0000-4000-8000-0000000000d2" };
const URLS = { [ID.S]: "/fixtures/speech-bursts.mp4", [ID.M]: "/fixtures/split-top.mp4" };
type R = { data?: string; width?: number; height?: number; ms?: number; error?: string; message?: string; regions?: [number, number][] };
type RFWin = { rf: Record<string, (...a: unknown[]) => Promise<R>> };

async function open(page: Page) {
  await page.goto("/");
  await page.waitForFunction(() => Boolean((window as unknown as Partial<RFWin>).rf));
}
async function render(page: Page, cfg: unknown, name: string) {
  const r = await page.evaluate(([c, u, o]) => (window as unknown as RFWin).rf.studio!(c, u, o), [cfg, URLS, { resolution: 720 }] as const);
  expect(r.error, r.message).toBeUndefined();
  const f = path.join(OUT, name);
  writeFileSync(f, Buffer.from(r.data!, "base64"));
  return f;
}
const pcmOf = (f: string) => new Float32Array(new Uint8Array(execFileSync("ffmpeg", ["-v", "error", "-i", f, "-map", "0:a:0", "-af", "pan=mono|c0=c0", "-ar", "48000", "-f", "f32le", "-"], { maxBuffer: 64 << 20 })).buffer);
/** amplitude de uma frequência numa janela (Goertzel), em amplitude de pico */
function tone(pcm: Float32Array, freq: number, from: number, to: number) {
  const a = Math.round(from * 48000), b = Math.round(to * 48000), n = b - a;
  const k = 2 * Math.cos((2 * Math.PI * freq) / 48000);
  let s1 = 0, s2 = 0;
  for (let i = a; i < b; i++) { const s0 = pcm[i]! + k * s1 - s2; s2 = s1; s1 = s0; }
  return (2 * Math.sqrt(s1 * s1 + s2 * s2 - k * s1 * s2)) / n;
}

const base = (audio: object) => ({
  version: 1,
  clips: [{ id: "c", mediaId: ID.S, sourceDurationS: 4, inS: 0, outS: 4, volume: 1 }],
  music: { mediaId: ID.M, sourceDurationS: 6, inS: 0, outS: 6, startAtS: 0, volume: 0.5, fadeInS: 0, fadeOutS: 0 },
  audio,
});

test("redução da música durante a fala: trechos detectados no navegador; nível no MP4 = função da prévia", async ({ page }) => {
  test.setTimeout(240_000);
  await open(page);
  const det = await page.evaluate((u) => (window as unknown as RFWin).rf.soundRegions!(u), URLS[ID.S]);
  const regions = det.regions!;
  const rows = [`trechos detectados: ${JSON.stringify(regions)} (esperado ≈ [[1,2],[3,3.5]]) em ${det.ms} ms`];
  expect(regions).toHaveLength(2);
  expect(Math.abs(regions[0]![0] - 1)).toBeLessThan(0.06);
  expect(Math.abs(regions[0]![1] - 2)).toBeLessThan(0.06);
  expect(Math.abs(regions[1]![0] - 3)).toBeLessThan(0.06);
  expect(Math.abs(regions[1]![1] - 3.5)).toBeLessThan(0.06);

  const off = pcmOf(await render(page, base({ master: 1 }), "duck-off.mp4"));
  const cfgOn = base({ master: 1, duck: 0.7, speech: { [ID.S]: regions } });
  const on = pcmOf(await render(page, cfgOn, "duck-on.mp4"));
  const norm = normalizeStudio(cfgOn)!;
  // janelas: fora da fala, dentro da fala (longe das rampas) e na rampa de liberação
  for (const [from, to, what] of [[0.3, 0.7, "antes da fala"], [1.3, 1.7, "durante a fala"], [2.6, 2.9, "entre as falas"], [3.15, 3.35, "2ª fala"]] as const) {
    const ratio = tone(on, 440, from, to) / tone(off, 440, from, to);
    const expected = duckGainAt(norm, (from + to) / 2);
    rows.push(`${what.padEnd(15)} ${from}–${to} s: música no MP4 ${(20 * Math.log10(ratio)).toFixed(2)} dB (prévia: ${(20 * Math.log10(expected)).toFixed(2)} dB); fala 1 kHz ${tone(on, 1000, from, to).toFixed(3)} × ${tone(off, 1000, from, to).toFixed(3)}`);
    expect(Math.abs(ratio - expected), what).toBeLessThan(0.03);
    // a fala não é alterada
    expect(Math.abs(tone(on, 1000, from, to) - tone(off, 1000, from, to))).toBeLessThan(0.005);
  }
  // sem estouro: pico ≤ 1 (limitador de -1 dBFS)
  let peak = 0;
  for (const v of on) peak = Math.max(peak, Math.abs(v));
  rows.push(`pico com redução: ${peak.toFixed(3)}`);
  expect(peak).toBeLessThanOrEqual(0.9);
  writeFileSync(path.join(OUT, "reducao-musica.txt"), rows.join("\n") + "\n");
});

test("silenciar faixas: cada faixa some do MP4 sem mexer nos volumes; restaurar devolve o som", async ({ page }) => {
  test.setTimeout(240_000);
  await open(page);
  const withSfx = (audio: object) => ({ ...base(audio), sfx: [{ id: "x", sfxId: "beat", atS: 0.2, volume: 1 }] });
  const all = pcmOf(await render(page, withSfx({ master: 1 }), "mute-none.mp4"));
  const noMusic = pcmOf(await render(page, withSfx({ master: 1, muted: ["music"] }), "mute-music.mp4"));
  const noVideo = pcmOf(await render(page, withSfx({ master: 1, muted: ["video"] }), "mute-video.mp4"));
  const noSfx = pcmOf(await render(page, withSfx({ master: 1, muted: ["sfx"] }), "mute-sfx.mp4"));
  const beatEnergy = (p: Float32Array) => tone(p, 60, 0.2, 0.5) + tone(p, 90, 0.2, 0.5);
  const rows = [
    `música 440 Hz (1,3–1,7 s): todas ${tone(all, 440, 1.3, 1.7).toFixed(3)} · música silenciada ${tone(noMusic, 440, 1.3, 1.7).toFixed(4)}`,
    `fala 1 kHz (1,3–1,7 s): todas ${tone(all, 1000, 1.3, 1.7).toFixed(3)} · vídeos silenciados ${tone(noVideo, 1000, 1.3, 1.7).toFixed(4)}`,
    `efeito (0,2–0,5 s): todas ${beatEnergy(all).toFixed(3)} · efeitos silenciados ${beatEnergy(noSfx).toFixed(4)}`,
  ];
  expect(tone(all, 440, 1.3, 1.7)).toBeGreaterThan(0.02);
  expect(tone(noMusic, 440, 1.3, 1.7)).toBeLessThan(0.001);
  expect(tone(noMusic, 1000, 1.3, 1.7)).toBeGreaterThan(0.1);
  expect(tone(noVideo, 1000, 1.3, 1.7)).toBeLessThan(0.002);
  expect(tone(noVideo, 440, 1.3, 1.7)).toBeGreaterThan(0.02);
  expect(beatEnergy(all)).toBeGreaterThan(5 * beatEnergy(noSfx));
  writeFileSync(path.join(OUT, "silenciar-faixas.txt"), rows.join("\n") + "\n");
});
