import { execFileSync, execSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

/**
 * Homologação do Studio com vídeos LONGOS (30 s, 1 min e 3 min). Não roda na suíte padrão:
 *   STUDIO_LONG=1 pnpm exec playwright test -c playwright.editorial.config.ts studio-long --trace off
 *
 * Origens geradas pelo ffmpeg (100 s cada): imagem em movimento (testsrc2 1920×1080 e testsrc 720×1280,
 * 30 fps) com um QUADRO BRANCO e um BIPE de 1 kHz juntos a cada 10 s do original. Assim, no arquivo final:
 *  - cortes e ordem: os quadros brancos aparecem exatamente nos instantes esperados;
 *  - sincronia: cada quadro branco é comparado com o início do bipe mais próximo;
 *  - enquadramento e qualidade: SSIM contra uma referência feita pelo ffmpeg com os mesmos cortes e o
 *    mesmo recorte central 9:16;
 *  - desempenho: tempo de render, pico de heap JS da página, pico de memória (RSS) do Chromium e tamanho.
 * O resultado vai para test-results/studio-long/metricas.json.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FX = path.join(__dirname, "site", "fixtures");
const OUT = path.join(__dirname, "..", "test-results", "studio-long");
const LIMIT = 50 * 1024 * 1024; // limite atual por arquivo (bucket e MAX_SPLIT_BYTES)
const ID = { H: "00000000-0000-4000-8000-0000000000a1", V: "00000000-0000-4000-8000-0000000000b2" };
const SRC = { H: "long-h.mp4", V: "long-v.mp4" };
const SRC_S = 100;

test.skip(!process.env.STUDIO_LONG, "homologação longa: defina STUDIO_LONG=1");
test.use({ launchOptions: { args: ["--enable-precise-memory-info"] } });
test.describe.configure({ mode: "serial", timeout: 1_800_000 });

const ff = (...a: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a]);
function makeSource(key: "H" | "V") {
  const f = path.join(FX, SRC[key]);
  if (existsSync(f)) return;
  const v = key === "H" ? "testsrc2=size=1920x1080:rate=30" : "testsrc=size=720x1280:rate=30";
  ff("-f", "lavfi", "-i", `${v},drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='lt(mod(t\\,10)\\,0.03)'`,
     "-f", "lavfi", "-i", "sine=frequency=1000:sample_rate=48000,volume='if(lt(mod(t,10),0.1),0.8,0)':eval=frame",
     "-t", String(SRC_S), "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p",
     "-c:a", "aac", "-ac", "2", "-ar", "48000", "-movflags", "+faststart", f);
}

/** Instantes (s) dos quadros brancos no arquivo. */
function flashes(f: string): number[] {
  const r = spawnSync("ffmpeg", ["-i", f, "-vf", "scale=96:-2,signalstats,metadata=print:key=lavfi.signalstats.YAVG", "-an", "-f", "null", "-"], { encoding: "utf8", maxBuffer: 1 << 28 });
  const out: number[] = [];
  let t = 0;
  for (const line of r.stderr.split("\n")) {
    const m = /pts_time:([\d.]+)/.exec(line);
    if (m) t = Number(m[1]);
    const y = /YAVG=([\d.]+)/.exec(line);
    if (y && Number(y[1]) > 225 && (out.length === 0 || t - out[out.length - 1]! > 1)) out.push(t);
  }
  return out;
}
/** Inícios (s) dos bipes. */
function beeps(f: string): number[] {
  const r = spawnSync("ffmpeg", ["-i", f, "-af", "silencedetect=n=-30dB:d=0.04", "-vn", "-f", "null", "-"], { encoding: "utf8", maxBuffer: 1 << 26 });
  const ends = [...r.stderr.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  // se o arquivo não começa em silêncio, há um bipe em 0
  const starts = [...r.stderr.matchAll(/silence_start: ([\d.]+)/g)].map((m) => Number(m[1]));
  return starts[0] !== undefined && starts[0] < 0.02 ? ends : [0, ...ends];
}
/** SSIM do arquivo contra a referência do ffmpeg (mesmos cortes, recorte central 9:16). */
function ssim(f: string, clips: [keyof typeof SRC, number, number][], w: number, h: number): number {
  const ins = clips.flatMap(([k]) => ["-i", path.join(FX, SRC[k])]);
  const parts = clips.map(([, a, b], i) =>
    `[${i + 1}:v]trim=${a}:${b},setpts=PTS-STARTPTS,scale=${w}:${h}:force_original_aspect_ratio=increase:flags=bicubic,crop=${w}:${h},setsar=1,format=yuv420p[c${i}]`);
  const graph = `${parts.join(";")};${clips.map((_, i) => `[c${i}]`).join("")}concat=n=${clips.length}:v=1[ref];[0:v]setsar=1,format=yuv420p,setpts=PTS-STARTPTS[o];[o][ref]ssim`;
  const r = spawnSync("ffmpeg", ["-i", f, ...ins, "-filter_complex", graph, "-an", "-f", "null", "-"], { encoding: "utf8", maxBuffer: 1 << 26 });
  return Number(/All:([\d.]+)/.exec(r.stderr)?.[1] ?? 0);
}
const ffprobe = (f: string) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", f]).toString());
/** Soma do RSS (MB) dos processos do Chromium. */
const chromeRss = () => {
  try {
    return Math.round(execSync("ps -eo rss=,args=", { encoding: "utf8" }).split("\n").filter((l) => /chrom|headless_shell/i.test(l)).reduce((s, l) => s + Number(l.trim().split(/\s+/)[0] ?? 0), 0) / 1024);
  } catch {
    return 0;
  }
};

const CASES: { name: string; clips: [keyof typeof SRC, number, number][]; resolution: 1920 | 1280; quality: "high" | "medium" }[] = [
  { name: "30s-1080-alta", clips: [["H", 10, 25], ["V", 40, 55]], resolution: 1920, quality: "high" },
  { name: "1min-1080-alta", clips: [["H", 0, 30], ["V", 30, 60]], resolution: 1920, quality: "high" },
  { name: "3min-1080-alta", clips: [["H", 0, 90], ["V", 0, 90]], resolution: 1920, quality: "high" },
  { name: "3min-1080-media", clips: [["H", 0, 90], ["V", 0, 90]], resolution: 1920, quality: "medium" },
  { name: "3min-720-media", clips: [["H", 0, 90], ["V", 0, 90]], resolution: 1280, quality: "medium" },
  { name: "1min-720-alta", clips: [["H", 0, 30], ["V", 30, 60]], resolution: 1280, quality: "high" },
];
const results: Record<string, unknown>[] = [];

test.beforeAll(() => {
  mkdirSync(OUT, { recursive: true });
  makeSource("H");
  makeSource("V");
});
test.afterAll(() => writeFileSync(path.join(OUT, "metricas.json"), JSON.stringify(results, null, 2)));

for (const c of CASES) {
  test(`exporta ${c.name}`, async ({ page }) => {
    for (const k of ["H", "V"] as const) expect(statSync(path.join(FX, SRC[k])).size, `origem ${k} cabe no limite de envio`).toBeLessThan(LIMIT);
    await page.goto("/");
    await page.waitForFunction(() => Boolean((window as unknown as { rf?: unknown }).rf));
    const cfg = {
      version: 1,
      clips: c.clips.map(([k, a, b], i) => ({ id: `c${i}`, mediaId: ID[k], sourceDurationS: SRC_S, inS: a, outS: b })),
      music: null,
    };
    const urls = { [ID.H]: `/fixtures/${SRC.H}`, [ID.V]: `/fixtures/${SRC.V}` };
    let rssPeak = chromeRss();
    const rssBase = rssPeak;
    const timer = setInterval(() => (rssPeak = Math.max(rssPeak, chromeRss())), 1000);
    const name = `${c.name}.mp4`;
    type Res = { ms?: number; bytes?: number; durationS?: number; hasAudio?: boolean; width?: number; height?: number; peakHeap?: number; error?: string; message?: string };
    const r = (await page.evaluate(
      ([cf, u, o, n]) => (window as unknown as { rf: { studioToServer: (...a: unknown[]) => Promise<unknown> } }).rf.studioToServer(cf, u, o, n),
      [cfg, urls, { resolution: c.resolution, quality: c.quality }, name] as const,
    )) as Res;
    clearInterval(timer);
    expect(r.error, r.message).toBeUndefined();

    const f = path.join(OUT, name);
    const expected = c.clips.reduce((s, [, a, b]) => s + (b - a), 0);
    const p = ffprobe(f);
    const v = p.streams.find((s: { codec_type: string }) => s.codec_type === "video");
    const a = p.streams.find((s: { codec_type: string }) => s.codec_type === "audio");
    const w = c.resolution === 1920 ? 1080 : 720;
    const h = c.resolution;

    // cortes e ordem: quadros brancos onde os múltiplos de 10 s do original caem na saída
    const want: number[] = [];
    let at = 0;
    for (const [, s, e] of c.clips) {
      for (let x = Math.ceil(s / 10) * 10; x < e; x += 10) want.push(+(at + x - s).toFixed(2));
      at += e - s;
    }
    const fl = flashes(f);
    const bp = beeps(f);
    const sync = fl.map((t) => Math.min(...bp.map((b) => Math.abs(b - t))));
    const ss = ssim(f, c.clips, w, h);
    const row = {
      caso: c.name,
      duracao_esperada_s: expected,
      duracao_arquivo_s: Number(p.format.duration),
      render_s: +(r.ms! / 1000).toFixed(1),
      tempo_por_segundo_de_video: +(r.ms! / 1000 / expected).toFixed(2),
      tamanho_mb: +(r.bytes! / 1048576).toFixed(1),
      cabe_no_limite_50mb: r.bytes! <= LIMIT,
      bitrate_mbps: +((r.bytes! * 8) / expected / 1e6).toFixed(2),
      heap_js_pico_mb: Math.round(r.peakHeap! / 1048576),
      chromium_rss_base_mb: rssBase,
      chromium_rss_pico_mb: rssPeak,
      video: `${v.codec_name} ${v.width}x${v.height} ${v.r_frame_rate}`,
      audio: a ? `${a.codec_name} ${a.sample_rate} Hz ${a.channels} canais` : "sem áudio",
      cortes_esperados: want,
      cortes_encontrados: fl.map((t) => +t.toFixed(2)),
      sincronia_max_ms: Math.round(Math.max(...sync) * 1000),
      ssim: +ss.toFixed(4),
    };
    results.push(row);
    console.log(JSON.stringify(row));

    expect(v.codec_name).toBe("h264");
    expect([v.width, v.height]).toEqual([w, h]);
    expect(v.r_frame_rate).toBe("30/1");
    expect(a?.codec_name).toBe("aac");
    expect(Math.abs(Number(p.format.duration) - expected)).toBeLessThan(0.15);
    expect(fl.length).toBe(want.length);
    fl.forEach((t, i) => expect(Math.abs(t - want[i]!)).toBeLessThan(0.05));
    expect(Math.max(...sync)).toBeLessThan(0.05); // até ~1 quadro + atraso do AAC
    expect(ss).toBeGreaterThan(0.9);
  });
}
