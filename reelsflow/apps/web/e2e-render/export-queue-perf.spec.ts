import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

/**
 * V5.1 — medição da fila de exportação (somente com EXPORT_PERF=1; rodar com --workers=1).
 * Mede, por cenário (1/5/10 vídeos, durações e resoluções diferentes): tempo total e por item, heap de JavaScript
 * (pico e após cada item), memória residente dos processos do Chromium (pico), bytes gerados, e a liberação
 * de memória entre arquivos (heap após coleta de lixo no fim vs. início). O upload falso NÃO guarda os arquivos.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "samples", "export-queue");
mkdirSync(OUT, { recursive: true });
const REPORT = path.join(OUT, "medicoes.txt");
test.skip(!process.env.EXPORT_PERF, "medição longa: rode com EXPORT_PERF=1 --workers=1");
test.describe.configure({ mode: "serial" });

function chromiumRssMb(): number {
  try {
    const out = execFileSync("ps", ["-eo", "rss,args"], { encoding: "utf8" });
    return Math.round(out.split("\n").filter((l) => /chrom/i.test(l) && !/ps -eo/.test(l)).reduce((a, l) => a + (Number(l.trim().split(/\s+/)[0]) || 0), 0) / 1024);
  } catch {
    return -1;
  }
}

async function runScenario(page: Page, label: string, q: string, n: number, timeoutMs: number) {
  await page.goto(`/export-queue.html?${q}&n=${n}&drop=1`);
  await page.waitForFunction(() => document.body.dataset.ready === "1");
  await page.evaluate(() => localStorage.clear());
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const heap = async () => {
    const { metrics } = await cdp.send("Performance.getMetrics");
    return Math.round((metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0) / 1048576);
  };
  await cdp.send("HeapProfiler.collectGarbage");
  const heap0 = await heap();
  const rss0 = chromiumRssMb();
  const boxes = page.getByTestId("export-projects").getByRole("checkbox");
  for (let i = 0; i < n; i++) await boxes.nth(i).check();
  if (q.includes("res=1280")) await page.getByTestId("export-resolution").selectOption("1280");
  await page.getByTestId("export-rights").check();
  const t0 = Date.now();
  await page.getByTestId("export-start").click();
  let peakHeap = heap0, peakRss = rss0;
  const afterItem: number[] = [];
  let seenDone = 0;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const st = await page.evaluate(() => [...document.querySelectorAll('[data-testid="export-item"]')].map((e) => e.getAttribute("data-status")));
    const h = await heap();
    peakHeap = Math.max(peakHeap, h);
    peakRss = Math.max(peakRss, chromiumRssMb());
    const done = st.filter((s) => s === "done" || s === "error").length;
    if (done > seenDone) {
      afterItem.push(h);
      seenDone = done;
    }
    if (st.length === n && st.every((s) => s === "done" || s === "error" || s === "canceled")) break;
    if (Date.now() > deadline) throw new Error(`${label}: tempo esgotado (${st.join(",")})`);
    await page.waitForTimeout(250);
  }
  const totalS = (Date.now() - t0) / 1000;
  await page.waitForTimeout(300);
  await cdp.send("HeapProfiler.collectGarbage");
  const heapEnd = await heap();
  const info = await page.evaluate(() => {
    const f = (window as unknown as { __fake: { calls: { op: string; args: { size?: number } }[] } }).__fake;
    return { bytes: f.calls.filter((c) => c.op === "storage:dropped").reduce((a, c) => a + (c.args.size ?? 0), 0), failed: document.querySelectorAll('[data-status="error"]').length };
  });
  const row = `${label.padEnd(30)} | ${String(n).padStart(2)} vídeo(s) | ${totalS.toFixed(1)} s total, ${(totalS / n).toFixed(1)} s/vídeo | heap início ${heap0} MB, pico ${peakHeap} MB, após GC no fim ${heapEnd} MB | heap após cada item: ${afterItem.join("/")} MB | RSS Chromium início ${rss0} MB, pico ${peakRss} MB | gerado ${(info.bytes / 1048576).toFixed(1)} MB | falhas ${info.failed}`;
  appendFileSync(REPORT, row + "\n");
  console.log(row);
  await cdp.detach();
  return { heap0, heapEnd, peakHeap, afterItem, failed: info.failed, totalS };
}

test.beforeAll(() => writeFileSync(REPORT, `Medições da fila de exportação (Chromium headless, ${new Date().toISOString()})\n`));

for (const [label, q, timeout] of [
  ["4 s · origem 1080p · saída 1080p", "src=source.mp4&dur=4", 600_000],
  ["20 s · origem 1080p · saída 1080p", "src=long-h.mp4&dur=20&srcdur=100", 1_200_000],
  ["20 s · origem 720×1280 · saída 720p", "src=long-v.mp4&dur=20&srcdur=100&res=1280", 900_000],
] as const) {
  for (const n of [1, 5, 10]) {
    test(`${label} × ${n}`, async ({ page }) => {
      test.setTimeout(timeout + 60_000);
      const r = await runScenario(page, label, q, n, timeout);
      expect(r.failed).toBe(0);
      // liberação: depois da fila, o heap volta perto do início (sem acumular um arquivo por item)
      expect(r.heapEnd - r.heap0).toBeLessThan(40);
    });
  }
}

test("60 s · origem 1080p · saída 1080p × 3 (item longo)", async ({ page }) => {
  test.setTimeout(1_300_000);
  const r = await runScenario(page, "60 s · origem 1080p · saída 1080p", "src=long-h.mp4&dur=60&srcdur=100", 3, 1_200_000);
  expect(r.failed).toBe(0);
  expect(r.heapEnd - r.heap0).toBeLessThan(40);
});

test("sincronia áudio/vídeo no 1º e no último arquivo de uma fila de 3", async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto("/export-queue.html?n=3&src=sync-marks.mp4&dur=8");
  await page.waitForFunction(() => document.body.dataset.ready === "1");
  await page.evaluate(() => localStorage.clear());
  const boxes = page.getByTestId("export-projects").getByRole("checkbox");
  for (let i = 0; i < 3; i++) await boxes.nth(i).check();
  await page.getByTestId("export-resolution").selectOption("1280");
  await page.getByTestId("export-rights").check();
  await page.getByTestId("export-start").click();
  await expect(page.getByTestId("export-summary")).toHaveText(/3 de 3 concluído/, { timeout: 240_000 });
  const files: string[] = await page.evaluate(async () => {
    const st = (window as unknown as { __fake: { storage: Map<string, Blob> } }).__fake.storage;
    const out: string[] = [];
    for (const [k, b] of st) {
      if (!k.endsWith("original.mp4")) continue;
      const buf = new Uint8Array(await b.arrayBuffer());
      let s = "";
      for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      out.push(btoa(s));
    }
    return out;
  });
  expect(files).toHaveLength(3);
  const FPS = 30;
  const rows: string[] = [];
  for (const [i, b64] of [[0, files[0]!], [2, files[2]!]] as const) {
    const f = path.join(OUT, `sync-item${i + 1}.mp4`);
    writeFileSync(f, Buffer.from(b64, "base64"));
    const W = 64, H = 36;
    const gray = new Uint8Array(execFileSync("ffmpeg", ["-v", "error", "-i", f, "-vf", `scale=${W}:${H}`, "-pix_fmt", "gray", "-f", "rawvideo", "-"], { maxBuffer: 64 << 20 }));
    const nF = gray.length / (W * H);
    const luma = Array.from({ length: nF }, (_, k) => { let s = 0; for (let j = 0; j < W * H; j++) s += gray[k * W * H + j]!; return s / (W * H); });
    const pcm = new Float32Array(new Uint8Array(execFileSync("ffmpeg", ["-v", "error", "-i", f, "-map", "0:a:0", "-af", "pan=mono|c0=c0", "-ar", "48000", "-f", "f32le", "-"], { maxBuffer: 64 << 20 })).buffer);
    const onset = (t: number) => { for (let k = Math.max(0, Math.round((t - 0.06) * 48000)); k < Math.round((t + 0.1) * 48000) && k < pcm.length; k++) if (Math.abs(pcm[k]!) > 0.08) return k / 48000; return null; };
    const flash = (t: number) => { let best = -1, v = 0; for (let k = Math.max(0, Math.round(t * FPS) - 2); k <= Math.min(nF - 1, Math.round(t * FPS) + 2); k++) if (luma[k]! > v) { v = luma[k]!; best = k; } return v > 60 ? best / FPS : null; };
    const deltas: number[] = [];
    for (let k = 1; k < 16; k++) {
      const t = k * 0.5, v = flash(t), a = onset(t);
      if (v === null || a === null) throw new Error(`item ${i + 1}: marca ${t}s ausente`);
      deltas.push(Math.round((a - v) * 1000));
    }
    const worst = Math.max(...deltas.map(Math.abs));
    rows.push(`item ${i + 1}: Δ(bipe−quadro branco) em 15 marcas = ${deltas.join(", ")} ms; pior ${worst} ms`);
    expect(worst).toBeLessThanOrEqual(Math.round((1 / FPS / 2 + 0.006) * 1000));
  }
  appendFileSync(REPORT, rows.join("\n") + "\n");
  console.log(rows.join("\n"));
});
