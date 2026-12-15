import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { makeText, normalizeText, textFont, type StudioText } from "@reelsflow/domain";

/**
 * Studio Pro M3 — textos sobrepostos no ARQUIVO FINAL (renderização real no Chromium + ffmpeg).
 *  - prévia × MP4: o mesmo desenho (drawTexts) em 5 instantes, cobrindo as 3 animações (surgir, subir, zoom)
 *    na entrada e na saída — diferença média na região do texto e posição da tinta por faixa;
 *  - fonte certa no arquivo: a largura da tinta no MP4 = prévia com a fonte OFL, e a fonte genérica daria outra;
 *  - custo: exportação com 3 textos × sem textos; desenho de 10 textos por quadro da prévia.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "..", "test-results", "studio-samples");
mkdirSync(OUT, { recursive: true });
const BG_ID = "00000000-0000-4000-8000-0000000000b1";
const URLS = { [BG_ID]: "/fixtures/text-bg.mp4" };
const BG = "#1e293b";
const W = 1080;
const H = 1920;
const FPS = 30;

type R = { data?: string; ms?: number; error?: string; message?: string; drawn?: number };
type RFWin = {
  rf: {
    studio: (...a: unknown[]) => Promise<R>;
    textPreview: (texts: StudioText[], t: number, bg: string) => Promise<R>;
    textWidths: (text: string, font: string, fallback: string) => { real: number; fallback: number };
    textDrawCost: (texts: StudioText[], n: number, from: number, to: number) => Promise<{ avg: number; p95: number }>;
  };
};

const T = (p: Partial<StudioText> & { id: string; text: string }) => normalizeText({ ...makeText(p.id, 0, 4, p.text), ...p })!;
const TEXTS: StudioText[] = [
  T({ id: "a", text: "PROMOÇÃO DE VERÃO", font: "anton", weight: 400, y: 0.2, size: 0.1, startS: 0, endS: 4, animIn: "fade", animOut: "none", animS: 0.5, stroke: { color: "#000000", width: 0.06 }, shadow: false }),
  T({ id: "b", text: "Ação & coração", font: "playfair", weight: 700, y: 0.5, size: 0.08, startS: 0.5, endS: 3.5, animIn: "rise", animOut: "pop", animS: 0.4, color: "#fde047", box: { color: "#000000", opacity: 0.5 }, shadow: false }),
  T({ id: "c", text: "Saiba mais já", font: "montserrat", weight: 700, y: 0.8, size: 0.07, startS: 1, endS: 4, animIn: "pop", animOut: "fade", animS: 0.5, color: "#ffffff", shadow: true }),
];
const cfg = (texts: StudioText[]) => ({ version: 1, clips: [{ id: "k", mediaId: BG_ID, sourceDurationS: 4, inS: 0, outS: 4 }], music: null, texts });

/** RGB cru (W×H×3) de um PNG ou de um quadro do MP4 (o quadro i fica em i/FPS: busca meio quadro antes). */
const rgb = (args: string[]) => execFileSync("ffmpeg", ["-v", "error", ...args, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 64 << 20 });
const frameAt = (f: string, t: number) => rgb(["-ss", String(Math.max(0, t - 1 / (FPS * 4))), "-i", f]);
const png = (f: string) => rgb(["-i", f]);
const BGRGB = [0x1e, 0x29, 0x3b];

/** Caixa da "tinta" (pixels longe do fundo) dentro de uma faixa vertical. */
function ink(img: Buffer, y0: number, y1: number) {
  let x0 = W, x1 = -1, ya = H, yb = -1, n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      const d = Math.abs(img[i]! - BGRGB[0]!) + Math.abs(img[i + 1]! - BGRGB[1]!) + Math.abs(img[i + 2]! - BGRGB[2]!);
      if (d > 90) {
        n++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < ya) ya = y;
        if (y > yb) yb = y;
      }
    }
  }
  return n ? { x0, x1, y0: ya, y1: yb, n } : null;
}
function meanDiff(a: Buffer, b: Buffer, box: { x0: number; x1: number; y0: number; y1: number }) {
  let s = 0, n = 0;
  for (let y = box.y0; y <= box.y1; y++) {
    for (let x = box.x0; x <= box.x1; x++) {
      const i = (y * W + x) * 3;
      for (let k = 0; k < 3; k++) s += Math.abs(a[i + k]! - b[i + k]!);
      n += 3;
    }
  }
  return s / n;
}
const BANDS: [string, number, number][] = [["a", 0, Math.round(H * 0.35)], ["b", Math.round(H * 0.35), Math.round(H * 0.65)], ["c", Math.round(H * 0.65), H]];

