import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProbeError } from "@reelsflow/domain";
import { afterAll, describe, expect, it } from "vitest";
import { probeAudio } from "../src/media/audio";
import { bufferReader } from "../src/media/mp4";

/** Leitor de MP3/M4A sem ffmpeg (o da Edge Function) comparado ao ffprobe, com arquivos reais. */
const dir = mkdtempSync(path.join(os.tmpdir(), "rf-audio-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const make = (name: string, args: string[]) => {
  const out = path.join(dir, name);
  execFileSync("ffmpeg", ["-v", "error", "-y", ...args, out]);
  return out;
};
const refDuration = (f: string) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString());
const probe = (f: string, mime: string) => probeAudio(bufferReader(new Uint8Array(readFileSync(f))), mime);
const tone = ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100", "-t", "7.5"];

describe("probeAudio × ffprobe", () => {
  const cases: [string, string, string[], string][] = [
    ["cbr-128k.mp3", "audio/mpeg", [...tone, "-c:a", "libmp3lame", "-b:a", "128k"], "mp3"],
    ["vbr.mp3", "audio/mpeg", [...tone, "-c:a", "libmp3lame", "-q:a", "4"], "mp3"],
    ["id3.mp3", "audio/mpeg", [...tone, "-c:a", "libmp3lame", "-b:a", "96k", "-metadata", "title=Faixa de teste", "-id3v2_version", "3"], "mp3"],
    ["mono-22k.mp3", "audio/mpeg", ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=22050", "-t", "5", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "48k"], "mp3"],
    ["aac.m4a", "audio/mp4", [...tone, "-c:a", "aac", "-b:a", "128k"], "aac"],
    ["aac-faststart.m4a", "audio/mp4", [...tone, "-c:a", "aac", "-movflags", "+faststart"], "aac"],
  ];
  for (const [name, mime, args, codec] of cases) {
    it(name, async () => {
      const f = make(name, args);
      const r = await probe(f, mime);
      expect(r.audioCodec).toBe(codec);
      // tolerância: um quadro de MP3 (26 ms) + atraso do codificador
      expect(Math.abs(r.durationMs / 1000 - refDuration(f))).toBeLessThan(0.08);
    });
  }

  it("recusa arquivo que não é áudio, M4A com vídeo e tipo trocado", async () => {
    const junk = path.join(dir, "lixo.mp3");
    writeFileSync(junk, Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 7) % 251)));
    await expect(probe(junk, "audio/mpeg")).rejects.toBeInstanceOf(ProbeError);
    const video = make("video.m4a", ["-f", "lavfi", "-i", "testsrc=size=320x240:rate=25", ...tone, "-c:v", "libx264", "-c:a", "aac", "-shortest", "-f", "mp4"]);
    await expect(probe(video, "audio/mp4")).rejects.toBeInstanceOf(ProbeError);
    const m4a = make("certo.m4a", [...tone, "-c:a", "aac"]);
    await expect(probe(m4a, "audio/mpeg")).rejects.toBeInstanceOf(ProbeError);
    await expect(probe(m4a, "video/mp4")).rejects.toBeInstanceOf(ProbeError);
  });
});
