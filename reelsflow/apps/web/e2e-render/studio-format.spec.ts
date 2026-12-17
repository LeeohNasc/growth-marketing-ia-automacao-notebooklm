import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { STUDIO_FORMATS, coverCrop, makeText, normalizeText, studioOutputSize, type StudioFormat } from "@reelsflow/domain";

/**
 * Studio M4 — formatos 9:16, 1:1, 4:5 e 16:9 no ARQUIVO FINAL (render real no Chromium + ffprobe/ffmpeg):
 *  - tamanho exato do quadro por formato e resolução (não é CSS: o MP4 tem as proporções do formato);
 *  - enquadramento "cover": a cor em 9 pontos do quadro = a cor prevista por `coverCrop` (a MESMA função da prévia)
 *    sobre faixas de cor conhecidas, com origem horizontal e vertical, zoom e deslocamento;
 *  - textos: posição relativa ao quadro em todos os formatos (centro do texto onde foi posto).
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "..", "test-results", "studio-samples");
mkdirSync(OUT, { recursive: true });
const ID = { H: "00000000-0000-4000-8000-0000000000f1", V: "00000000-0000-4000-8000-0000000000f2", T: "00000000-0000-4000-8000-0000000000f3" };
const URLS = { [ID.H]: "/fixtures/stripes-h.mp4", [ID.V]: "/fixtures/stripes-v.mp4", [ID.T]: "/fixtures/text-bg.mp4" };
const SRC = { H: { width: 1600, height: 900 }, V: { width: 900, height: 1600 } };
const COLORS = [[214, 40, 40], [22, 163, 74], [29, 78, 216], [250, 204, 21]];

type R = { data?: string; width?: number; height?: number; error?: string; message?: string };
type RFWin = { rf: { studio: (...a: unknown[]) => Promise<R> } };
const render = (page: Page, cfg: unknown, resolution: 1920 | 1280) =>
  page.evaluate(([c, u, r]) => (window as unknown as RFWin).rf.studio(c, u, { resolution: r }), [cfg, URLS, resolution] as const);
const ffprobe = (f: string) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", f]).toString());
const frame = (f: string, t: number) => execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", f, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 64 << 20 });
const at = (img: Buffer, W: number, x: number, y: number) => {
  const i = (Math.round(y) * W + Math.round(x)) * 3;
  return [img[i]!, img[i + 1]!, img[i + 2]!];
};
const near = (a: number[], b: number[], tol = 45) => a.every((v, i) => Math.abs(v - b[i]!) <= tol);

/** Cor prevista no ponto (px,py) do quadro W×H para a origem de faixas, pelo mesmo `coverCrop` da prévia. */
function expected(src: { width: number; height: number }, vertical: boolean, clip: { zoom: number; offsetX: number; offsetY: number }, W: number, H: number, px: number, py: number) {
  const c = coverCrop(src, { w: W, h: H }, clip);
  const sx = c.x + (px / W) * c.w;
  const sy = c.y + (py / H) * c.h;
  const pos = vertical ? sy : sx;
  const step = (vertical ? src.height : src.width) / 4;
  const k = Math.floor(pos / step);
  const edge = Math.min(pos - k * step, (k + 1) * step - pos);
  return edge < 12 ? null : COLORS[Math.min(3, k)]!; // muito perto da divisa: ponto ignorado (compressão mistura)
}

