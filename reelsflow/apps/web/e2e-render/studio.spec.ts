import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

/**
 * Studio (vários clipes) — renderização REAL no Chromium (WebCodecs) com vídeos reais gerados pelo ffmpeg.
 * Confere o arquivo final:
 *  - ffprobe: codec, tamanho, fps, duração, presença de áudio;
 *  - pixel: ordem dos clipes por cor (vermelho = A, azul = B) em cada instante e enquadramento;
 *  - áudio: energia por frequência em cada trecho (440 Hz = A, 880 Hz = B, 660 Hz = música),
 *    para provar ordem, mudo/volume e fade de entrada.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "..", "test-results", "studio-samples");
mkdirSync(OUT, { recursive: true });
const FX = "/fixtures";
const SRC = { A: `${FX}/split-top.mp4`, B: `${FX}/split-bottom.mp4`, M: `${FX}/split-podcast-44k.mp4`, N: `${FX}/split-noaudio.mp4`, P: `${FX}/music.mp3`, Q: `${FX}/music.m4a` };
const ID = {
  A: "00000000-0000-4000-8000-00000000000a",
  B: "00000000-0000-4000-8000-00000000000b",
  M: "00000000-0000-4000-8000-00000000000c",
  N: "00000000-0000-4000-8000-00000000000d",
  P: "00000000-0000-4000-8000-00000000000e",
  Q: "00000000-0000-4000-8000-00000000000f",
};
const DUR = { A: 6, B: 4, M: 5, N: 3, P: 6, Q: 6 };
const save = (name: string, b64: string) => {
  const f = path.join(OUT, name);
  writeFileSync(f, Buffer.from(b64, "base64"));
  return f;
};
type Stream = { codec_type: string; [k: string]: unknown };
const ffprobe = (f: string) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", f]).toString());
function pixel(f: string, t: number, x: number, y: number): [number, number, number] {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", f, "-frames:v", "1", "-vf", `crop=20:20:${x - 10}:${y - 10}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  const sum = [0, 0, 0];
  for (let i = 0; i < raw.length; i += 3) for (let c = 0; c < 3; c++) sum[c]! += raw[i + c]!;
  const n = raw.length / 3;
  return sum.map((v) => Math.round(v / n)) as [number, number, number];
}
/** Energia (dB) numa frequência, no trecho [from, from+len). */
function band(f: string, hz: number, from: number, len: number): number {
  const r = spawnSync("ffmpeg", ["-nostats", "-ss", String(from), "-t", String(len), "-i", f, "-af", `bandpass=f=${hz}:width_type=q:w=30,volumedetect`, "-f", "null", "-"], { encoding: "utf8" });
  return Number(/mean_volume: (-?[\d.]+)/.exec(r.stderr)?.[1] ?? -99);
}
const near = (a: number[], b: number[], tol = 40) => a.every((v, i) => Math.abs(v - b[i]!) <= tol);
const RED = [214, 40, 40], BLUE = [29, 78, 216], WHITE = [235, 235, 235];

type Key = keyof typeof ID;
const clip = (id: string, k: Key, inS: number, outS: number, extra: Record<string, unknown> = {}) => ({ id, mediaId: ID[k], sourceDurationS: DUR[k], inS, outS, ...extra });
type R = { data?: string; durationS?: number; hasAudio?: boolean; width?: number; height?: number; ms?: number; error?: string; message?: string };
type RFWin = { rf: { studio: (...a: unknown[]) => Promise<R> } };
async function render(page: Page, cfg: unknown, keys: Key[], opts: Record<string, unknown> = {}) {
  const urls = Object.fromEntries(keys.map((k) => [ID[k], SRC[k]]));
  return page.evaluate(([c, u, o]) => (window as unknown as RFWin).rf.studio(c, u, o), [cfg, urls, opts] as const);
}

