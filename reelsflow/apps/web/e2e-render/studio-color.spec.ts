import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { applyColorLut, buildColorLut, type ClipColor } from "@reelsflow/domain";

/**
 * Studio Pro M1 — cor no ARQUIVO FINAL (renderização real no Chromium + ffmpeg/ffprobe).
 * Para cada preset e para ajustes manuais, o pixel exportado precisa bater com a função do domínio
 * (`buildColorLut` + `applyColorLut`, a mesma da prévia) aplicada ao pixel do mesmo vídeo sem cor.
 * Tolerância: compressão H.264 4:2:0 em área de cor sólida.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "..", "test-results", "studio-samples");
mkdirSync(OUT, { recursive: true });
const ID = { A: "00000000-0000-4000-8000-00000000000a", B: "00000000-0000-4000-8000-00000000000b" };
const URLS = { [ID.A]: "/fixtures/split-top.mp4", [ID.B]: "/fixtures/split-bottom.mp4" };
const DUR = { A: 6, B: 4 };
const TOL = 10;

function pixel(f: string, t: number, x: number, y: number): [number, number, number] {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", f, "-frames:v", "1", "-vf", `crop=16:16:${x - 8}:${y - 8}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  const sum = [0, 0, 0];
  for (let i = 0; i < raw.length; i += 3) for (let c = 0; c < 3; c++) sum[c]! += raw[i + c]!;
  return sum.map((v) => Math.round(v / (raw.length / 3))) as [number, number, number];
}
const expected = (ref: [number, number, number], color: ClipColor): [number, number, number] => {
  const d = new Uint8ClampedArray([...ref, 255]);
  applyColorLut(d, 1, buildColorLut(color)!);
  return [d[0]!, d[1]!, d[2]!];
};
const adj = (a: Partial<ClipColor["adjust"]>) => ({ exposure: 0, brightness: 0, contrast: 0, saturation: 0, temperature: 0, ...a });
const COLORS: Record<string, ClipColor> = {
  clean: { preset: "clean", intensity: 1, adjust: adj({}) },
  cinematic: { preset: "cinematic", intensity: 1, adjust: adj({}) },
  fashion: { preset: "fashion", intensity: 1, adjust: adj({}) },
  vintage: { preset: "vintage", intensity: 1, adjust: adj({}) },
  bw: { preset: "bw", intensity: 1, adjust: adj({}) },
  "vintage-50%": { preset: "vintage", intensity: 0.5, adjust: adj({}) },
  manual: { preset: "none", intensity: 1, adjust: adj({ exposure: 0.3, brightness: -0.1, contrast: 0.4, saturation: 0.5, temperature: -0.6 }) },
};
type R = { data?: string; width?: number; height?: number; ms?: number; error?: string; message?: string };
type RFWin = { rf: { studio: (...a: unknown[]) => Promise<R> } };

test("cor: cada preset e os ajustes manuais saem no MP4 iguais à função do domínio", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("/");
  await page.waitForFunction(() => Boolean((window as unknown as Partial<RFWin>).rf));
  const names = Object.keys(COLORS);
  // Segmentos de 1 s: [A sem cor, B sem cor] e, para cada cor, [A com cor, B com cor].
  const clips: unknown[] = [
    { id: "ra", mediaId: ID.A, sourceDurationS: DUR.A, inS: 1, outS: 2 },
    { id: "rb", mediaId: ID.B, sourceDurationS: DUR.B, inS: 1, outS: 2 },
  ];
  for (const n of names) {
    clips.push({ id: `a-${n}`, mediaId: ID.A, sourceDurationS: DUR.A, inS: 1, outS: 2, color: COLORS[n] });
    clips.push({ id: `b-${n}`, mediaId: ID.B, sourceDurationS: DUR.B, inS: 1, outS: 2, color: COLORS[n] });
  }
  const cfg = { version: 1, clips, music: null };
  const r = await page.evaluate(([c, u]) => (window as unknown as RFWin).rf.studio(c, u, { resolution: 1280 }), [cfg, URLS] as const);
  expect(r.error, r.message).toBeUndefined();
  const f = path.join(OUT, "studio-color.mp4");
  writeFileSync(f, Buffer.from(r.data!, "base64"));
  const [x, y] = [r.width! / 2, r.height! / 2];
  const refA = pixel(f, 0.5, x, y);
  const refB = pixel(f, 1.5, x, y);
  const rows: string[] = [];
  names.forEach((n, i) => {
    for (const [k, ref, at] of [["A", refA, 2.5 + i * 2], ["B", refB, 3.5 + i * 2]] as const) {
      const got = pixel(f, at, x, y);
      const want = expected(ref, COLORS[n]!);
      const diff = Math.max(...got.map((v, j) => Math.abs(v - want[j]!)));
      rows.push(`${n.padEnd(12)} ${k} ref=${ref} esperado=${want} exportado=${got} Δmax=${diff}`);
      expect(diff, `${n}/${k}: esperado ${want}, exportado ${got}`).toBeLessThanOrEqual(TOL);
      // e a cor realmente mudou em relação ao original (o filtro não foi ignorado)
      expect(Math.max(...want.map((v, j) => Math.abs(v - ref[j]!)))).toBeGreaterThan(TOL);
    }
  });
  writeFileSync(path.join(OUT, "studio-color.txt"), rows.join("\n") + "\n");
  console.log(rows.join("\n"));
  // Black & White: cinza
  const bw = pixel(f, 2.5 + names.indexOf("bw") * 2, x, y);
  expect(Math.max(...bw) - Math.min(...bw)).toBeLessThanOrEqual(6);
});
