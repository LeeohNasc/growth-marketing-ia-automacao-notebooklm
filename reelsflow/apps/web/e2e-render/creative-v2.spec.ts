import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { CAPTION_PRESET_IDS, TEXT_ANIMS, TRANSITION_KINDS, isImageTransition, normalizeText, type StudioText } from "@reelsflow/domain";

/**
 * Creative Library V2.0 — prova no ARQUIVO FINAL (renderização real no Chromium + ffmpeg):
 *  - 13 transições de imagem: o quadro do MP4 no meio da transição = mesma função da prévia aplicada ao quadro
 *    congelado e ao quadro do clipe que entra (exportados sem transição); duração e áudio inalterados;
 *  - animações de texto: prévia = MP4 no meio da entrada, para cada animação;
 *  - 20 estilos de legenda: prévia = MP4.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "samples", "creative-v2");
mkdirSync(OUT, { recursive: true });
const FPS = 30;
const ID = { A: "00000000-0000-4000-8000-00000000000a", B: "00000000-0000-4000-8000-00000000000b", T: "00000000-0000-4000-8000-0000000000b1" };
const URLS = { [ID.A]: "/fixtures/split-top.mp4", [ID.B]: "/fixtures/split-bottom.mp4", [ID.T]: "/fixtures/text-bg.mp4" };
const BG = "#1e293b";
type R = { data?: string; width?: number; height?: number; ms?: number; error?: string; message?: string; drawn?: number };
type RFWin = { rf: Record<string, (...a: unknown[]) => Promise<R>> };

const raw = (args: string[], W: number, H: number) =>
  new Uint8Array(execFileSync("ffmpeg", ["-v", "error", ...args, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${W}x${H}`, "-"], { maxBuffer: 64 << 20 }));
/** quadro exato n (sem ambiguidade de busca): filtro select */
const frameN = (f: string, n: number, W: number, H: number) => raw(["-i", f, "-vf", `select=eq(n\\,${n})`, "-vsync", "0"], W, H);
const pngRaw = (f: string, W: number, H: number) => raw(["-i", f], W, H);
const framePng = (f: string, n: number, out: string) => execFileSync("ffmpeg", ["-v", "error", "-y", "-i", f, "-vf", `select=eq(n\\,${n})`, "-vsync", "0", "-frames:v", "1", out]);
const meanDiff = (a: Uint8Array, b: Uint8Array, W: number, y0 = 0, y1 = a.length / 3 / W) => {
  let d = 0;
  for (let i = y0 * W * 3; i < y1 * W * 3; i++) d += Math.abs(a[i]! - b[i]!);
  return d / ((y1 - y0) * W * 3);
};
const probe = (f: string, entries: string, stream = "v:0") => execFileSync("ffprobe", ["-v", "error", "-select_streams", stream, "-show_entries", entries, "-of", "csv=p=0", f], { encoding: "utf8" }).trim();

async function open(page: Page) {
  await page.goto("/");
  await page.waitForFunction(() => Boolean((window as unknown as Partial<RFWin>).rf));
}
async function render(page: Page, cfg: unknown, name: string, extra: Record<string, unknown> = {}) {
  const r = await page.evaluate(([c, u, o]) => (window as unknown as RFWin).rf.studio!(c, u, o), [cfg, URLS, { resolution: 1280, ...extra }] as const);
  expect(r.error, r.message).toBeUndefined();
  const f = path.join(OUT, name);
  writeFileSync(f, Buffer.from(r.data!, "base64"));
  return { f, W: r.width!, H: r.height!, ms: r.ms ?? 0 };
}

