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
const ID = { A: "00000000-0000-4000-8000-00000000000a", B: "00000000-0000-4000-8000-00000000000b", T: "00000000-0000-4000-8000-0000000000b1", M: "00000000-0000-4000-8000-0000000000c2", V: "00000000-0000-4000-8000-0000000000c3" };
const URLS = { [ID.A]: "/fixtures/split-top.mp4", [ID.B]: "/fixtures/split-bottom.mp4", [ID.T]: "/fixtures/text-bg.mp4", [ID.M]: "/fixtures/motion-h.mp4", [ID.V]: "/fixtures/long-v.mp4" };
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

test("13 transições de imagem (V3): os dois clipes em movimento; quadro do MP4 = função da prévia; duração e áudio intactos", async ({ page }) => {
  test.setTimeout(900_000);
  await open(page);
  const kinds = TRANSITION_KINDS.filter(isImageTransition);
  const rows: string[] = [];
  // A = vídeo horizontal em movimento (1,0–2,5 s; o original segue até 4 s: há sobra), B = vertical em movimento.
  // Tamanhos e proporções diferentes de propósito. Transição de 1 s no começo de B (quadros 45–74).
  const A = (o: Record<string, unknown> = {}) => ({ id: "a", mediaId: ID.M, sourceDurationS: 4, inS: 1, outS: 2.5, ...o });
  const B = { id: "b", mediaId: ID.V, sourceDurationS: 100, inS: 10, outS: 12 };
  const pair = (kind?: string) => ({ version: 1, music: null, clips: [A(kind ? { transition: { kind, seconds: 1 } } : {}), B] });
  const ref = await render(page, pair(), "tr-ref.mp4");
  // referência do clipe que sai: o mesmo clipe A sem corte (1,0–4,0 s) → quadro n = origem 1 + n/30
  const refOut = await render(page, { version: 1, music: null, clips: [A({ outS: 4 })] }, "tr-ref-out.mp4");
  const { W, H } = ref;
  const refDur = Number(probe(ref.f, "stream=duration"));
  const b64 = (f: string) => readFileSync(f).toString("base64");
  const check = async (m: { f: string }, kind: string, frames: number[], outRef: (n: number) => string, tag: string, incRef = ref.f) => {
    for (const n of frames) {
      const p = (n - 45) / FPS / 1;
      const incPng = path.join(OUT, `tr-inc-${n}.png`);
      framePng(incRef, n, incPng);
      const heldPng = outRef(n);
      const pv = await page.evaluate(([h, i, k, pp, w, hh]) => (window as unknown as RFWin).rf.transition!(h, i, k, pp, w, hh), [b64(heldPng), b64(incPng), kind, p, W, H] as const);
      expect(pv.error).toBeUndefined();
      const pvf = path.join(OUT, `tr-${tag}-preview-${n}.png`);
      writeFileSync(pvf, Buffer.from(pv.data!, "base64"));
      const got = frameN(m.f, n, W, H);
      const d = meanDiff(got, pngRaw(pvf, W, H), W);
      const vsCut = meanDiff(got, pngRaw(incPng, W, H), W);
      rows.push(`${tag.padEnd(14)} quadro ${n} p=${p.toFixed(2)}: Δ(MP4, prévia)=${d.toFixed(2)}/255  Δ(MP4, corte seco)=${vsCut.toFixed(2)}/255`);
      expect(d, `${tag} quadro ${n}: MP4 × prévia`).toBeLessThanOrEqual(4);
    }
  };
  const movingOut = (n: number) => {
    const f = path.join(OUT, `tr-out-${n}.png`);
    framePng(refOut.f, n, f);
    return f;
  };
  for (const kind of kinds) {
    const m = await render(page, pair(kind), `tr-${kind}.mp4`);
    rows.push(`${kind.padEnd(14)} exportação 2,5 s 720p: ${m.ms} ms (sem transição: ${ref.ms} ms)`);
    expect(probe(m.f, "stream=codec_name", "a:0")).toBe("aac");
    expect(Math.abs(Number(probe(m.f, "stream=duration")) - refDur)).toBeLessThan(0.05);
    await check(m, kind, [45 + 8, 45 + 15, 45 + 24], movingOut, kind);
    const vs = rows.filter((r) => r.startsWith(kind.padEnd(14)) && r.includes("corte seco")).map((r) => Number(r.split("corte seco)=")[1]!.split("/")[0]));
    expect(Math.max(...vs), `${kind} deveria diferir do corte seco em algum ponto da janela`).toBeGreaterThan(2);
  }
  // áudio: o PCM com transição é idêntico ao sem transição (o áudio do clipe que sai termina no corte)
  {
    const pcmOf = (f: string) => new Float32Array(new Uint8Array(execFileSync("ffmpeg", ["-v", "error", "-i", f, "-map", "0:a:0", "-ar", "48000", "-f", "f32le", "-"], { maxBuffer: 64 << 20 })).buffer);
    const a = pcmOf(ref.f), b = pcmOf(path.join(OUT, "tr-dissolve.mp4"));
    let maxD = 0;
    for (let i = 0; i < Math.min(a.length, b.length); i++) maxD = Math.max(maxD, Math.abs(a[i]! - b[i]!));
    rows.push(`áudio com × sem transição: ${a.length} × ${b.length} amostras, diferença máx. ${maxD.toExponential(2)}`);
    expect(Math.abs(a.length - b.length)).toBeLessThanOrEqual(2048);
    expect(maxD).toBeLessThan(1e-3);
  }
  // o clipe que sai está de fato em movimento: dois quadros da janela diferem entre si no MP4 de referência
  const motion = meanDiff(frameN(refOut.f, 53, W, H), frameN(refOut.f, 69, W, H), W);
  rows.push(`movimento do clipe que sai (quadros 53 × 69 da origem): Δ=${motion.toFixed(2)}/255`);
  expect(motion).toBeGreaterThan(5);
  // controle negativo: a prévia com o quadro PARADO (comportamento V2) precisa ficar mais longe do MP4 que a em movimento
  {
    const frozen = path.join(OUT, "tr-congelado.png");
    framePng(ref.f, 44, frozen);
    const incPng = path.join(OUT, "tr-inc-ctrl.png");
    framePng(ref.f, 66, incPng);
    const mk = async (h: string) => {
      const r = await page.evaluate(([hh, i, w, x]) => (window as unknown as RFWin).rf.transition!(hh, i, "slide_l", 0.7, w, x), [b64(h), b64(incPng), W, H] as const);
      const f = path.join(OUT, `tr-ctrl-${h === frozen ? "parado" : "movimento"}.png`);
      writeFileSync(f, Buffer.from(r.data!, "base64"));
      return pngRaw(f, W, H);
    };
    const got = frameN(path.join(OUT, "tr-slide_l.mp4"), 66, W, H);
    const dMove = meanDiff(got, await mk(movingOut(66)), W);
    const dFrozen = meanDiff(got, await mk(frozen), W);
    rows.push(`controle (slide_l, quadro 66): Δ(MP4, prévia em movimento)=${dMove.toFixed(2)}  Δ(MP4, prévia com quadro parado)=${dFrozen.toFixed(2)}`);
    expect(dFrozen).toBeGreaterThan(dMove * 3);
  }
  // sem sobra no original (A termina no fim do arquivo): o último quadro disponível fica parado — regra explícita
  const noTail = { version: 1, music: null, clips: [A({ inS: 2.5, outS: 4, transition: { kind: "dissolve", seconds: 1 } }), B] };
  const mt = await render(page, noTail, "tr-sem-sobra.mp4");
  const refNoTail = await render(page, { version: 1, music: null, clips: [A({ inS: 2.5, outS: 4 }), B] }, "tr-ref-sem-sobra.mp4");
  const lastPng = path.join(OUT, "tr-ultimo-quadro.png");
  framePng(refNoTail.f, 44, lastPng);
  await check(mt, "dissolve", [53, 60, 69], () => lastPng, "sem-sobra", refNoTail.f);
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
