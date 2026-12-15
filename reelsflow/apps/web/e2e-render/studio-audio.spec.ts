import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { normalizeGain, type StudioAudio } from "@reelsflow/domain";

/**
 * Studio Pro M2 — áudio no ARQUIVO FINAL (renderização real no Chromium + ffmpeg).
 *  - fades por clipe: envelope RMS do MP4 em janelas de 40 ms = envelope linear do domínio;
 *  - volume geral: mesma mistura a 50% fica 6 dB abaixo;
 *  - normalização: a loudness medida no navegador (BS.1770) bate com o `ebur128` do ffmpeg na origem, e cada
 *    trecho exportado fica na loudness prevista pelo domínio (alvo, teto de +12 dB).
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "..", "test-results", "studio-samples");
const SITE = path.join(__dirname, "site");
mkdirSync(OUT, { recursive: true });
const ID = {
  A: "00000000-0000-4000-8000-0000000000a1",
  Q: "00000000-0000-4000-8000-0000000000a2",
  L: "00000000-0000-4000-8000-0000000000a3",
};
const URLS = { [ID.A]: "/fixtures/split-top.mp4", [ID.Q]: "/fixtures/tone-quiet.mp4", [ID.L]: "/fixtures/tone-loud.mp4" };

type R = { data?: string; width?: number; height?: number; ms?: number; error?: string; message?: string };
type RFWin = { rf: { studio: (...a: unknown[]) => Promise<R>; loudness: (u: string) => Promise<{ lufs: number | null; peak: number; ms: number }> } };

function pcm(f: string, from: number, len: number): Float32Array {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-ss", String(from), "-t", String(len), "-i", f, "-ac", "1", "-ar", "48000", "-f", "f32le", "-"], { maxBuffer: 64 << 20 });
  return new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
}
const rms = (x: Float32Array) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / Math.max(1, x.length));
const rmsAt = (f: string, t: number, half = 0.02) => rms(pcm(f, t - half, half * 2));
function ebur(f: string, from: number, len: number): number {
  const r = spawnSync("ffmpeg", ["-nostats", "-ss", String(from), "-t", String(len), "-i", f, "-af", "ebur128", "-f", "null", "-"], { encoding: "utf8" });
  const m = /Integrated loudness:\s*\n\s*I:\s*(-?[\d.]+) LUFS/.exec(r.stderr);
  if (!m) throw new Error("ebur128 sem resultado");
  return Number(m[1]);
}
const render = async (page: import("@playwright/test").Page, cfg: unknown, name: string) => {
  const r = await page.evaluate(([c, u]) => (window as unknown as RFWin).rf.studio(c, u, { resolution: 1280 }), [cfg, URLS] as const);
  expect(r.error, r.message).toBeUndefined();
  const f = path.join(OUT, name);
  writeFileSync(f, Buffer.from(r.data!, "base64"));
  return { f, ms: r.ms! };
};
const open = async (page: import("@playwright/test").Page) => {
  await page.goto("/");
  await page.waitForFunction(() => Boolean((window as unknown as Partial<RFWin>).rf));
};

test("fades por clipe e volume geral: envelope do MP4 = funções do domínio", async ({ page }) => {
  test.setTimeout(180_000);
  await open(page);
  const clips = [
    { id: "ref", mediaId: ID.A, sourceDurationS: 6, inS: 0, outS: 2 },
    { id: "fd", mediaId: ID.A, sourceDurationS: 6, inS: 2, outS: 4, fadeInS: 1, fadeOutS: 0.5 },
  ];
  const a = await render(page, { version: 1, clips, music: null }, "studio-audio-fades.mp4");
  const b = await render(page, { version: 1, clips, music: null, audio: { master: 0.5, normalize: false, targetLufs: -14, loudness: {} } }, "studio-audio-master50.mp4");
  const ref = rms(pcm(a.f, 0.5, 1));
  const rows: string[] = [`ref RMS=${ref.toFixed(4)}`];
  // instante na linha do tempo → envelope esperado (fade de entrada 1 s; saída 0,5 s terminando em t=4)
  const points: [number, number][] = [[2.25, 0.25], [2.5, 0.5], [2.75, 0.75], [3.2, 1], [3.625, 0.75], [3.75, 0.5], [3.875, 0.25]];
  for (const [t, want] of points) {
    const got = rmsAt(a.f, t) / ref;
    rows.push(`t=${t}s esperado=${want.toFixed(3)} exportado=${got.toFixed(3)} Δ=${Math.abs(got - want).toFixed(3)}`);
    expect(Math.abs(got - want), `fade em t=${t}`).toBeLessThanOrEqual(0.06);
  }
  const masterRatio = rms(pcm(b.f, 0.5, 1)) / ref;
  rows.push(`volume geral 50%: razão=${masterRatio.toFixed(3)} (${(20 * Math.log10(masterRatio)).toFixed(2)} dB)`);
  expect(Math.abs(masterRatio - 0.5)).toBeLessThanOrEqual(0.03);
  rows.push(`tempo de exportação: ${a.ms} ms (sem volume geral) / ${b.ms} ms (com)`);
  writeFileSync(path.join(OUT, "studio-audio-fades.txt"), rows.join("\n") + "\n");
});

test("normalização: medição no navegador = ebur128; trechos exportados na loudness prevista", async ({ page }) => {
  test.setTimeout(180_000);
  await open(page);
  const measured: Record<string, { lufs: number | null; peak: number; ms: number }> = {};
  const rows: string[] = [];
  for (const [k, id] of Object.entries(ID)) {
    const m = await page.evaluate((u) => (window as unknown as RFWin).rf.loudness(u), URLS[id]!);
    measured[id] = m;
    const ff = ebur(path.join(SITE, URLS[id]!.replace(/^\//, "")), 0, 10);
    rows.push(`origem ${k}: navegador=${m.lufs?.toFixed(2)} LUFS ffmpeg=${ff.toFixed(2)} LUFS pico=${m.peak.toFixed(3)} medição=${m.ms} ms`);
    expect(Math.abs(m.lufs! - ff), `medição ${k}`).toBeLessThanOrEqual(0.5);
  }
  const audio: StudioAudio = { master: 1, normalize: true, targetLufs: -14, loudness: Object.fromEntries(Object.entries(measured).map(([id, m]) => [id, { lufs: m.lufs, peak: m.peak }])) };
  const clips = [
    { id: "q", mediaId: ID.Q, sourceDurationS: 3, inS: 0.5, outS: 2.5 },
    { id: "l", mediaId: ID.L, sourceDurationS: 3, inS: 0.5, outS: 2.5 },
    { id: "a", mediaId: ID.A, sourceDurationS: 6, inS: 1, outS: 3 },
  ];
  const r = await render(page, { version: 1, clips, music: null, audio }, "studio-audio-normalizado.mp4");
  [ID.Q, ID.L, ID.A].forEach((id, i) => {
    const g = normalizeGain(audio, id);
    const want = measured[id]!.lufs! + 20 * Math.log10(g);
    const got = ebur(r.f, i * 2 + 0.2, 1.6);
    rows.push(`trecho ${i + 1}: ganho=${(20 * Math.log10(g)).toFixed(2)} dB previsto=${want.toFixed(2)} exportado=${got.toFixed(2)} LUFS`);
    expect(Math.abs(got - want), `trecho ${i + 1}`).toBeLessThanOrEqual(1);
  });
  // o tom baixo (-34 dBFS) sobe só +12 dB (teto); o alto e o médio chegam ao alvo
  expect(20 * Math.log10(normalizeGain(audio, ID.Q))).toBeCloseTo(12, 1);
  expect(Math.abs(ebur(r.f, 2.2, 1.6) - -14)).toBeLessThanOrEqual(1);
  expect(Math.abs(ebur(r.f, 4.2, 1.6) - -14)).toBeLessThanOrEqual(1);
  rows.push(`tempo de exportação: ${r.ms} ms`);
  writeFileSync(path.join(OUT, "studio-audio-normalizado.txt"), rows.join("\n") + "\n");
});
