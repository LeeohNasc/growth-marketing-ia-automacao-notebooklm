import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

/** M5 — extração do áudio de MOV (e vídeos sem áudio) no navegador, antes da transcrição. Arquivo real + ffprobe. */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "..", "test-results", "studio-samples");
mkdirSync(OUT, { recursive: true });
type R = { data?: string; durationS?: number; size?: number; error?: string; message?: string };
type RFWin = { rf: { extractAudio: (url: string, cancelAfterMs?: number) => Promise<R> } };

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => Boolean((window as unknown as Partial<RFWin>).rf));
});

test("MOV → M4A AAC mono 16 kHz com a mesma duração e o mesmo som", async ({ page }) => {
  const r = await page.evaluate(() => (window as unknown as RFWin).rf.extractAudio("/fixtures/speech.mov"));
  expect(r.error, r.message).toBeUndefined();
  const f = path.join(OUT, "extract-speech.m4a");
  writeFileSync(f, Buffer.from(r.data!, "base64"));
  const info = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", f]).toString());
  expect(info.streams).toHaveLength(1);
  expect(info.streams[0]).toMatchObject({ codec_type: "audio", codec_name: "aac", sample_rate: "16000", channels: 1 });
  expect(Math.abs(Number(info.format.duration) - 3)).toBeLessThan(0.15);
  expect(r.size!).toBeLessThan(200_000);
  const band = (hz: number) => {
    const o = spawnSync("ffmpeg", ["-nostats", "-i", f, "-af", `bandpass=f=${hz}:width_type=q:w=30,volumedetect`, "-f", "null", "-"], { encoding: "utf8" });
    return Number(/mean_volume: (-?[\d.]+)/.exec(o.stderr)?.[1] ?? -99);
  };
  expect(band(440) - band(1500)).toBeGreaterThan(15);
});

test("vídeo sem áudio: erro claro; arquivo inválido: erro claro", async ({ page }) => {
  const a = await page.evaluate(() => (window as unknown as RFWin).rf.extractAudio("/fixtures/split-noaudio.mp4"));
  expect(a.error).toBe("no_audio");
  const b = await page.evaluate(() => (window as unknown as RFWin).rf.extractAudio("/fixtures/corrupt.mp4"));
  expect(b.error).toBeTruthy();
});