test.describe("Studio — arquivo final", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForFunction(() => Boolean((window as unknown as Partial<RFWin>).rf));
  });

  test("sequência A(1–3) → B(0–2) → A(4–5): ordem, cortes, duração e áudio de cada clipe", async ({ page }) => {
    const cfg = { version: 1, clips: [clip("c1", "A", 1, 3), clip("c2", "B", 0, 2), clip("c3", "A", 4, 5)], music: null };
    const r = await render(page, cfg, ["A", "B"]);
    expect(r.error, r.message).toBeUndefined();
    const f = save("studio-sequencia.mp4", r.data!);
    const info = ffprobe(f);
    const v = (info.streams as Stream[]).find((s) => s.codec_type === "video");
    const a = (info.streams as Stream[]).find((s) => s.codec_type === "audio");
    expect(v).toMatchObject({ codec_name: "h264", width: 1080, height: 1920, pix_fmt: "yuv420p", r_frame_rate: "30/1" });
    expect(a).toMatchObject({ codec_name: "aac", sample_rate: "48000", channels: 2 });
    expect(Number(info.format.duration)).toBeGreaterThan(4.9);
    expect(Number(info.format.duration)).toBeLessThan(5.15);
    expect(near(pixel(f, 1, 540, 960), RED)).toBe(true);
    expect(near(pixel(f, 3, 540, 960), BLUE)).toBe(true);
    expect(near(pixel(f, 4.5, 540, 960), RED)).toBe(true);
    // áudio segue a ordem dos clipes
    expect(band(f, 440, 0.3, 1.4)).toBeGreaterThan(-35);
    expect(band(f, 880, 0.3, 1.4)).toBeLessThan(-45);
    expect(band(f, 880, 2.3, 1.4)).toBeGreaterThan(-35);
    expect(band(f, 440, 2.3, 1.4)).toBeLessThan(-45);
    expect(band(f, 440, 4.2, 0.6)).toBeGreaterThan(-35);
  });

  test("clipe mudo e volume: B mudo fica em silêncio; A a 50% fica ~6 dB mais baixo", async ({ page }) => {
    const full = await render(page, { version: 1, clips: [clip("c1", "A", 0, 2)], music: null }, ["A"]);
    const cfg = { version: 1, clips: [clip("c1", "A", 0, 2, { volume: 0.5 }), clip("c2", "B", 0, 2, { muted: true })], music: null };
    const r = await render(page, cfg, ["A", "B"]);
    expect(r.error, r.message).toBeUndefined();
    const f = save("studio-mudo-volume.mp4", r.data!);
    const ref = save("studio-ref-100.mp4", full.data!);
    const drop = band(ref, 440, 0.3, 1.4) - band(f, 440, 0.3, 1.4);
    expect(drop).toBeGreaterThan(4.5);
    expect(drop).toBeLessThan(7.5);
    expect(band(f, 880, 2.3, 1.4)).toBeLessThan(-45);
  });

  test("música de fundo com fade de entrada sobre clipe sem áudio; termina com o vídeo", async ({ page }) => {
    const cfg = {
      version: 1,
      clips: [clip("c1", "N", 0, 3), clip("c2", "A", 0, 2, { muted: true })],
      music: { mediaId: ID.M, name: "podcast", sourceDurationS: DUR.M, inS: 0, outS: 5, startAtS: 0, volume: 1, fadeInS: 2, fadeOutS: 0 },
    };
    const r = await render(page, cfg, ["N", "A", "M"]);
    expect(r.error, r.message).toBeUndefined();
    expect(r.hasAudio).toBe(true);
    const f = save("studio-musica-fade.mp4", r.data!);
    const early = band(f, 660, 0, 0.4); // ganho 0–20%
    const later = band(f, 660, 3, 1); // ganho 100%
    expect(later).toBeGreaterThan(-35);
    expect(later - early).toBeGreaterThan(10);
    expect(band(f, 440, 3, 1)).toBeLessThan(-45); // A mudo
    expect(Number(ffprobe(f).format.duration)).toBeLessThan(5.15);
  });

  test("enquadramento: deslocar para a esquerda mostra o canto branco da origem; centro não mostra", async ({ page }) => {
    const centered = await render(page, { version: 1, clips: [clip("c1", "A", 0, 1)], music: null }, ["A"]);
    const left = await render(page, { version: 1, clips: [clip("c1", "A", 0, 1, { offsetX: -1 })], music: null }, ["A"]);
    const fc = save("studio-enquadramento-centro.mp4", centered.data!);
    const fl = save("studio-enquadramento-esquerda.mp4", left.data!);
    expect(near(pixel(fc, 0.5, 100, 100), RED)).toBe(true);
    expect(near(pixel(fl, 0.5, 100, 100), WHITE)).toBe(true);
  });

  test("exportação 720×1280 qualidade média e clipe sem áudio sem música → arquivo sem faixa de áudio", async ({ page }) => {
    const r = await render(page, { version: 1, clips: [clip("c1", "N", 0, 2)], music: null }, ["N"], { resolution: 1280, quality: "medium" });
    expect(r.error, r.message).toBeUndefined();
    const f = save("studio-720p-sem-audio.mp4", r.data!);
    const s = ffprobe(f).streams as Stream[];
    expect(s.find((x) => x.codec_type === "video")).toMatchObject({ width: 720, height: 1280 });
    expect(s.find((x) => x.codec_type === "audio")).toBeUndefined();
  });

  for (const k of ["P", "Q"] as const) {
    test(`música de arquivo só de áudio (${k === "P" ? "MP3 44,1 kHz" : "M4A AAC"}) com fade de saída`, async ({ page }) => {
      const cfg = {
        version: 1,
        clips: [clip("c1", "N", 0, 3), clip("c2", "A", 0, 2, { muted: true })],
        music: { mediaId: ID[k], name: "trilha", sourceDurationS: DUR[k], inS: 0, outS: 6, startAtS: 0, volume: 1, fadeInS: 0, fadeOutS: 2 },
      };
      const r = await render(page, cfg, ["N", "A", k]);
      expect(r.error, r.message).toBeUndefined();
      expect(r.hasAudio).toBe(true);
      const f = save(`studio-musica-${k === "P" ? "mp3" : "m4a"}.mp4`, r.data!);
      const s = ffprobe(f).streams as Stream[];
      expect(s.find((x) => x.codec_type === "audio")?.codec_name).toBe("aac");
      expect(Math.abs(Number(ffprobe(f).format.duration) - 5)).toBeLessThan(0.15);
      const full = band(f, 550, 0.5, 1.5); // ganho 100%
      const tail = band(f, 550, 4.6, 0.35); // fim do fade de saída
      expect(full).toBeGreaterThan(-35);
      expect(full - tail).toBeGreaterThan(10);
      expect(near(pixel(f, 1, 540, 960), [245, 158, 11], 50)).toBe(true); // imagem do clipe, não da música
    });
  }

  test("arquivo só de áudio não serve como clipe", async ({ page }) => {
    const r = await render(page, { version: 1, clips: [clip("c1", "P", 0, 2)], music: null }, ["P"]);
    expect(r.error).toBe("blocked");
    expect(r.message).toContain("só áudio");
  });

  test("bloqueios: projeto vazio e mídia ausente não geram arquivo", async ({ page }) => {
    expect((await render(page, { version: 1, clips: [], music: null }, [])).error).toBe("blocked");
    expect((await render(page, { version: 1, clips: [clip("c1", "A", 0, 2)], music: null }, [])).error).toBe("blocked");
  });
});