const open = async (page: import("@playwright/test").Page) => {
  await page.goto("/");
  await page.waitForFunction(() => Boolean((window as unknown as Partial<RFWin>).rf));
};
const renderMp4 = async (page: import("@playwright/test").Page, c: unknown, name: string, resolution: 1920 | 1280) => {
  const r = await page.evaluate(([x, u, res]) => (window as unknown as RFWin).rf.studio(x, u, { resolution: res }), [c, URLS, resolution] as const);
  expect(r.error, r.message).toBeUndefined();
  const f = path.join(OUT, name);
  writeFileSync(f, Buffer.from(r.data!, "base64"));
  return { f, ms: r.ms! };
};

test("textos: prévia = MP4 (posição, cor, fonte OFL e animações em 5 instantes)", async ({ page }) => {
  test.setTimeout(240_000);
  await open(page);
  const mp4 = await renderMp4(page, cfg(TEXTS), "studio-text.mp4", 1920);
  const dims = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", mp4.f], { encoding: "utf8" }).trim();
  expect(dims).toBe(`${W},${H}`);
  const rows: string[] = [`exportação 1080×1920: ${mp4.ms} ms`];
  // Instantes (múltiplos de 1/30): A surgindo; B subindo; C em zoom; todos parados; B saindo em zoom.
  for (const t of [6 / FPS, 18 / FPS, 33 / FPS, 60 / FPS, 99 / FPS]) {
    const pv = await page.evaluate(([x, tt, bg]) => (window as unknown as RFWin).rf.textPreview(x, tt, bg), [TEXTS, t, BG] as const);
    expect(pv.error, pv.message).toBeUndefined();
    const pf = path.join(OUT, `studio-text-preview-${t.toFixed(2)}.png`);
    writeFileSync(pf, Buffer.from(pv.data!, "base64"));
    execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", String(t - 1 / (FPS * 4)), "-i", mp4.f, "-frames:v", "1", path.join(OUT, `studio-text-mp4-${t.toFixed(2)}.png`)]);
    const A = png(pf);
    const B = frameAt(mp4.f, t);
    for (const [id, y0, y1] of BANDS) {
      const ia = ink(A, y0, y1);
      const ib = ink(B, y0, y1);
      const active = TEXTS.find((x) => x.id === id)!;
      const on = t >= active.startS && t < active.endS;
      if (!on) {
        expect(ia, `${id} não deveria aparecer em t=${t.toFixed(2)} (prévia)`).toBeNull();
        expect(ib, `${id} não deveria aparecer em t=${t.toFixed(2)} (MP4)`).toBeNull();
        rows.push(`t=${t.toFixed(2)} ${id}: fora do intervalo (sem tinta nos dois)`);
        continue;
      }
      expect(ia && ib, `${id} em t=${t.toFixed(2)}: tinta prévia=${JSON.stringify(ia)} mp4=${JSON.stringify(ib)}`).toBeTruthy();
      const d = Math.max(Math.abs(ia!.x0 - ib!.x0), Math.abs(ia!.x1 - ib!.x1), Math.abs(ia!.y0 - ib!.y0), Math.abs(ia!.y1 - ib!.y1));
      const md = meanDiff(A, B, { x0: Math.min(ia!.x0, ib!.x0), x1: Math.max(ia!.x1, ib!.x1), y0: Math.min(ia!.y0, ib!.y0), y1: Math.max(ia!.y1, ib!.y1) });
      rows.push(`t=${t.toFixed(2)} ${id}: caixa prévia=[${ia!.x0},${ia!.y0}–${ia!.x1},${ia!.y1}] mp4=[${ib!.x0},${ib!.y0}–${ib!.x1},${ib!.y1}] Δposição=${d}px Δcor média=${md.toFixed(2)}/255`);
      expect(d, `posição de ${id} em t=${t.toFixed(2)}`).toBeLessThanOrEqual(2);
      expect(md, `cor de ${id} em t=${t.toFixed(2)}`).toBeLessThanOrEqual(6);
    }
  }
  // Fonte: a largura da tinta de A (Anton) no MP4 = prévia; com a fonte genérica seria outra (> 8% de diferença).
  const a = TEXTS[0]!;
  const fontPx = a.size * Math.min(W, H);
  const wd = await page.evaluate(([s, f, fb]) => (window as unknown as RFWin).rf.textWidths(s, f, fb), [a.text, textFont(a, fontPx), `${a.weight} ${fontPx}px sans-serif`] as const);
  const inkA = ink(frameAt(mp4.f, 2), 0, BANDS[0]![2])!;
  const inkW = inkA.x1 - inkA.x0;
  const strokePx = a.stroke!.width * fontPx * 2;
  const inkP = ink(png(path.join(OUT, "studio-text-preview-2.00.png")), 0, BANDS[0]![2])!;
  rows.push(
    `fonte Anton: avanço Anton=${wd.real.toFixed(1)} px, genérica=${wd.fallback.toFixed(1)} px; tinta prévia=${inkP.x1 - inkP.x0} px, MP4=${inkW} px (contorno ≈ ${strokePx.toFixed(1)} px)`,
  );
  writeFileSync(path.join(OUT, "studio-text.txt"), rows.join("\n") + "\n");
  expect(Math.abs(wd.real - wd.fallback) / wd.real).toBeGreaterThan(0.08);
  expect(Math.abs(inkW - (inkP.x1 - inkP.x0))).toBeLessThanOrEqual(2);
  expect(Math.abs(inkW - (wd.real + strokePx))).toBeLessThan(Math.abs(inkW - (wd.fallback + strokePx)));
});

