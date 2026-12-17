import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

/**
 * Studio M5 — legendas gravadas no MP4 (burn-in), render real no Chromium + ffmpeg:
 *  - mapeamento pelos cortes: legenda dentro do trecho removido NÃO aparece; a seguinte aparece no tempo da timeline;
 *  - sincronia: começa no quadro do início do trecho (±1 quadro) e some no fim;
 *  - prévia × MP4: mesmo desenho (drawCaptions) — diferença média pequena e mesmo centróide na região da legenda;
 *  - destaque da palavra falada (karaokê) com tempos por palavra;
 *  - formato 16:9: a legenda segue a posição relativa.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "..", "test-results", "studio-samples");
mkdirSync(OUT, { recursive: true });
const BG_ID = "00000000-0000-4000-8000-0000000000c1";
const URLS = { [BG_ID]: "/fixtures/text-bg.mp4" };
const FPS = 30;

type R = { data?: string; error?: string; message?: string; drawn?: number; width?: number; height?: number };
type RFWin = { rf: { studio: (...a: unknown[]) => Promise<R>; captionPreview: (...a: unknown[]) => Promise<R> } };
const cfg = (format?: string) => ({
  version: 1,
  music: null,
  ...(format ? { format } : {}),
  // corta o trecho 1,5–2,5 s da origem
  clips: [
    { id: "k1", mediaId: BG_ID, sourceDurationS: 4, inS: 0, outS: 1.5 },
    { id: "k2", mediaId: BG_ID, sourceDurationS: 4, inS: 2.5, outS: 4 },
  ],
});
const words = (s: number, e: number, ws: string[]) => ws.map((w, i) => ({ w, s: s + ((e - s) * i) / ws.length, e: s + ((e - s) * (i + 1)) / ws.length }));
const caps = (preset = "classic") => ({
  version: 1,
  style: { preset },
  tracks: {
    [BG_ID]: {
      language: "pt",
      source: "manual",
      cues: [
        { id: "a", s: 0.2, e: 1.2, t: "Primeira frase aqui", words: words(0.2, 1.2, ["Primeira", "frase", "aqui"]) },
        { id: "b", s: 1.6, e: 2.4, t: "Trecho cortado" },
        { id: "c", s: 2.6, e: 3.6, t: "Terceira legenda" },
      ],
    },
  },
});

const rgb = (args: string[], W: number, H: number) =>
  execFileSync("ffmpeg", ["-v", "error", ...args, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${W}x${H}`, "-"], { maxBuffer: 64 << 20 });
const frameAt = (f: string, t: number, W: number, H: number) => rgb(["-ss", String(Math.max(0, t - 1 / (FPS * 4))), "-i", f], W, H);
const png = (f: string, W: number, H: number) => rgb(["-i", f], W, H);
/** Tinta clara (texto branco/destaque) na faixa vertical [y0,y1): contagem e centróide. */
function ink(img: Buffer, W: number, y0: number, y1: number, pred = (r: number, g: number, b: number) => r + g + b > 600) {
  let n = 0, sx = 0, sy = 0;
  for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3;
    if (pred(img[i]!, img[i + 1]!, img[i + 2]!)) { n++; sx += x; sy += y; }
  }
  return { n, cx: n ? sx / n : 0, cy: n ? sy / n : 0 };
}
const meanDiff = (a: Buffer, b: Buffer, W: number, y0: number, y1: number) => {
  let d = 0;
  for (let i = y0 * W * 3; i < y1 * W * 3; i++) d += Math.abs(a[i]! - b[i]!);
  return d / ((y1 - y0) * W * 3);
};

async function renderTo(page: Page, c: unknown, k: unknown, name: string, resolution: 1920 | 1280 = 1920) {
  const r = await page.evaluate(([x, u, o]) => (window as unknown as RFWin).rf.studio(x, u, o), [c, URLS, { resolution, captions: k }] as const);
  expect(r.error, r.message).toBeUndefined();
  const f = path.join(OUT, name);
  writeFileSync(f, Buffer.from(r.data!, "base64"));
  return { f, W: r.width!, H: r.height! };
}
async function previewTo(page: Page, c: unknown, k: unknown, t: number, W: number, H: number, name: string) {
  const r = await page.evaluate(([x, kk, tt, w, h]) => (window as unknown as RFWin).rf.captionPreview(x, kk, tt, "#1e293b", w, h), [c, k, t, W, H] as const);
  expect(r.error, r.message).toBeUndefined();
  const f = path.join(OUT, name);
  writeFileSync(f, Buffer.from(r.data!, "base64"));
  return { f, drawn: r.drawn };
}