test.describe("Studio M4 — formatos no MP4", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForFunction(() => Boolean((window as unknown as Partial<RFWin>).rf));
  });

  for (const format of STUDIO_FORMATS) {
    test(`${format}: tamanho do quadro e enquadramento cover (origem horizontal e vertical, zoom, posição)`, async ({ page }) => {
      test.setTimeout(120_000);
      const clips = [
        { id: "h", mediaId: ID.H, sourceDurationS: 2, inS: 0, outS: 1, zoom: 1, offsetX: 0, offsetY: 0 },
        { id: "v", mediaId: ID.V, sourceDurationS: 2, inS: 0, outS: 1, zoom: 1, offsetX: 0, offsetY: 0 },
        { id: "z", mediaId: ID.H, sourceDurationS: 2, inS: 0, outS: 1, zoom: 1.6, offsetX: -0.8, offsetY: 0.3 },
      ];
      const cfg = { version: 1, clips, music: null, ...(format === "9:16" ? {} : { format }) };
      const r = await render(page, cfg, 1280);
      expect(r.error, r.message).toBeUndefined();
      const { width: W, height: H } = studioOutputSize(format as StudioFormat, 1280);
      expect({ w: r.width, h: r.height }).toEqual({ w: W, h: H });
      const f = path.join(OUT, `studio-format-${format.replace(":", "x")}.mp4`);
      writeFileSync(f, Buffer.from(r.data!, "base64"));
      const v = (ffprobe(f).streams as { codec_type: string; width: number; height: number; codec_name: string }[]).find((s) => s.codec_type === "video")!;
      expect(v).toMatchObject({ codec_name: "h264", width: W, height: H });
      let checked = 0;
      for (const [ci, t] of [[0, 0.5], [1, 1.5], [2, 2.5]] as const) {
        const c = clips[ci]!;
        const isV = c.mediaId === ID.V;
        const img = frame(f, t);
        for (const fx of [0.04, 0.5, 0.96]) for (const fy of [0.04, 0.5, 0.96]) {
          const px = fx * (W - 1), py = fy * (H - 1);
          const want = expected(isV ? SRC.V : SRC.H, isV, c, W, H, px, py);
          if (!want) continue;
          const got = at(img, W, px, py);
          expect(near(got, want), `${format} clipe ${c.id} ponto (${fx},${fy}): ${got} ≠ ${want}`).toBe(true);
          checked++;
        }
      }
      expect(checked).toBeGreaterThanOrEqual(18);
    });
  }

  test("texto fica na posição relativa em todos os formatos (resolução cheia)", async ({ page }) => {
    test.setTimeout(180_000);
    const text = normalizeText({ ...makeText("t", 0, 2, "ZELLON"), x: 0.5, y: 0.3, size: 0.12, color: "#ffffff", shadow: false, animIn: "none", animOut: "none" })!;
    for (const format of STUDIO_FORMATS) {
      const cfg = { version: 1, clips: [{ id: "k", mediaId: ID.T, sourceDurationS: 4, inS: 0, outS: 2 }], music: null, texts: [text], ...(format === "9:16" ? {} : { format }) };
      const r = await render(page, cfg, 1920);
      expect(r.error, r.message).toBeUndefined();
      const { width: W, height: H } = studioOutputSize(format, 1920);
      const f = path.join(OUT, `studio-format-text-${format.replace(":", "x")}.mp4`);
      writeFileSync(f, Buffer.from(r.data!, "base64"));
      const img = frame(f, 1);
      let n = 0, sx = 0, sy = 0, x0 = W, x1 = 0;
      for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
        const p = at(img, W, x, y);
        if (p[0]! > 200 && p[1]! > 200 && p[2]! > 200) { n++; sx += x; sy += y; x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
      }
      expect(n, `${format}: texto ausente`).toBeGreaterThan(200);
      expect(Math.abs(sx / n / W - 0.5), `${format} centro x`).toBeLessThan(0.02);
      expect(Math.abs(sy / n / H - 0.3), `${format} centro y`).toBeLessThan(0.03);
      // altura da fonte = fração do lado menor: largura da tinta proporcional ao lado menor, igual em todos os formatos
      expect((x1 - x0) / Math.min(W, H), `${format} largura relativa`).toBeGreaterThan(0.3);
      expect((x1 - x0) / Math.min(W, H), `${format} largura relativa`).toBeLessThan(0.8);
    }
  });
});
