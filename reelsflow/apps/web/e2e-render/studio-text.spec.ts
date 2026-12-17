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
    textPreview: (texts: StudioText[], t: number, bg: string, color?: unknown) => Promise<R>;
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
const cfg = (texts: StudioText[], color?: unknown) => ({ version: 1, clips: [{ id: "k", mediaId: BG_ID, sourceDurationS: 4, inS: 0, outS: 4, ...(color ? { color } : {}) }], music: null, texts });

/** RGB cru (W×H×3) de um PNG ou de um quadro do MP4 (o quadro i fica em i/FPS: busca meio quadro antes). */
const rgb = (args: string[]) => execFileSync("ffmpeg", ["-v", "error", ...args, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 64 << 20 });
const frameAt = (f: string, t: number) => rgb(["-ss", String(Math.max(0, t - 1 / (FPS * 4))), "-i", f]);
const png = (f: string) => rgb(["-i", f]);
/** Cor do fundo de um quadro (canto superior esquerdo, longe dos textos). */
const bgOf = (img: Buffer) => [img[(8 * W + 8) * 3]!, img[(8 * W + 8) * 3 + 1]!, img[(8 * W + 8) * 3 + 2]!];

/** Caixa da "tinta" (pixels longe do fundo) dentro de uma faixa vertical. */
function ink(img: Buffer, y0: number, y1: number) {
  const BGRGB = bgOf(img);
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
/**
 * Posição sem limiar fixo: centróide e dispersão (desvio-padrão) da tinta, ponderados pela distância de cada pixel
 * ao fundo. Uma caixa por limiar oscila quando um tom semitransparente (fade, tarja) fica perto do corte e a
 * compressão o empurra para um lado; o centróide ponderado não tem esse salto.
 */
function moments(img: Buffer, y0: number, y1: number) {
  const bg = bgOf(img);
  let sw = 0, sx = 0, sy = 0, sxx = 0, syy = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      const w = Math.max(0, Math.abs(img[i]! - bg[0]!) + Math.abs(img[i + 1]! - bg[1]!) + Math.abs(img[i + 2]! - bg[2]!) - 24);
      if (!w) continue;
      sw += w; sx += w * x; sy += w * y; sxx += w * x * x; syy += w * y * y;
    }
  }
  if (sw < 20000) return null; // ruído de compressão, sem texto
  const cx = sx / sw, cy = sy / sw;
  return { cx, cy, dx: Math.sqrt(sxx / sw - cx * cx), dy: Math.sqrt(syy / sw - cy * cy) };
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

/**
 * Prévia × MP4 nos instantes dados (múltiplos de 1/30): por faixa (um texto por faixa), caixa da tinta ±2 px e
 * diferença média de cor ≤ 6/255. `color` aplica o mesmo filtro do clipe na prévia antes do texto.
 */