test("RC3 — velocidade, quadro congelado, opacidade e transição no MP4", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => Boolean((window as unknown as Partial<RFWin>).rf));
  const cfg = { version: 1, clips: [
    clip("fast", "A", 0, 4, {speed:2, opacity:.5, transition:{kind:"white",seconds:.6}}),
    clip("freeze", "B", 1, 1.2, {freezeS:1, freezeFrameS:1, muted:true}),
  ], music: null };
  const r = await render(page,cfg,["A","B"],{resolution:"720p"});
  expect(r.error,r.message).toBeUndefined();
  const f=save("studio-rc3.mp4",r.data!);
  expect(Number(ffprobe(f).format.duration)).toBeGreaterThan(2.9);
  expect(Number(ffprobe(f).format.duration)).toBeLessThan(3.15);
  const p=pixel(f,1,360,640);
  expect(p[0]).toBeGreaterThan(80);
  expect(p[0]).toBeLessThan(160);
  expect(pixel(f,2.03,360,640)[0]).toBeGreaterThan(130);
  expect(near(pixel(f,2.6,360,640),BLUE)).toBe(true);
  expect(band(f,880,2.55,.3)).toBeLessThan(-40);
});

test("RC3 — interpolação de opacidade por quadros-chave no arquivo final",async({page})=>{
  await page.goto("/");
  await page.waitForFunction(()=>Boolean((window as unknown as Partial<RFWin>).rf));
  const base={zoom:1,offsetX:0,offsetY:0,rotation:0};
  const cfg={version:1,clips:[clip("animated","A",0,2,{keyframes:[{...base,sourceS:0,opacity:.1},{...base,sourceS:2,opacity:1}]})],music:null};
  const r=await render(page,cfg,["A"],{resolution:1280});
  expect(r.error,r.message).toBeUndefined();
  const f=save("studio-rc3-keyframes.mp4",r.data!);
  const a=pixel(f,.2,360,640)[0],b=pixel(f,1,360,640)[0],c=pixel(f,1.8,360,640)[0];
  expect(a+40).toBeLessThan(b);expect(b+40).toBeLessThan(c);
});
