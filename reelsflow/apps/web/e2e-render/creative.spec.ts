import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import {
  ADJUST_RANGE,
  FILTER_IDS,
  NEUTRAL_ADJUST,
  STUDIO_FONTS,
  applyColorLut,
  buildColorLut,
  splitRects,
  textFont,
  type CardContent,
  type CardLayout,
  type ClipColor,
  type ColorAdjustKey,
  type StudioFontId,
} from "@reelsflow/domain";

/**
 * Creative Library V1.0 — prova no ARQUIVO FINAL (renderização real no Chromium + ffmpeg), não só na prévia:
 *  - os 30 filtros e os 12 ajustes de cor saem no MP4 iguais à função do domínio (a mesma da prévia);
 *  - vinheta, grão e nitidez aparecem no MP4;
 *  - as 10 fontes novas carregam, entram no MP4 com a mesma largura da prévia e não caem na fonte genérica;
 *  - Tela Dividida: cor só na metade escolhida; Card: cor só na mídia e fonte da manchete no arquivo.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "..", "test-results", "creative-samples");
mkdirSync(OUT, { recursive: true });
const ID = { A: "00000000-0000-4000-8000-00000000000a", B: "00000000-0000-4000-8000-00000000000b" };
const URLS = { [ID.A]: "/fixtures/split-top.mp4", [ID.B]: "/fixtures/split-bottom.mp4" };
const DUR = { A: 6, B: 4 };
const TOL = 10;
type R = { data?: string; width?: number; height?: number; ms?: number; error?: string; message?: string };
type RFWin = { rf: Record<string, (...a: unknown[]) => Promise<R & Record<string, unknown>>> };

const C = (preset: ClipColor["preset"], adjust: Partial<Record<ColorAdjustKey, number>> = {}, intensity = 1): ClipColor => ({ preset, intensity, adjust: { ...NEUTRAL_ADJUST, ...adjust } });

/** Quadro (ou PNG) inteiro em RGB24. */
function rgb(f: string, t: number | null, w: number, h: number): Uint8Array {
  const pre = t === null ? [] : ["-ss", String(t)];
  return new Uint8Array(execFileSync("ffmpeg", ["-v", "error", ...pre, "-i", f, "-frames:v", "1", "-s", `${w}x${h}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 64 << 20 }));
}
function avg(img: Uint8Array, w: number, x: number, y: number, r = 8): [number, number, number] {
  const s = [0, 0, 0];
  let n = 0;
  for (let j = y - r; j < y + r; j++)
    for (let i = x - r; i < x + r; i++) {
      const k = (j * w + i) * 3;
      for (let c = 0; c < 3; c++) s[c]! += img[k + c]!;
      n++;
    }
  return s.map((v) => Math.round(v / n)) as [number, number, number];
}
function std(img: Uint8Array, w: number, x: number, y: number, r = 16): number {
  const v: number[] = [];
  for (let j = y - r; j < y + r; j++) for (let i = x - r; i < x + r; i++) v.push(img[(j * w + i) * 3 + 1]!);
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length);
}
const expected = (ref: [number, number, number], color: ClipColor): [number, number, number] => {
  const d = new Uint8ClampedArray([...ref, 255]);
  // efeitos espaciais (grão/vinheta/nitidez) ficam fora: comparamos a média de uma área lisa no centro
  const lut = buildColorLut(color);
  if (lut) applyColorLut(d, 1, { ...lut, grain: undefined, vignette: undefined, sharp: undefined });
  return [d[0]!, d[1]!, d[2]!];
};
const dmax = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));

async function open(page: Page) {
  await page.goto("/");
  await page.waitForFunction(() => Boolean((window as unknown as Partial<RFWin>).rf));
}
async function studio(page: Page, cfg: unknown, name: string): Promise<{ f: string; w: number; h: number; ms: number }> {
  const r = await page.evaluate(([c, u]) => (window as unknown as RFWin).rf.studio!(c, u, { resolution: 1280 }), [cfg, URLS] as const);
  expect(r.error, r.message).toBeUndefined();
  const f = path.join(OUT, name);
  writeFileSync(f, Buffer.from(r.data!, "base64"));
  return { f, w: r.width!, h: r.height!, ms: r.ms ?? 0 };
}

/** Uma faixa de 1 s por cor e por fonte (A e B), mais as referências sem cor. */
async function colorRun(page: Page, colors: Record<string, ClipColor>, name: string, rows: string[]) {
  const names = Object.keys(colors);
  const clips: unknown[] = [
    { id: "ra", mediaId: ID.A, sourceDurationS: DUR.A, inS: 1, outS: 2 },
    { id: "rb", mediaId: ID.B, sourceDurationS: DUR.B, inS: 1, outS: 2 },
  ];
  for (const n of names) {
    clips.push({ id: `a-${n}`, mediaId: ID.A, sourceDurationS: DUR.A, inS: 1, outS: 2, color: colors[n] });
    clips.push({ id: `b-${n}`, mediaId: ID.B, sourceDurationS: DUR.B, inS: 1, outS: 2, color: colors[n] });
  }
  const m = await studio(page, { version: 1, clips, music: null }, name);
  const [x, y] = [m.w / 2, m.h / 2];
  const refA = avg(rgb(m.f, 0.5, m.w, m.h), m.w, x, y);
  const refB = avg(rgb(m.f, 1.5, m.w, m.h), m.w, x, y);
  rows.push(`${name}: ${names.length} cores em ${m.ms} ms (720×1280)`);
  names.forEach((n, i) => {
    for (const [k, ref, at] of [["A", refA, 2.5 + i * 2], ["B", refB, 3.5 + i * 2]] as const) {
      const got = avg(rgb(m.f, at, m.w, m.h), m.w, x, y);
      const want = expected(ref, colors[n]!);
      const d = dmax(got, want);
      rows.push(`${n.padEnd(14)} ${k} ref=${ref} esperado=${want} exportado=${got} Δmax=${d}`);
      expect(d, `${n}/${k}: esperado ${want}, exportado ${got}`).toBeLessThanOrEqual(TOL);
    }
  });
}

test("30 filtros: cada um sai no MP4 igual à função do domínio (prévia = arquivo)", async ({ page }) => {
  test.setTimeout(480_000);
  await open(page);
  const rows: string[] = [];
  const half = Math.ceil(FILTER_IDS.length / 2);
  for (const [k, ids] of [FILTER_IDS.slice(0, half), FILTER_IDS.slice(half)].entries()) {
    await colorRun(page, Object.fromEntries(ids.map((id) => [id, C(id)])), `filtros-${k + 1}.mp4`, rows);
  }
  // intensidade parcial também é exportada
  await colorRun(page, { "teal_orange-40%": C("teal_orange", {}, 0.4), "golden-70%": C("golden", {}, 0.7) }, "filtros-intensidade.mp4", rows);
  writeFileSync(path.join(OUT, "filtros.txt"), rows.join("\n") + "\n");
});

test("15 ajustes: os 12 de cor batem com o domínio; vinheta, grão e nitidez aparecem no MP4", async ({ page }) => {
  test.setTimeout(300_000);
  await open(page);
  const rows: string[] = [];
  const colorKeys: ColorAdjustKey[] = ["exposure", "brightness", "contrast", "saturation", "temperature", "tint", "vibrance", "highlights", "shadows", "whites", "blacks", "fade"];
  await colorRun(page, Object.fromEntries(colorKeys.map((k) => [k, C("none", { [k]: ADJUST_RANGE[k][1] * 0.6 })])), "ajustes-cor.mp4", rows);
  for (const k of colorKeys.filter((x) => x !== "fade" && x !== "blacks")) {
    await colorRun(page, { [`${k}-neg`]: C("none", { [k]: -0.6 }) }, `ajuste-${k}-neg.mp4`, rows);
  }

  // Efeitos espaciais: vídeo A (vermelho com quadrado branco no canto superior esquerdo).
  const seg = (id: string, color?: ClipColor) => ({ id, mediaId: ID.A, sourceDurationS: DUR.A, inS: 1, outS: 2, ...(color ? { color } : {}) });
  const m = await studio(page, { version: 1, clips: [seg("p"), seg("v", C("none", { vignette: 1 })), seg("g", C("none", { grain: 1 })), { ...seg("s", C("none", { sharpness: 1 })), mediaId: ID.B, sourceDurationS: DUR.B }, { ...seg("sp"), mediaId: ID.B, sourceDurationS: DUR.B }], music: null }, "ajustes-efeitos.mp4");
  const [plain, vig, grain, sharp, plainB] = [0.5, 1.5, 2.5, 3.5, 4.5].map((t) => rgb(m.f, t, m.w, m.h));
  const cx = m.w / 2;
  const cy = m.h / 2;
  // vinheta: canto inferior direito escurece, centro não
  const cornerP = avg(plain!, m.w, m.w - 20, m.h - 20);
  const cornerV = avg(vig!, m.w, m.w - 20, m.h - 20);
  rows.push(`vinheta: canto sem=${cornerP} com=${cornerV}; centro sem=${avg(plain!, m.w, cx, cy)} com=${avg(vig!, m.w, cx, cy)}`);
  expect(cornerV[0]).toBeLessThan(cornerP[0] * 0.5);
  expect(dmax(avg(vig!, m.w, cx, cy), avg(plain!, m.w, cx, cy))).toBeLessThanOrEqual(4);
  // grão: textura numa área lisa
  rows.push(`grão: desvio-padrão sem=${std(plain!, m.w, cx, cy).toFixed(2)} com=${std(grain!, m.w, cx, cy).toFixed(2)}`);
  expect(std(grain!, m.w, cx, cy)).toBeGreaterThan(std(plain!, m.w, cx, cy) + 3);
  // nitidez: vídeo B (azul com quadrado branco 1/6 × 1/6 no canto superior esquerdo, inteiro no 9:16):
  // a borda vertical do quadrado ganha sobressinal (pixel azul vizinho mais escuro / branco mais claro)
  const edge = (img: Uint8Array) => {
    const y = Math.round(m.h / 12);
    const xe = Math.round(m.w / 6);
    let lo = 255, hi = 0;
    for (let x = xe - 6; x < xe + 6; x++) {
      const g = img[(y * m.w + x) * 3 + 1]!;
      lo = Math.min(lo, g);
      hi = Math.max(hi, g);
    }
    return { lo, hi, outside: img[(y * m.w + xe + 12) * 3 + 1]! };
  };
  const eP = edge(plainB!);
  const eS = edge(sharp!);
  rows.push(`nitidez (canal G na borda): sem=${JSON.stringify(eP)} com=${JSON.stringify(eS)}`);
  expect(eS.hi - eS.lo).toBeGreaterThan(eP.hi - eP.lo);
  expect(eS.lo).toBeLessThan(eP.lo);
  writeFileSync(path.join(OUT, "ajustes.txt"), rows.join("\n") + "\n");
});

const NEW_FONTS: StudioFontId[] = ["poppins", "nunito", "oswald", "archivo_black", "bungee", "bangers", "crimson", "caveat", "great_vibes", "pacifico"];
const SAMPLE = "Ação já! Ótimo é você";

test("10 fontes novas: carregam, não caem na genérica e entram no MP4 com a largura da prévia", async ({ page }) => {
  test.setTimeout(300_000);
  await open(page);
  const rows: string[] = [];
  const W = 720;
  const H = 1280;
  const texts = NEW_FONTS.map((font, i) => ({
    id: `t${i}`, text: SAMPLE, startS: i * 0.5, endS: i * 0.5 + 0.5, x: 0.5, y: 0.5, size: 0.07, maxWidth: 0.95,
    font, weight: STUDIO_FONTS[font].weights[0], color: "#ffffff", align: "center", anim: "none",
  }));
  const clip = { id: "c", mediaId: ID.B, sourceDurationS: DUR.B, inS: 0, outS: 4 };
  const extra = { id: "c2", mediaId: ID.B, sourceDurationS: DUR.B, inS: 0, outS: 1.5 };
  const m = await studio(page, { version: 1, clips: [clip, extra], music: null, texts }, "fontes.mp4");
  expect([m.w, m.h]).toEqual([W, H]);
  const PW = 1080, PH = 1920;
  const inkBox = (img: Uint8Array, w: number, h: number) => {
    let x0 = w, x1 = 0, y0 = h, y1 = 0;
    for (let y = Math.round(h * 0.4); y < Math.round(h * 0.6); y++)
      for (let x = 0; x < w; x++) {
        const k = (y * w + x) * 3;
        if (img[k]! > 200 && img[k + 1]! > 200 && img[k + 2]! > 200) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    return { x0, x1, y0, y1 };
  };
  for (const [i, t] of texts.entries()) {
    const fontPx = t.size * Math.min(PW, PH);
    // 1) a fonte carregada é de fato outra que a reserva do navegador (larguras de 3 amostras)
    const wd = await page.evaluate(([f, fb]) => {
      const ctx = document.createElement("canvas").getContext("2d")!;
      return ["Ação já! Ótimo é você", "iiiillll1111", "WWMMQQ@@"].map((txt) => {
        ctx.font = f;
        const real = ctx.measureText(txt).width;
        ctx.font = fb;
        return Math.abs(real - ctx.measureText(txt).width) / real;
      });
    }, [textFont(t as never, fontPx), `${t.weight} ${fontPx}px "Fonte Inexistente Zellon"`] as const);
    // 2) prévia do editor (mesma função de desenho) = MP4, na mesma escala
    const prev = await page.evaluate(([tx, at]) => (window as unknown as RFWin).rf.textPreview!(tx, at, "#1d4ed8"), [[t], i * 0.5 + 0.25] as const);
    expect(prev.error, prev.message).toBeUndefined();
    const pf = path.join(OUT, `fonte-${t.font}-previa.png`);
    writeFileSync(pf, Buffer.from(prev.data!, "base64"));
    const bp = inkBox(rgb(pf, null, PW, PH), PW, PH);
    const bm = inkBox(rgb(m.f, i * 0.5 + 0.25, PW, PH), PW, PH);
    const d = Math.max(Math.abs(bp.x0 - bm.x0), Math.abs(bp.x1 - bm.x1), Math.abs(bp.y0 - bm.y0), Math.abs(bp.y1 - bm.y1));
    rows.push(`${STUDIO_FONTS[t.font].label.padEnd(14)} ≠ reserva: ${wd.map((v) => (v * 100).toFixed(1) + "%").join(" / ")}; tinta prévia=[${bp.x0},${bp.y0}–${bp.x1},${bp.y1}] MP4=[${bm.x0},${bm.y0}–${bm.x1},${bm.y1}] Δ=${d}px`);
    expect(Math.max(...wd), `${t.font} igual à fonte de reserva do navegador`).toBeGreaterThan(0.05);
    expect(bm.x1 - bm.x0, `${t.font}: sem texto no MP4`).toBeGreaterThan(200);
    expect(d, `${t.font}: prévia × MP4`).toBeLessThanOrEqual(4);
  }
  writeFileSync(path.join(OUT, "fontes.txt"), rows.join("\n") + "\n");
});

test("Tela Dividida: filtro só na metade escolhida, igual à função do domínio", async ({ page }) => {
  test.setTimeout(240_000);
  await open(page);
  const base = { ratio: "50/50", main: "top", audio: { mode: "top" } };
  const run = async (cfg: unknown, name: string) => {
    const r = await page.evaluate(([c]) => (window as unknown as RFWin).rf.split!(c, "/fixtures/split-top.mp4", "/fixtures/split-bottom.mp4"), [cfg] as const);
    expect(r.error, r.message).toBeUndefined();
    const f = path.join(OUT, name);
    writeFileSync(f, Buffer.from(r.data!, "base64"));
    return f;
  };
  const look = C("teal_orange", { contrast: 0.2 });
  const plain = await run(base, "split-sem-cor.mp4");
  const graded = await run({ ...base, top: { color: look } }, "split-cor-superior.mp4");
  const rects = splitRects("50/50");
  const W = 1080, H = 1920;
  const at = (f: string, s: "top" | "bottom") => avg(rgb(f, 1, W, H), W, W / 2, rects[s].y + rects[s].h / 2);
  const refTop = at(plain, "top");
  const want = expected(refTop, look);
  const gotTop = at(graded, "top");
  const rows = [`superior: ref=${refTop} esperado=${want} exportado=${gotTop}`, `inferior: sem cor=${at(plain, "bottom")} com cor na superior=${at(graded, "bottom")}`];
  writeFileSync(path.join(OUT, "split.txt"), rows.join("\n") + "\n");
  expect(dmax(gotTop, want)).toBeLessThanOrEqual(TOL);
  expect(dmax(gotTop, refTop)).toBeGreaterThan(TOL);
  expect(dmax(at(graded, "bottom"), at(plain, "bottom"))).toBeLessThanOrEqual(3);
});

test("Card Editorial: filtro só na mídia (textos intactos) e fonte da manchete no arquivo", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/index.html");
  await page.waitForSelector("body[data-ready='1']", { state: "attached" });
  const content: CardContent = { format: "feed", pageName: "Pipocou", username: "pipocoumemes", headline: "Câmara aprova projeto e votação vira assunto; ação começa já", mediaKind: "image", fit: "cover" };
  const card = (style: unknown) => ({ content, avatar: "/fixtures/avatar.png", media: ["/fixtures/photo1.jpg"], style });
  const img = async (style: unknown, name: string) => {
    const r = await page.evaluate(([c]) => (window as unknown as RFWin).rf.image!(c, "image/png"), [card(style)] as const);
    expect(r.error, r.message).toBeUndefined();
    const f = path.join(OUT, name);
    writeFileSync(f, Buffer.from(r.data!, "base64"));
    return rgb(f, null, 1080, 1350);
  };
  const layout = (await page.evaluate(([c]) => (window as unknown as RFWin).rf.layout!(c), [card({})] as const)) as unknown as CardLayout;
  const look = C("neon");
  const plain = await img({}, "card-sem-filtro.png");
  const graded = await img({ look }, "card-neon.png");
  const fonted = await img({ headlineFont: "bungee" }, "card-fonte-bungee.png");
  const W = 1080;
  // mídia: cada pixel amostrado = função do domínio aplicada ao card sem filtro (PNG sem perdas: Δ ≤ 1)
  let worst = 0;
  const s = layout.slots[0]!;
  for (const [fx, fy] of [[0.3, 0.3], [0.5, 0.5], [0.7, 0.6], [0.2, 0.8]] as const) {
    const x = Math.round(s.x + s.w * fx), y = Math.round(s.y + s.h * fy);
    const k = (y * W + x) * 3;
    const want = expected([plain[k]!, plain[k + 1]!, plain[k + 2]!], look);
    worst = Math.max(worst, dmax([graded[k]!, graded[k + 1]!, graded[k + 2]!], want));
  }
  // textos: a faixa do cabeçalho é idêntica com e sem filtro
  let headerDiff = 0;
  for (let y = Math.round(layout.avatar.y); y < Math.round(s.y) - 2; y++)
    for (let x = 0; x < W; x++) {
      const k = (y * W + x) * 3;
      headerDiff = Math.max(headerDiff, Math.abs(graded[k]! - plain[k]!), Math.abs(graded[k + 1]! - plain[k + 1]!), Math.abs(graded[k + 2]! - plain[k + 2]!));
    }
  // fonte da manchete: a área da manchete muda, a do nome (Inter) não
  const band = (a: Uint8Array, b: Uint8Array, y0: number, y1: number) => {
    let n = 0;
    for (let y = Math.round(y0); y < Math.round(y1); y++) for (let x = 0; x < W; x++) if (Math.abs(a[(y * W + x) * 3]! - b[(y * W + x) * 3]!) > 40) n++;
    return n;
  };
  const head = layout.headline.lines[0]!;
  const headChanged = band(plain, fonted, head.y - layout.headline.lineHeight * 0.8, head.y + 10);
  const nameChanged = band(plain, fonted, layout.name.y - 40, layout.name.y + 6);
  const rows = [`mídia: Δmax vs domínio=${worst}`, `cabeçalho com filtro: Δmax=${headerDiff}`, `fonte Bungee: pixels alterados na manchete=${headChanged}, no nome=${nameChanged}`];
  writeFileSync(path.join(OUT, "card.txt"), rows.join("\n") + "\n");
  expect(worst).toBeLessThanOrEqual(1);
  expect(headerDiff).toBe(0);
  expect(headChanged).toBeGreaterThan(500);
  expect(nameChanged).toBe(0);
});