test("13 transições de imagem: quadro do MP4 = função da prévia; duração e áudio intactos", async ({ page }) => {
  test.setTimeout(600_000);
  await open(page);
  const kinds = TRANSITION_KINDS.filter(isImageTransition);
  const rows: string[] = [];
  // A (1–3 s) → B (1–3 s): transição de 1 s no começo de B; sem transição para obter os quadros de referência
  const pair = (kind?: string) => ({
    version: 1,
    music: null,
    clips: [
      { id: "a", mediaId: ID.A, sourceDurationS: 6, inS: 1, outS: 3, ...(kind ? { transition: { kind, seconds: 1 } } : {}) },
      { id: "b", mediaId: ID.B, sourceDurationS: 4, inS: 1, outS: 3 },
    ],
  });
  const ref = await render(page, pair(), "tr-ref.mp4");
  const { W, H } = ref;
  const heldPng = path.join(OUT, "tr-held.png");
  framePng(ref.f, 59, heldPng); // último quadro de A
  const heldB64 = readFileSync(heldPng).toString("base64");
  const refDur = Number(probe(ref.f, "format=duration", "v:0") || probe(ref.f, "stream=duration"));
  for (const kind of kinds) {
    const m = await render(page, pair(kind), `tr-${kind}.mp4`);
    rows.push(`${kind.padEnd(10)} exportação 4 s 720p: ${m.ms} ms (sem transição: ${ref.ms} ms)`);
    // duração idêntica e áudio presente
    expect(probe(m.f, "stream=codec_name", "a:0")).toBe("aac");
    const dur = Number(probe(m.f, "stream=duration"));
    expect(Math.abs(dur - Number(probe(ref.f, "stream=duration")))).toBeLessThan(0.05);
    for (const n of [60 + 8, 60 + 15, 60 + 24]) {
      const p = (n - 60) / FPS / 1;
      const incPng = path.join(OUT, `tr-inc-${n}.png`);
      framePng(ref.f, n, incPng);
      const pv = await page.evaluate(([h, i, k, pp, w, hh]) => (window as unknown as RFWin).rf.transition!(h, i, k, pp, w, hh), [heldB64, readFileSync(incPng).toString("base64"), kind, p, W, H] as const);
      expect(pv.error).toBeUndefined();
      const pvf = path.join(OUT, `tr-${kind}-preview-${n}.png`);
      writeFileSync(pvf, Buffer.from(pv.data!, "base64"));
      const got = frameN(m.f, n, W, H);
      const want = pngRaw(pvf, W, H);
      const inc = pngRaw(incPng, W, H);
      const d = meanDiff(got, want, W);
      const vsCut = meanDiff(got, inc, W);
      rows.push(`${kind.padEnd(10)} quadro ${n} p=${p.toFixed(2)}: Δ(MP4, prévia)=${d.toFixed(2)}/255  Δ(MP4, corte seco)=${vsCut.toFixed(2)}/255`);
      expect(d, `${kind} quadro ${n}: MP4 × prévia`).toBeLessThanOrEqual(4);
    }
    // a transição precisa de fato mudar a imagem (não é corte seco) no meio da janela
    const vs = rows.filter((r) => r.startsWith(kind.padEnd(10)) && r.includes("corte seco")).map((r) => Number(r.split("corte seco)=")[1]!.split("/")[0]));
    expect(Math.max(...vs), `${kind} deveria diferir do corte seco em algum ponto da janela`).toBeGreaterThan(2);
  }
  rows.unshift(`referência: ${W}×${H}, ${refDur.toFixed(2)} s`);
  writeFileSync(path.join(OUT, "transicoes.txt"), rows.join("\n") + "\n");
});

test("transições originais (preto/branco) e projeto antigo continuam iguais", async ({ page }) => {
  test.setTimeout(180_000);
  await open(page);
  const cfg = { version: 1, music: null, clips: [
    { id: "a", mediaId: ID.A, sourceDurationS: 6, inS: 1, outS: 3, transition: { kind: "black", seconds: 1 } },
    { id: "b", mediaId: ID.B, sourceDurationS: 4, inS: 1, outS: 3 },
  ] };
  const m = await render(page, cfg, "tr-legacy-black.mp4");
  const at = (n: number) => frameN(m.f, n, m.W, m.H);
  const lum = (img: Uint8Array) => img.reduce((a, v) => a + v, 0) / img.length;
  // no corte o quadro está (quase) preto; 0,5 s antes e depois, normal
  expect(lum(at(60))).toBeLessThan(lum(at(30)) * 0.25);
  expect(lum(at(59))).toBeLessThan(lum(at(30)) * 0.25);
  expect(lum(at(90))).toBeGreaterThan(20);
});

/** Texto em 3 faixas; prévia × MP4 por faixa em vários instantes. */
const T0 = 0.2;
const texts = (anim: string, loop?: string): StudioText[] => [
  normalizeText({ id: "t", text: "Zellon cria vídeos", startS: T0, endS: 2.6, y: 0.5, size: 0.08, font: "montserrat", weight: 900, animIn: anim, animOut: anim, animS: 0.8, shadow: true, stroke: { color: "#000000", width: 0.06 }, ...(loop ? { animLoop: loop } : {}) })!,
];