test("textos: custo na exportação (3 textos) e no desenho da prévia (10 textos)", async ({ page }) => {
  test.setTimeout(300_000);
  await open(page);
  const rows: string[] = [];
    // Alternado (sem, com, sem, com…) para a variação da máquina afetar os dois lados igualmente; mediana de 3.
  const a0: number[] = [];
  const a3: number[] = [];
  for (let k = 0; k < 3; k++) {
    a0.push((await renderMp4(page, cfg([]), "studio-text-cost-0.mp4", 1280)).ms);
    a3.push((await renderMp4(page, cfg(TEXTS), "studio-text-cost-3.mp4", 1280)).ms);
  }
  const med = (x: number[]) => x.slice().sort((p, q) => p - q)[1]!;
  const base = med(a0);
  const withT = med(a3);
  rows.push(`amostras sem textos: ${a0.join(", ")} ms; com 3 textos: ${a3.join(", ")} ms`);
  const over = withT / base - 1;
  rows.push(`exportação 4 s 720×1280: sem textos ${base} ms; com 3 textos ${withT} ms; acréscimo ${(over * 100).toFixed(1)}%`);
  const ten = Array.from({ length: 10 }, (_, i) =>
    T({ id: `t${i}`, text: `Texto número ${i + 1} com acentuação`, font: (["inter", "montserrat", "bebas", "anton", "playfair"] as const)[i % 5], y: 0.06 + i * 0.09, size: 0.05, startS: 0, endS: 4, animIn: (["fade", "rise", "pop"] as const)[i % 3], animOut: "fade", animS: 0.5, stroke: i % 2 ? { color: "#000000", width: 0.05 } : null, shadow: i % 2 === 0, box: i % 3 === 0 ? { color: "#000000", opacity: 0.4 } : null }),
  );
  const cost = await page.evaluate(([x]) => (window as unknown as RFWin).rf.textDrawCost(x, 240, 0, 4), [ten] as const);
  const budget = 1000 / 55;
  rows.push(`prévia, 10 textos (1080×1920): média ${cost.avg.toFixed(2)} ms/quadro, p95 ${cost.p95.toFixed(2)} ms (orçamento do quadro a 55 fps: ${budget.toFixed(1)} ms)`);
  writeFileSync(path.join(OUT, "studio-text-cost.txt"), rows.join("\n") + "\n");
  expect(over, rows[1]).toBeLessThanOrEqual(0.15);
  // O desenho dos textos usa no máximo metade do orçamento do quadro (o resto fica para o vídeo e a cor).
  expect(cost.p95, rows[2]).toBeLessThanOrEqual(budget / 2);
});