test.describe("Studio M5 — legendas no MP4", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForFunction(() => Boolean((window as unknown as Partial<RFWin>).rf));
  });

  test("cortes, sincronia e prévia × MP4 (9:16, 1080×1920)", async ({ page }) => {
    test.setTimeout(180_000);
    const { f, W, H } = await renderTo(page, cfg(), caps(), "studio-captions-9x16.mp4");
    expect({ W, H }).toEqual({ W: 1080, H: 1920 });
    const band = [Math.round(H * 0.68), Math.round(H * 0.88)] as const;
    const has = (t: number) => ink(frameAt(f, t, W, H), W, band[0], band[1]).n;
    // sincronia: cue "a" começa em 0,2 s (quadro 6)
    expect(has(5 / FPS), "antes do início").toBeLessThan(50);
    expect(has(7 / FPS), "logo depois do início").toBeGreaterThan(500);
    expect(has(0.7)).toBeGreaterThan(500);
    expect(has(1.3), "depois do fim").toBeLessThan(50);
    // trecho cortado (origem 1,6–2,4) não aparece; na timeline 1,5 s já é a origem 2,5 s (sem legenda até 2,6)
    expect(has(1.53)).toBeLessThan(50);
    // "c": origem 2,6–3,6 → timeline 1,6–2,6
    expect(has(2.0)).toBeGreaterThan(500);
    expect(has(2.7)).toBeLessThan(50);
    // prévia × MP4 na região da legenda
    for (const t of [0.7, 2.0]) {
      const p = await previewTo(page, cfg(), caps(), t, W, H, `studio-captions-prev-${t}.png`);
      expect(p.drawn).toBe(1);
      const a = png(p.f, W, H), b = frameAt(f, t, W, H);
      const ia = ink(a, W, band[0], band[1]), ib = ink(b, W, band[0], band[1]);
      expect(meanDiff(a, b, W, band[0], band[1]), `t=${t} diferença média`).toBeLessThan(6);
      expect(Math.abs(ia.cx - ib.cx), `t=${t} centróide x`).toBeLessThan(4);
      expect(Math.abs(ia.cy - ib.cy), `t=${t} centróide y`).toBeLessThan(4);
      expect(Math.abs(ia.n - ib.n) / ia.n, `t=${t} área`).toBeLessThan(0.15);
    }
  });

  test("karaokê: destaca a palavra falada (tempos por palavra) e 16:9 segue a posição relativa", async ({ page }) => {
    test.setTimeout(180_000);
    const { f, W, H } = await renderTo(page, cfg("16:9"), caps("karaoke"), "studio-captions-16x9-karaoke.mp4", 1280);
    expect({ W, H }).toEqual({ W: 1280, H: 720 });
    const green = (r: number, g: number, b: number) => g > 170 && r < 120 && b < 170; // #22e584
    // palavras: Primeira 0,2–0,53; frase 0,53–0,87; aqui 0,87–1,2 (maxWords 3: as 3 juntas)
    const g1 = ink(frameAt(f, 0.35, W, H), W, 0, H, green);
    const g2 = ink(frameAt(f, 0.7, W, H), W, 0, H, green);
    const g3 = ink(frameAt(f, 1.05, W, H), W, 0, H, green);
    expect(g1.n).toBeGreaterThan(100);
    expect(g2.n).toBeGreaterThan(100);
    expect(g3.n).toBeGreaterThan(100);
    // o destaque anda da esquerda para a direita
    expect(g1.cx).toBeLessThan(g2.cx);
    expect(g2.cx).toBeLessThan(g3.cx);
    // bloco centrado em y = 0,7 da altura do quadro 16:9
    const all = ink(frameAt(f, 0.7, W, H), W, 0, H, (r, g, b) => r + g + b > 600 || green(r, g, b));
    expect(Math.abs(all.cy / H - 0.7)).toBeLessThan(0.04);
    expect(Math.abs(all.cx / W - 0.5)).toBeLessThan(0.03);
  });

  test("sem legendas: exportação igual à anterior (nada desenhado)", async ({ page }) => {
    const { f, W, H } = await renderTo(page, cfg(), null, "studio-captions-none.mp4", 1280);
    expect(ink(frameAt(f, 0.7, W, H), W, 0, H).n).toBeLessThan(50);
  });
});