async function compare(page: import("@playwright/test").Page, texts: StudioText[], times: number[], mp4: string, tag: string, rows: string[], color?: unknown) {
  for (const t of times) {
    const pv = await page.evaluate(([x, tt, bg, c]) => (window as unknown as RFWin).rf.textPreview(x, tt, bg, c), [texts, t, BG, color ?? null] as const);
    expect(pv.error, pv.message).toBeUndefined();
    const pf = path.join(OUT, `${tag}-preview-${t.toFixed(2)}.png`);
    writeFileSync(pf, Buffer.from(pv.data!, "base64"));
    execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", String(t - 1 / (FPS * 4)), "-i", mp4, "-frames:v", "1", path.join(OUT, `${tag}-mp4-${t.toFixed(2)}.png`)]);
    const A = png(pf);
    const B = frameAt(mp4, t);
    const ba = bgOf(A), bb = bgOf(B);
    rows.push(`t=${t.toFixed(2)} fundo prévia=rgb(${ba.join(",")}) mp4=rgb(${bb.join(",")})`);
    expect(Math.max(...ba.map((v, k) => Math.abs(v - bb[k]!))), "fundo (cor do clipe) prévia × MP4").toBeLessThanOrEqual(4);
    for (const [id, y0, y1] of BANDS) {
      const ia = ink(A, y0, y1);
      const ib = ink(B, y0, y1);
      const active = texts[BANDS.findIndex((b) => b[0] === id)]!;
      const on = t >= active.startS && t < active.endS;
      if (!on) {
        expect(ia, `${id} não deveria aparecer em t=${t.toFixed(2)} (prévia)`).toBeNull();
        expect(ib, `${id} não deveria aparecer em t=${t.toFixed(2)} (MP4)`).toBeNull();
        rows.push(`t=${t.toFixed(2)} ${active.id}: fora do intervalo (sem tinta nos dois)`);
        continue;
      }
      expect(ia && ib, `${active.id} em t=${t.toFixed(2)}: tinta prévia=${JSON.stringify(ia)} mp4=${JSON.stringify(ib)}`).toBeTruthy();
      const ma = moments(A, y0, y1)!;
      const mb = moments(B, y0, y1)!;
      expect(ma && mb, `${active.id} em t=${t.toFixed(2)}: sem tinta medível`).toBeTruthy();
      const d = Math.max(Math.abs(ma.cx - mb.cx), Math.abs(ma.cy - mb.cy), Math.abs(ma.dx - mb.dx), Math.abs(ma.dy - mb.dy));
      const md = meanDiff(A, B, { x0: Math.min(ia!.x0, ib!.x0), x1: Math.max(ia!.x1, ib!.x1), y0: Math.min(ia!.y0, ib!.y0), y1: Math.max(ia!.y1, ib!.y1) });
      rows.push(`t=${t.toFixed(2)} ${active.id} (${active.font} ${active.weight}): caixa prévia=[${ia!.x0},${ia!.y0}–${ia!.x1},${ia!.y1}] mp4=[${ib!.x0},${ib!.y0}–${ib!.x1},${ib!.y1}] centro prévia=(${ma.cx.toFixed(1)},${ma.cy.toFixed(1)}) mp4=(${mb.cx.toFixed(1)},${mb.cy.toFixed(1)}) Δposição/dispersão=${d.toFixed(2)}px Δcor média=${md.toFixed(2)}/255`);
      expect(d, `posição de ${active.id} em t=${t.toFixed(2)}`).toBeLessThanOrEqual(2);
      expect(md, `cor de ${active.id} em t=${t.toFixed(2)}`).toBeLessThanOrEqual(6);
    }
  }
}

