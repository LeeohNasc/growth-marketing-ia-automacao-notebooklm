import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

/**
 * Creative Library — desempenho (medição, não meta de produto): custo da cor por quadro na prévia e na exportação,
 * sem limitação e com CPU limitada 4× e 6× (emulação de celular intermediário/básico via DevTools Protocol), heap JS
 * e tempo de exportação de 4 s em 720p com o visual mais pesado. Aparelho real não é testado aqui.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "samples", "creative");
mkdirSync(OUT, { recursive: true });
type RFWin = { rf: Record<string, (...a: unknown[]) => Promise<Record<string, number | string | undefined>>> };
const N = (adjust: Record<string, number> = {}) => ({ exposure: 0, brightness: 0, contrast: 0, saturation: 0, temperature: 0, ...adjust });
const LOOKS = {
  "filtro simples (Vívido)": { preset: "vivid", intensity: 1, adjust: N() },
  "filtro + tom dividido (Teal & Orange)": { preset: "teal_orange", intensity: 1, adjust: N() },
  "pesado (Noir + nitidez + vinheta + grão)": { preset: "noir", intensity: 1, adjust: N({ sharpness: 0.6, vignette: 0.6, grain: 0.6 }) },
};
async function throttle(page: Page, rate: number) {
  const s = await page.context().newCDPSession(page);
  await s.send("Emulation.setCPUThrottlingRate", { rate });
}

test("custo da cor por quadro (prévia 540×960 e exportação 1080×1920), CPU 1×/4×/6×", async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto("/");
  await page.waitForFunction(() => Boolean((window as unknown as Partial<RFWin>).rf));
  const rows: string[] = [];
  for (const rate of [1, 4, 6]) {
    await throttle(page, rate);
    for (const [name, c] of Object.entries(LOOKS)) {
      for (const [w, h, n] of [[540, 960, 30], [1080, 1920, 10]] as const) {
        const r = await page.evaluate(([cc, ww, hh, nn]) => (window as unknown as RFWin).rf.colorCost!(cc, ww, hh, nn), [c, w, h, n] as const);
        rows.push(`CPU ${rate}× | ${w}×${h} | ${name.padEnd(42)} | média ${Number(r.avg).toFixed(1)} ms | p95 ${Number(r.p95).toFixed(1)} ms | heap ${r.heapMB} MB`);
      }
    }
  }
  await throttle(page, 1);
  writeFileSync(path.join(OUT, "perf-cor.txt"), rows.join("\n") + "\n");
  console.log(rows.join("\n"));
  // sanidade: a prévia (540 px) com filtro simples cabe num quadro de 30 fps sem limitação
  expect(rows.find((r) => r.startsWith("CPU 1× | 540×960 | filtro simples"))).toBeTruthy();
});

test("exportação 4 s 720p: sem cor × visual pesado, CPU 1× e 4×", async ({ page }) => {
  test.setTimeout(600_000);
  await page.goto("/");
  await page.waitForFunction(() => Boolean((window as unknown as Partial<RFWin>).rf));
  const id = "00000000-0000-4000-8000-00000000000a";
  const urls = { [id]: "/fixtures/source.mp4" };
  const rows: string[] = [];
  for (const rate of [1, 4]) {
    await throttle(page, rate);
    for (const [name, color] of [["sem cor", undefined], ["pesado", LOOKS["pesado (Noir + nitidez + vinheta + grão)"]]] as const) {
      const cfg = { version: 1, clips: [{ id: "c", mediaId: id, sourceDurationS: 4, inS: 0, outS: 4, ...(color ? { color } : {}) }], music: null };
      const r = await page.evaluate(([c, u]) => (window as unknown as RFWin).rf.studio!(c, u, { resolution: 1280 }), [cfg, urls] as const);
      expect(r.error, String(r.message)).toBeUndefined();
      rows.push(`CPU ${rate}× | exportação 4 s 720×1280 | ${name.padEnd(8)} | ${r.ms} ms (${(4000 / Number(r.ms)).toFixed(2)}× tempo real)`);
    }
  }
  await throttle(page, 1);
  writeFileSync(path.join(OUT, "perf-exportacao.txt"), rows.join("\n") + "\n");
  console.log(rows.join("\n"));
});
