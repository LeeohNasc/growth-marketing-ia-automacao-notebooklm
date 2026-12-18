import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { frameLayout, type StudioOverlay } from "@reelsflow/domain";

/**
 * Studio Pro — 2ª trilha de vídeo no ARQUIVO FINAL (Chromium + ffmpeg).
 * A = vermelho 1920×1080 com tom de 440 Hz; B = azul 720×1280 com 880 Hz.
 * Posições conferidas com `frameLayout` (mesma função da prévia).
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "..", "test-results", "studio-samples");
mkdirSync(OUT, { recursive: true });
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const URLS = { [A]: "/fixtures/split-top.mp4", [B]: "/fixtures/split-bottom.mp4" };
const RED = [214, 40, 40], BLUE = [29, 78, 216];
type R = { data?: string; width?: number; height?: number; hasAudio?: boolean; error?: string; message?: string };
type RFWin = { rf: { studio: (...a: unknown[]) => Promise<R> } };

function px(f: string, t: number, x: number, y: number): number[] {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", f, "-frames:v", "1", "-vf", `crop=8:8:${Math.round(x) - 4}:${Math.round(y) - 4}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  const s = [0, 0, 0];
  for (let i = 0; i < raw.length; i += 3) for (let c = 0; c < 3; c++) s[c]! += raw[i + c]!;
  return s.map((v) => Math.round(v / (raw.length / 3)));
}
const near = (a: number[], b: number[], tol = 40) => a.every((v, i) => Math.abs(v - b[i]!) <= tol);
function band(f: string, hz: number, from: number, len: number): number {
  const r = spawnSync("ffmpeg", ["-nostats", "-ss", String(from), "-t", String(len), "-i", f, "-af", `bandpass=f=${hz}:width_type=q:w=30,volumedetect`, "-f", "null", "-"], { encoding: "utf8" });
  return Number(/mean_volume: (-?[\d.]+)/.exec(r.stderr)?.[1] ?? -99);
}
const main = (id: string, media: string, inS: number, outS: number, extra: Record<string, unknown> = {}) => ({ id, mediaId: media, sourceDurationS: media === A ? 6 : 4, inS, outS, ...extra });
const ov = (o: Partial<StudioOverlay>) => ({ x: 0.72, y: 0.22, size: 0.4, side: "bottom", zoom: 1, offsetX: 0, offsetY: 0, volume: 0, muted: false, layout: "pip", ...o });

async function render(page: Page, cfg: unknown, name: string, opts: Record<string, unknown> = {}) {
  const r = await page.evaluate(([c, u, o]) => (window as unknown as RFWin).rf.studio(c, u, o), [cfg, URLS, { resolution: 1280, ...opts }] as const);
  expect(r.error, r.message).toBeUndefined();
  const f = path.join(OUT, `studio-overlay-${name}.mp4`);
  writeFileSync(f, Buffer.from(r.data!, "base64"));
  return { f, W: r.width!, H: r.height!, hasAudio: r.hasAudio };
}

test.describe("Studio — 2ª trilha (PiP e tela dividida)", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForFunction(() => Boolean((window as unknown as Partial<RFWin>).rf));
  });

  test("PiP: aparece só na janela, na posição de frameLayout; áudio da 2ª trilha entra só nela", async ({ page }) => {
    test.setTimeout(180_000);
    const o = ov({ id: "o1", mediaId: B, sourceDurationS: 4, inS: 0, outS: 1.5, startAtS: 1, volume: 1 });
    const cfg = { version: 1, clips: [main("m", A, 0, 4, { muted: true })], music: null, overlays: [o] };
    const r = await render(page, cfg, "pip");
    const box = frameLayout(o as StudioOverlay, r.W, r.H, 720 / 1280).overlay!;
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    const rows = [`PiP rect=${JSON.stringify(box)}`];
    for (const [t, want] of [[0.5, RED], [1.5, BLUE], [2.2, BLUE], [3.2, RED]] as const) {
      const got = px(r.f, t, cx, cy);
      rows.push(`t=${t} centro PiP ${got} (esperado ${want})`);
      expect(near(got, want), `t=${t}: ${got}`).toBe(true);
    }
    expect(near(px(r.f, 1.5, 40, r.H - 40), RED)).toBe(true); // fora da caixa: principal
    expect(near(px(r.f, 1.5, box.x - 12, cy), RED)).toBe(true);
    // áudio: principal mudo; 880 Hz (B) só entre 1 e 2,5 s
    const inside = band(r.f, 880, 1.2, 1.1), before = band(r.f, 880, 0.1, 0.8), after = band(r.f, 880, 2.8, 1);
    rows.push(`880 Hz: antes ${before} dB, durante ${inside} dB, depois ${after} dB`);
    expect(inside).toBeGreaterThan(-35);
    expect(before).toBeLessThan(-50);
    expect(after).toBeLessThan(-50);
    writeFileSync(path.join(OUT, "studio-overlay-pip.txt"), rows.join("\n") + "\n");
  });

  test("limitador: soma saturada (2 trilhas a 100% + master 200%) fica ≤ −1 dBFS, sem atraso e em sincronia com o vídeo", async ({ page }) => {
    test.setTimeout(180_000);
    // As amostras são baixas (pico ≈ −10 dBFS): normalização +12 dB no principal, volume 200% nos dois e master 200%
    // garantem uma soma bem acima de 0 dBFS (sem limitador ela seria cortada em ±1).
    const o = ov({ id: "l1", mediaId: B, sourceDurationS: 4, inS: 0, outS: 2, startAtS: 1, volume: 2 });
    const audio = { master: 2, normalize: true, targetLufs: -12, loudness: { [A]: { lufs: -40, peak: 0.05 } } };
    const cfg = { version: 1, clips: [main("m", A, 0, 4, { volume: 2 })], music: null, overlays: [o], audio };
    const r = await render(page, cfg, "limiter");
    const st = spawnSync("ffmpeg", ["-nostats", "-i", r.f, "-af", "astats=measure_overall=Peak_level:measure_perchannel=0", "-f", "null", "-"], { encoding: "utf8" });
    const peak = Number(/Peak level dB: (-?[\d.]+)/.exec(st.stderr)?.[1] ?? 99);
    const box = frameLayout(o as StudioOverlay, r.W, r.H, 720 / 1280).overlay!;
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    const pre = band(r.f, 880, 0.75, 0.2), post = band(r.f, 880, 1.03, 0.2), main440 = band(r.f, 440, 1.2, 0.6);
    const rows = [`pico ${peak} dBFS`, `880 Hz 0,75–0,95 s ${pre} dB; 1,03–1,23 s ${post} dB; 440 Hz durante ${main440} dB`];
    writeFileSync(path.join(OUT, "studio-overlay-limiter.txt"), rows.join("\n") + "\n");
    // Teto do limitador −1 dBFS; o AAC acrescenta ~0,3 dB de sobressinal na decodificação → margem até −0,3 dBFS.
    expect(peak).toBeLessThanOrEqual(-0.3); // nenhuma amostra em 0 dBFS (sem saturação)
    expect(peak).toBeGreaterThan(-3); // volume preservado: limita, não abafa
    expect(post - pre).toBeGreaterThan(15); // 880 Hz da 2ª trilha entra em 1,0 s, não antes (o 440 Hz alto vaza no filtro)
    expect(post).toBeGreaterThan(-35);
    expect(main440).toBeGreaterThan(-35); // principal continua audível
    expect(near(px(r.f, 0.9, cx, cy), RED)).toBe(true); // vídeo da 2ª trilha entra junto com o áudio
    expect(near(px(r.f, 1.1, cx, cy), BLUE)).toBe(true);
  });

  test("tela dividida (cima/baixo e esquerda/direita em 16:9) e mesma mídia nas duas trilhas", async ({ page }) => {
    test.setTimeout(180_000);
    const o = ov({ id: "s1", mediaId: B, sourceDurationS: 4, inS: 0, outS: 2, startAtS: 0, layout: "split", side: "bottom" });
    const r = await render(page, { version: 1, clips: [main("m", A, 0, 3)], music: null, overlays: [o] }, "split");
    expect(near(px(r.f, 1, r.W / 2, r.H / 4), RED)).toBe(true);
    expect(near(px(r.f, 1, r.W / 2, (r.H * 3) / 4), BLUE)).toBe(true);
    expect(near(px(r.f, 2.5, r.W / 2, (r.H * 3) / 4), RED)).toBe(true); // depois da janela: tela cheia
    const o2 = ov({ id: "s2", mediaId: B, sourceDurationS: 4, inS: 0, outS: 2, startAtS: 0, layout: "split", side: "left" });
    const h = await render(page, { version: 1, format: "16:9", clips: [main("m", A, 0, 3)], music: null, overlays: [o2] }, "split-lr");
    expect([h.W, h.H]).toEqual([1280, 720]);
    expect(near(px(h.f, 1, h.W / 4, h.H / 2), BLUE)).toBe(true);
    expect(near(px(h.f, 1, (h.W * 3) / 4, h.H / 2), RED)).toBe(true);
    // a mesma origem (A) como principal e sobreposição: dois decodificadores independentes, sem erro
    const same = ov({ id: "x", mediaId: A, sourceDurationS: 6, inS: 3, outS: 5, startAtS: 0.5 });
    const s = await render(page, { version: 1, clips: [main("m", A, 0, 3)], music: null, overlays: [same] }, "same-media");
    expect(near(px(s.f, 1, 40, 40), RED)).toBe(true);
  });

  test("dois vídeos + texto + marca d'água + legenda no mesmo quadro", async ({ page }) => {
    test.setTimeout(180_000);
    const o = ov({ id: "o1", mediaId: B, sourceDurationS: 4, inS: 0, outS: 3, startAtS: 0, x: 0.5, y: 0.5, size: 0.3 });
    const cfg = {
      version: 1,
      clips: [main("m", A, 0, 3)],
      music: null,
      overlays: [o],
      texts: [{ id: "t", text: "TOPO", x: 0.5, y: 0.08, size: 0.06, startS: 0, endS: 3, font: "inter", weight: 800, color: "#ffffff", align: "center" }],
      watermark: { mediaId: "00000000-0000-4000-8000-0000000000ff", position: "br", size: 0.2, opacity: 1 },
    };
    const caps = { version: 1, style: { preset: "classic" }, tracks: { [A]: { language: "pt", source: "manual", cues: [{ id: "c", s: 0, e: 3, t: "LEGENDA FINAL" }] } } };
    const r = await render(page, cfg, "all", { watermarkColor: "#00ff00", captions: caps });
    const box = frameLayout(o as StudioOverlay, r.W, r.H, 720 / 1280).overlay!;
    const f = path.join(OUT, "studio-overlay-all.png");
    execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", "1.5", "-i", r.f, "-frames:v", "1", f]);
    expect(near(px(r.f, 1.5, box.x + box.w / 2, box.y + box.h / 2), BLUE)).toBe(true); // 2º vídeo
    expect(near(px(r.f, 1.5, 60, r.H / 2), RED)).toBe(true); // principal
    // marca d'água verde no canto inferior direito (por cima dos dois vídeos)
    const wm = px(r.f, 1.5, r.W - 29 - 72, r.H - 29 - 36);
    expect(wm[1]! > 180 && wm[0]! < 80, `marca ${wm}`).toBe(true);
    // texto branco no topo e legenda clara na parte de baixo: há tinta branca nas duas faixas
    const white = (y0: number, y1: number) => {
      const raw = execFileSync("ffmpeg", ["-v", "error", "-ss", "1.5", "-i", r.f, "-frames:v", "1", "-vf", `crop=${r.W}:${y1 - y0}:0:${y0}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
      let n = 0;
      for (let i = 0; i < raw.length; i += 3) if (raw[i]! + raw[i + 1]! + raw[i + 2]! > 690) n++;
      return n;
    };
    const top = white(0, Math.round(r.H * 0.15)), bottom = white(Math.round(r.H * 0.6), Math.round(r.H * 0.95));
    writeFileSync(path.join(OUT, "studio-overlay-all.txt"), `caixa=${JSON.stringify(box)} marca=${wm} tinta topo=${top} tinta legenda=${bottom}\n`);
    expect(top).toBeGreaterThan(200);
    expect(bottom).toBeGreaterThan(200);
  });
});

test("RC3 — três vídeos simultâneos, posição e opacidade independentes", async ({page})=>{
  await page.goto("/");
  await page.waitForFunction(()=>Boolean((window as unknown as Partial<RFWin>).rf));
  const o2=ov({id:"o2",mediaId:B,sourceDurationS:4,inS:0,outS:2,startAtS:0,x:.23,y:.23,size:.35});
  const o3=ov({id:"o3",mediaId:B,sourceDurationS:4,inS:1,outS:3,startAtS:0,track:3,x:.73,y:.73,size:.35,opacity:.5});
  const r=await render(page,{version:1,clips:[main("m",A,0,2)],music:null,overlays:[o2,o3]},"three-tracks");
  expect(near(px(r.f,1,r.W*.23,r.H*.23),BLUE)).toBe(true);
  expect(near(px(r.f,1,r.W*.73,r.H*.73),[122,59,128])).toBe(true);
  expect(near(px(r.f,1,r.W*.50,r.H*.50),RED)).toBe(true);
});