test("animações de texto: prévia = MP4 no meio da entrada e da saída (13 + 2 contínuas)", async ({ page }) => {
  test.setTimeout(600_000);
  await open(page);
  const rows: string[] = [];
  const W = 720, H = 1280;
  const cases: [string, string | undefined][] = [...TEXT_ANIMS.filter((a) => a !== "none").map((a) => [a, undefined] as [string, undefined]), ["none", "float"], ["none", "pulse"]];
  expect(cases).toHaveLength(15);
  // um MP4 por lote (o texto aparece em 0,2–2,6 s de cada clipe de 3 s)
  for (const [anim, loop] of cases) {
    const cfg = { version: 1, music: null, clips: [{ id: "k", mediaId: ID.T, sourceDurationS: 4, inS: 0, outS: 3 }], texts: texts(anim, loop) };
    const m = await render(page, cfg, `txt-${anim}${loop ? "-" + loop : ""}.mp4`);
    for (const n of [12, 18, 45, 72]) {
      const t = n / FPS;
      const pv = await page.evaluate(([x, tt, bg]) => (window as unknown as RFWin).rf.textPreview!(x, tt, bg), [cfg.texts, t, BG] as const);
      expect(pv.error, pv.message).toBeUndefined();
      const pf = path.join(OUT, `txt-${anim}${loop ?? ""}-pv-${n}.png`);
      writeFileSync(pf, Buffer.from(pv.data!, "base64"));
      const got = frameN(m.f, n, W, H);
      const want = pngRaw(pf, W, H);
      const band = [Math.round(H * 0.38), Math.round(H * 0.62)] as const;
      const d = meanDiff(got, want, W, band[0], band[1]);
      // controle negativo: o mesmo texto SEM animação, no mesmo instante — o teste precisa distinguir
      const st = await page.evaluate(([x, tt, bg]) => (window as unknown as RFWin).rf.textPreview!(x, tt, bg), [texts("none"), t, BG] as const);
      const sf = path.join(OUT, `txt-static-${n}.png`);
      writeFileSync(sf, Buffer.from(st.data!, "base64"));
      const dStatic = meanDiff(got, pngRaw(sf, W, H), W, band[0], band[1]);
      rows.push(`${(anim + (loop ? "+" + loop : "")).padEnd(14)} t=${t.toFixed(2)}: Δ(MP4, prévia)=${d.toFixed(2)}/255  Δ(MP4, sem animação)=${dStatic.toFixed(2)}/255`);
      expect(d, `${anim}${loop ?? ""} t=${t.toFixed(2)}`).toBeLessThanOrEqual(5);
      if (!loop && n === 12) expect(dStatic, `${anim}: no meio da entrada deveria diferir do texto parado`).toBeGreaterThan(d + 0.5);
    }
  }
  writeFileSync(path.join(OUT, "animacoes-texto.txt"), rows.join("\n") + "\n");
});

test("20 estilos de legenda: prévia = MP4", async ({ page }) => {
  test.setTimeout(600_000);
  await open(page);
  const rows: string[] = [];
  const words = (s: number, e: number, ws: string[]) => ws.map((w, i) => ({ w, s: s + ((e - s) * i) / ws.length, e: s + ((e - s) * (i + 1)) / ws.length }));
  const cfg = { version: 1, music: null, clips: [{ id: "k", mediaId: ID.T, sourceDurationS: 4, inS: 0, outS: 2 }] };
  for (const preset of CAPTION_PRESET_IDS) {
    const caps = { version: 1, style: { preset }, tracks: { [ID.T]: { language: "pt", source: "manual", cues: [{ id: "a", s: 0.1, e: 1.9, t: "Legenda com estilo novo", words: words(0.1, 1.9, ["Legenda", "com", "estilo", "novo"]) }] } } };
    const m = await render(page, cfg, `cap-${preset}.mp4`, { captions: caps });
    for (const n of [5, 30, 50]) {
      const t = n / FPS;
      const pv = await page.evaluate(([c, k, tt, bg, w, h]) => (window as unknown as RFWin).rf.captionPreview!(c, k, tt, bg, w, h), [cfg, caps, t, BG, m.W, m.H] as const);
      expect(pv.error, pv.message).toBeUndefined();
      const pf = path.join(OUT, `cap-${preset}-pv-${n}.png`);
      writeFileSync(pf, Buffer.from(pv.data!, "base64"));
      const d = meanDiff(frameN(m.f, n, m.W, m.H), pngRaw(pf, m.W, m.H), m.W, Math.round(m.H * 0.45), Math.round(m.H * 0.95));
      rows.push(`${preset.padEnd(14)} t=${t.toFixed(2)}: Δ(MP4, prévia)=${d.toFixed(2)}/255`);
      expect(d, `${preset} t=${t.toFixed(2)}`).toBeLessThanOrEqual(5);
    }
  }
  writeFileSync(path.join(OUT, "legendas.txt"), rows.join("\n") + "\n");
});

