import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

/**
 * V3.1 — auditoria de sincronia no ARQUIVO FINAL depois de corte, mudança de velocidade e transição.
 * Fonte: a cada 0,5 s um quadro branco e um bipe no mesmo instante. Para cada marca esperada, mede-se no MP4
 * o quadro branco (vídeo) e o início do bipe (áudio): os dois devem cair no lugar previsto e juntos.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "samples", "sync-v31");
mkdirSync(OUT, { recursive: true });
const ID = "00000000-0000-4000-8000-0000000000d1";
const URLS = { [ID]: "/fixtures/sync-marks.mp4" };
const FPS = 30;
type RFWin = { rf: Record<string, (...a: unknown[]) => Promise<{ data?: string; error?: string; message?: string }>> };

const clips = [
  // A: corte no início e no fim, velocidade normal, transição "dissolver" de 0,4 s para B
  { id: "a", mediaId: ID, sourceDurationS: 8, inS: 0.2, outS: 2.7, transition: { kind: "dissolve", seconds: 0.4 } },
  // B: 2× mais rápido (3 s de origem viram 1,5 s)
  { id: "b", mediaId: ID, sourceDurationS: 8, inS: 3.2, outS: 6.2, speed: 2 },
  // C: metade da velocidade (1 s de origem vira 2 s), corte seco
  { id: "c", mediaId: ID, sourceDurationS: 8, inS: 6.3, outS: 7.3, speed: 0.5 },
];
/** marcas da origem (k × 0,5 s) dentro de [inS, outS) → instante no vídeo final */
function expected() {
  const out: { t: number; clip: string }[] = [];
  let start = 0;
  for (const c of clips) {
    const sp = c.speed ?? 1;
    for (let k = 0; k <= 16; k++) {
      const s = k * 0.5;
      if (s >= c.inS - 1e-6 && s < c.outS - 1e-6) out.push({ t: start + (s - c.inS) / sp, clip: c.id });
    }
    start += (c.outS - c.inS) / sp;
  }
  return { marks: out, total: start };
}

test("sincronia áudio/vídeo no MP4 após corte, velocidade 2× e 0,5× e transição", async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto("/");
  await page.waitForFunction(() => Boolean((window as unknown as Partial<RFWin>).rf));
  const cfg = { version: 1, music: null, clips };
  const r = await page.evaluate(([c, u]) => (window as unknown as RFWin).rf.studio!(c, u, { resolution: 1280 }), [cfg, URLS] as const);
  expect(r.error, r.message).toBeUndefined();
  const f = path.join(OUT, "sync.mp4");
  writeFileSync(f, Buffer.from(r.data!, "base64"));

  const { marks, total } = expected();
  const dur = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f], { encoding: "utf8" }));
  // vídeo: brilho médio por quadro (64×36 em cinza)
  const W = 64, H = 36;
  const gray = new Uint8Array(execFileSync("ffmpeg", ["-v", "error", "-i", f, "-vf", `scale=${W}:${H}`, "-pix_fmt", "gray", "-f", "rawvideo", "-"], { maxBuffer: 64 << 20 }));
  const n = gray.length / (W * H);
  const luma = Array.from({ length: n }, (_, i) => { let s = 0; for (let j = 0; j < W * H; j++) s += gray[i * W * H + j]!; return s / (W * H); });
  // áudio
  const pcm = new Float32Array(new Uint8Array(execFileSync("ffmpeg", ["-v", "error", "-i", f, "-map", "0:a:0", "-af", "pan=mono|c0=c0", "-ar", "48000", "-f", "f32le", "-"], { maxBuffer: 64 << 20 })).buffer);
  const onset = (t: number) => { for (let i = Math.max(0, Math.round((t - 0.06) * 48000)); i < Math.round((t + 0.1) * 48000) && i < pcm.length; i++) if (Math.abs(pcm[i]!) > 0.08) return i / 48000; return null; };
  const flash = (t: number) => { let best = -1, v = 0; for (let i = Math.max(0, Math.round(t * FPS) - 2); i <= Math.min(n - 1, Math.round(t * FPS) + 2); i++) if (luma[i]! > v) { v = luma[i]!; best = i; } return v > 60 ? { t: best / FPS, v } : null; };
  const transition = [2.5, 2.9];
  const rows: string[] = [`duração: MP4 ${dur.toFixed(3)} s; esperada ${total.toFixed(3)} s`, "marca | clipe | esperado | quadro branco | bipe | Δ(bipe−quadro) | Δ(bipe−esperado)"];
  const issues: string[] = [];
  for (const m of marks) {
    const v = flash(m.t), a = onset(m.t);
    const inTr = m.t >= transition[0]! && m.t < transition[1]!;
    rows.push(`${m.t.toFixed(3)} | ${m.clip}${inTr ? " (na transição)" : ""} | ${m.t.toFixed(3)} | ${v ? `${v.t.toFixed(3)} (luz ${v.v.toFixed(0)})` : "—"} | ${a?.toFixed(3) ?? "—"} | ${v && a ? ((a - v.t) * 1000).toFixed(0) + " ms" : "—"} | ${a ? ((a - m.t) * 1000).toFixed(0) + " ms" : "—"}`);
    if (!a || Math.abs(a - m.t) > 0.006 + 1 / FPS / 2) issues.push(`áudio fora em ${m.t}`);
    if (!inTr && (!v || Math.abs(v.t - m.t) > 1 / FPS / 2 + 1e-3)) issues.push(`vídeo fora em ${m.t}`);
    if (!inTr && v && a && Math.abs(a - v.t) > 1 / FPS / 2 + 0.006) issues.push(`dessincronia em ${m.t}`);
  }
  // durante a transição o clipe que sai continua andando (marca da origem 3,0 s de A aparece em 2,8 s) sem som — pela regra
  const lum = (t: number) => luma[Math.round(t * FPS)]!.toFixed(0);
  rows.push(`transição (2,5–2,9 s): brilho em 2,650 s (marca de B, entrando) = ${lum(2.65 - 1 / 60)}/${lum(2.65 + 1 / 60)}; em 2,800 s (marca 3,0 s de A, saindo) = ${lum(2.8)}; fundo = ${lum(2.2)}`);
  rows.push(`bipe da marca de A que sai (2,800 s): ${onset(2.8) !== null && Math.abs(onset(2.8)! - 2.8) < 0.02 ? "presente" : "ausente — esperado: o áudio segue o corte"}`);
  writeFileSync(path.join(OUT, "sincronia.txt"), rows.join("\n") + "\n");
  console.log(rows.join("\n"));
  expect(Math.abs(dur - total)).toBeLessThanOrEqual(1 / FPS + 0.03);
  expect(issues).toEqual([]);
});