test("textos: prévia = MP4 (posição, cor, fonte OFL e animações em 5 instantes)", async ({ page }) => {
  test.setTimeout(240_000);
  await open(page);
  const mp4 = await renderMp4(page, cfg(TEXTS), "studio-text.mp4", 1920);
  const dims = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", mp4.f], { encoding: "utf8" }).trim();
  expect(dims).toBe(`${W},${H}`);
  const rows: string[] = [`exportação 1080×1920: ${mp4.ms} ms`];
  await compare(page, TEXTS, [6 / FPS, 18 / FPS, 33 / FPS, 60 / FPS, 99 / FPS], mp4.f, "studio-text", rows);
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

test("textos sobre clipe com filtro de cor: o vídeo recebe a cor, o texto não (prévia = MP4)", async ({ page }) => {
  test.setTimeout(240_000);
  await open(page);
  const color = { preset: "cinematic", intensity: 1, adjust: { exposure: 0, brightness: 0.1, contrast: 0.2, saturation: 0.3, temperature: 0.4 } };
  const mp4 = await renderMp4(page, cfg(TEXTS, color), "studio-text-color.mp4", 1920);
  const rows: string[] = [`filtro: ${JSON.stringify(color)}`];
  await compare(page, TEXTS, [6 / FPS, 33 / FPS, 60 / FPS, 99 / FPS], mp4.f, "studio-text-color", rows, color);
  // O filtro mudou o fundo (o vídeo foi tratado)…
  const plain = bgOf(frameAt((await renderMp4(page, cfg([]), "studio-text-plain.mp4", 1920)).f, 2));
  const graded = bgOf(frameAt(mp4.f, 2));
  rows.push(`fundo sem filtro=rgb(${plain.join(",")}) com filtro=rgb(${graded.join(",")})`);
  expect(Math.max(...plain.map((v, k) => Math.abs(v - graded[k]!)))).toBeGreaterThan(10);
  // …e o miolo do texto C (branco, sem contorno) continua branco: o texto não recebe o filtro.
  const f = frameAt(mp4.f, 2);
  let white = 0;
  for (let y = BANDS[2]![1]; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 3; if (f[i]! > 240 && f[i + 1]! > 240 && f[i + 2]! > 240) white++; }
  rows.push(`pixels brancos (≥ 241) no texto C com filtro: ${white}`);
  expect(white).toBeGreaterThan(500);
  writeFileSync(path.join(OUT, "studio-text-color.txt"), rows.join("\n") + "\n");
});

test("textos em Bebas Neue e Inter: fonte carregada, embutida no MP4 e fiel à prévia", async ({ page }) => {
  test.setTimeout(240_000);
  await open(page);
  const texts: StudioText[] = [
    T({ id: "d", text: "OFERTA RELÂMPAGO", font: "bebas", weight: 400, y: 0.2, size: 0.12, startS: 0, endS: 4, animIn: "rise", animOut: "none", animS: 0.5, color: "#ffffff", shadow: false, stroke: null }),
    T({ id: "e", text: "Conteúdo à vista", font: "inter", weight: 900, y: 0.5, size: 0.08, startS: 0.5, endS: 3.5, animIn: "pop", animOut: "fade", animS: 0.4, color: "#fde047", box: { color: "#000000", opacity: 0.6 }, shadow: false }),
    T({ id: "f", text: "Promoção válida até domingo", font: "inter", weight: 400, y: 0.8, size: 0.05, startS: 1, endS: 4, animIn: "fade", animOut: "fade", animS: 0.5, color: "#ffffff", shadow: true }),
  ];
  const mp4 = await renderMp4(page, cfg(texts), "studio-text-fonts.mp4", 1920);
  const rows: string[] = [`exportação 1080×1920: ${mp4.ms} ms`];
  await compare(page, texts, [6 / FPS, 18 / FPS, 33 / FPS, 60 / FPS, 99 / FPS], mp4.f, "studio-text-fonts", rows);
  const loaded = await page.evaluate(() => [document.fonts.check('400 40px "Bebas Neue"', "OFERTA"), document.fonts.check('900 40px "Inter"', "Conteúdo"), document.fonts.check('400 40px "Inter"', "Promoção")]);
  rows.push(`fontes carregadas (Bebas 400, Inter 900, Inter 400): ${loaded.join(", ")}`);
  expect(loaded).toEqual([true, true, true]);
  const fr = frameAt(mp4.f, 2);
  const pv = png(path.join(OUT, "studio-text-fonts-preview-2.00.png"));
  for (const [k, x] of texts.entries()) {
    const px = x.size * Math.min(W, H);
    const wd = await page.evaluate(([s, f, fb]) => (window as unknown as RFWin).rf.textWidths(s, f, fb), [x.text, textFont(x, px), `${x.weight} ${px}px sans-serif`] as const);
    // largura medida pela dispersão horizontal da tinta (independe de limiar; a tarja de "e" não a distorce)
    const im = moments(fr, BANDS[k]![1], BANDS[k]![2])!;
    const ip = moments(pv, BANDS[k]![1], BANDS[k]![2])!;
    const diff = Math.abs(wd.real - wd.fallback) / wd.real;
    rows.push(`${x.font} ${x.weight}: avanço real=${wd.real.toFixed(1)} px, genérica=${wd.fallback.toFixed(1)} px (${(diff * 100).toFixed(1)}%); dispersão horizontal prévia=${ip.dx.toFixed(2)} px, MP4=${im.dx.toFixed(2)} px`);
    expect(Math.abs(im.dx - ip.dx)).toBeLessThanOrEqual(1);
  }
  writeFileSync(path.join(OUT, "studio-text-fonts.txt"), rows.join("\n") + "\n");
  // Bebas é estreita: com a fonte genérica a largura seria muito diferente (prova de que a fonte certa foi usada).
  const b = texts[0]!;
  const bw = await page.evaluate(([s, f, fb]) => (window as unknown as RFWin).rf.textWidths(s, f, fb), [b.text, textFont(b, b.size * W), `400 ${b.size * W}px sans-serif`] as const);
  expect(Math.abs(bw.real - bw.fallback) / bw.real).toBeGreaterThan(0.15);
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