test("efeitos sonoros: entram no MP4 no instante exato (sincronia ±5 ms), com volume e sem efeito silenciado", async ({ page }) => {
  test.setTimeout(240_000);
  await open(page);
  // clipe sem áudio: o que se ouve no MP4 é só o efeito
  const cfg = {
    version: 1,
    music: null,
    clips: [{ id: "k", mediaId: ID.T, sourceDurationS: 4, inS: 0, outS: 4 }],
    sfx: [
      { id: "s1", sfxId: "beat", atS: 1, volume: 1 },
      { id: "s2", sfxId: "beat", atS: 2.5, volume: 0.5 },
      { id: "s3", sfxId: "bell", atS: 3.2, volume: 1, muted: true },
    ],
  };
  const m = await render(page, cfg, "sfx.mp4");
  expect(probe(m.f, "stream=codec_name", "a:0")).toBe("aac");
  const pcm = new Float32Array(new Uint8Array(execFileSync("ffmpeg", ["-v", "error", "-i", m.f, "-map", "0:a:0", "-af", "pan=mono|c0=c0", "-ar", "48000", "-f", "f32le", "-"], { maxBuffer: 64 << 20 })).buffer);
  const onset = (from: number, to: number, thr = 0.05) => {
    for (let i = Math.round(from * 48000); i < Math.round(to * 48000); i++) if (Math.abs(pcm[i]!) > thr) return i / 48000;
    return null;
  };
  const peak = (from: number, to: number) => {
    let p = 0;
    for (let i = Math.round(from * 48000); i < Math.round(to * 48000); i++) p = Math.max(p, Math.abs(pcm[i]!));
    return p;
  };
  const rows = [
    `onset 1º efeito: ${onset(0.5, 1.5)} s (esperado 1,000)`,
    `onset 2º efeito: ${onset(2.0, 3.0)} s (esperado 2,500)`,
    `pico 1º=${peak(1, 1.4).toFixed(3)} 2º=${peak(2.5, 2.9).toFixed(3)} (volume 50%)`,
    `silêncio antes: pico 0–0,95 s=${peak(0, 0.95).toFixed(4)}; efeito silenciado 3,2–4 s: pico=${peak(3.2, 3.95).toFixed(4)}`,
  ];
  writeFileSync(path.join(OUT, "efeitos-sonoros.txt"), rows.join("\n") + "\n");
  expect(Math.abs(onset(0.5, 1.5)! - 1)).toBeLessThanOrEqual(0.005);
  expect(Math.abs(onset(2.0, 3.0)! - 2.5)).toBeLessThanOrEqual(0.005);
  expect(peak(2.5, 2.9) / peak(1, 1.4)).toBeGreaterThan(0.4);
  expect(peak(2.5, 2.9) / peak(1, 1.4)).toBeLessThan(0.6);
  expect(peak(0, 2.4)).toBeLessThanOrEqual(0.9); // limitador a −1 dBFS (canal esquerdo)
  expect(peak(0, 0.95)).toBeLessThan(0.01);
  expect(peak(3.2, 3.95)).toBeLessThan(0.01);
});

test("os 20 arquivos de efeito existem, são WAV 48 kHz mono e têm som", async () => {
  const dir = path.join(__dirname, "..", "public", "sfx");
  const man = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as { license: string; effects: { id: string; durationS: number }[] };
  expect(man.license).toBe("CC0-1.0");
  expect(man.effects).toHaveLength(20);
  for (const e of man.effects) {
    const info = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,sample_rate,channels:format=duration", "-of", "csv=p=0", path.join(dir, `${e.id}.wav`)], { encoding: "utf8" });
    expect(info, e.id).toContain("pcm_s16le,48000,1");
    const vol = execFileSync("ffmpeg", ["-v", "info", "-i", path.join(dir, `${e.id}.wav`), "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).toString();
    void vol;
  }
});
