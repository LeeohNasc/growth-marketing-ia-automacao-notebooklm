import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { buildClipProject, findClipCandidates, parseClipsResponse, type TranscriptSegment } from "@reelsflow/domain";

/**
 * Auto Clips ponta a ponta (sem IA paga): transcrição de teste → cortes heurísticos → projeto do Studio → MP4 REAL
 * (Chromium/WebCodecs) → ffprobe/ffmpeg. Prova: duração do corte, 1080×1920, H.264/AAC, imagem e som do trecho
 * certo (marcas de cor/tom da origem) e legenda gravada; e que timestamps "alucinados" da IA não viram corte.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "..", "test-results", "studio-samples");
mkdirSync(OUT, { recursive: true });
const MID = "00000000-0000-4000-8000-0000000000aa";
const URLS = { [MID]: "/fixtures/long-talk.mp4" };
const DUR = 70;
// fala de teste: frases de ~4–6 s cobrindo os 70 s (uma pergunta forte em 22 s)
const PHRASES = [
  "Hoje vou mostrar como organizar a semana.", "Primeiro passo é listar as tarefas.", "Depois separe por prioridade.",
  "Isso evita perder tempo com o que não importa.", "Você sabia que 80% do resultado vem de 20% das tarefas?",
  "Por isso foque no que gera mais impacto.", "Reserve blocos de tempo no calendário.", "Desligue as notificações nesses blocos.",
  "No fim do dia revise o que foi feito.", "Ajuste o plano para amanhã.", "Com o tempo isso vira hábito.", "E a semana rende muito mais.",
  "Teste por duas semanas e compare.", "Anote o que funcionou melhor.",
];
const SEGS: TranscriptSegment[] = PHRASES.map((t, i) => ({ s: i * 5, e: i * 5 + 4.6, t }));

type R = { data?: string; width?: number; height?: number; durationS?: number; hasAudio?: boolean; error?: string; message?: string };
type RFWin = { rf: { studio: (...a: unknown[]) => Promise<R> } };
const ffprobe = (f: string) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", f]).toString());
function pixel(f: string, t: number, x: number, y: number) {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", f, "-frames:v", "1", "-vf", `crop=20:20:${x - 10}:${y - 10}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  const sum = [0, 0, 0];
  for (let i = 0; i < raw.length; i += 3) for (let c = 0; c < 3; c++) sum[c]! += raw[i + c]!;
  return sum.map((v) => Math.round(v / (raw.length / 3)));
}
const band = (f: string, hz: number, from: number, len: number) => {
  const r = spawnSync("ffmpeg", ["-nostats", "-ss", String(from), "-t", String(len), "-i", f, "-af", `bandpass=f=${hz}:width_type=q:w=30,volumedetect`, "-f", "null", "-"], { encoding: "utf8", maxBuffer: 64 << 20 });
  return Number(/mean_volume: (-?[\d.]+)/.exec(r.stderr)?.[1] ?? -99);
};
const near = (a: number[], b: number[], tol = 45) => a.every((v, i) => Math.abs(v - b[i]!) <= tol);
const MARK = (srcT: number) => (srcT < 20 ? { rgb: [214, 40, 40], hz: 300 } : srcT < 40 ? { rgb: [22, 163, 74], hz: 600 } : { rgb: [29, 78, 216], hz: 900 });

test("transcrição → cortes → MP4 real 9:16 com legenda, no trecho certo e em sincronia", async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto("/");
  await page.waitForFunction(() => Boolean((window as unknown as Partial<RFWin>).rf));
  const cands = findClipCandidates(SEGS, { mediaDurationS: DUR, target: 15, max: 3 });
  expect(cands.length).toBeGreaterThanOrEqual(2);
  for (const c of cands) {
    // bordas em frases inteiras (início de um segmento, fim de um segmento)
    expect(SEGS.some((s) => Math.abs(s.s - c.startS) < 0.3)).toBe(true);
    expect(SEGS.some((s) => Math.abs(s.e - c.endS) < 0.3)).toBe(true);
  }
  for (const [i, c] of cands.slice(0, 2).entries()) {
    const p = buildClipProject({ candidate: c, mediaId: MID, sourceDurationS: DUR, offsetX: 0.3, captions: { segments: SEGS, language: "pt", preset: "bold" } });
    expect(p.captions).not.toBeNull();
    const r = await page.evaluate(([cfg, u, o]) => (window as unknown as RFWin).rf.studio(cfg, u, o), [p.config, URLS, { resolution: 1920, captions: p.captions }] as const);
    expect(r.error, r.message).toBeUndefined();
    const f = path.join(OUT, `autoclip-${i + 1}.mp4`);
    writeFileSync(f, Buffer.from(r.data!, "base64"));
    const info = ffprobe(f);
    const v = info.streams.find((s: { codec_type: string }) => s.codec_type === "video");
    const a = info.streams.find((s: { codec_type: string }) => s.codec_type === "audio");
    expect(v).toMatchObject({ codec_name: "h264", width: 1080, height: 1920 });
    expect(a).toMatchObject({ codec_name: "aac" });
    expect(Math.abs(Number(info.format.duration) - (c.endS - c.startS))).toBeLessThan(0.15);
    // imagem e som do MESMO instante da origem em 3 pontos do corte (sincronia A/V e corte certo)
    for (const k of [0.15, 0.5, 0.85]) {
      const t = (c.endS - c.startS) * k;
      const src = c.startS + t;
      if ([20, 40].some((b) => Math.abs(src - b) < 0.8)) continue; // perto da troca de marca
      const m = MARK(src);
      expect(near(pixel(f, t, 540, 300), m.rgb), `corte ${i + 1} t=${t.toFixed(2)} cor`).toBe(true);
      const others = [300, 600, 900].filter((h) => h !== m.hz).map((h) => band(f, h, Math.max(0, t - 0.3), 0.6));
      expect(band(f, m.hz, Math.max(0, t - 0.3), 0.6) - Math.max(...others), `corte ${i + 1} t=${t.toFixed(2)} som`).toBeGreaterThan(10);
    }
    // legenda gravada (texto claro sobre a cor sólida) na faixa da legenda
    const raw = execFileSync("ffmpeg", ["-v", "error", "-ss", "2", "-i", f, "-frames:v", "1", "-vf", "crop=1080:400:0:1180", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 64 << 20 });
    let light = 0;
    for (let j = 0; j < raw.length; j += 3) if (raw[j]! > 220 && raw[j + 1]! > 220 && raw[j + 2]! > 220) light++;
    expect(light, `corte ${i + 1}: legenda`).toBeGreaterThan(500);
  }
});

test("IA: timestamps inventados ou fora da mídia não viram corte; válidos encaixam nas frases", () => {
  const raw = '```json\n{"clips":[{"start":-5,"end":3,"title":"neg","reason":"x","score":90},{"start":200,"end":230,"title":"fora","reason":"x","score":95},{"start":20.4,"end":34.3,"title":"Ok","reason":"Bom gancho","score":140},{"start":"abc","end":10,"title":"nan","reason":"x","score":50}]}\n```';
  const r = parseClipsResponse(raw, SEGS, { mediaDurationS: DUR, target: 15, max: 5 });
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(r.candidates.every((c) => c.startS >= 0 && c.endS <= DUR)).toBe(true);
  expect(r.candidates.every((c) => c.score <= 100)).toBe(true);
  const ok = r.candidates.find((c) => c.title === "Ok");
  expect(ok).toBeTruthy();
  expect(SEGS.some((s) => Math.abs(s.s - ok!.startS) < 0.3)).toBe(true);
  expect(SEGS.some((s) => Math.abs(s.e - ok!.endS) < 0.3)).toBe(true);
  expect(r.dropped).toBeGreaterThanOrEqual(2);
});
