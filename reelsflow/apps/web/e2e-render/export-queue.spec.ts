import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

/**
 * V5.1 — Batch Export Engine: fila REAL (renderizador do Studio no Chromium, WebCodecs), Supabase falso.
 * Confere: um vídeo por vez, falha isolada, repetir só as falhas, cancelar pendentes, kit aplicado só no arquivo
 * (projeto salvo intacto), estado salvo ao recarregar, travas (direitos, espaço, celular).
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "samples", "export-queue");
mkdirSync(OUT, { recursive: true });
type Call = { op: string; args: Record<string, unknown> };
type Fake = { calls: Call[]; storage: Map<string, Blob> };

async function open(page: Page, q: string) {
  await page.goto(`/export-queue.html?${q}`);
  await page.waitForFunction(() => document.body.dataset.ready === "1");
  await page.evaluate(() => {
    // observa a fila: maior número de itens "Exportando" ao mesmo tempo
    const w = window as unknown as { __maxRunning: number };
    w.__maxRunning = 0;
    setInterval(() => {
      w.__maxRunning = Math.max(w.__maxRunning, document.querySelectorAll('[data-testid="export-item"][data-status="running"]').length);
    }, 30);
  });
}
async function selectAll(page: Page) {
  const boxes = page.getByTestId("export-projects").getByRole("checkbox");
  for (let i = 0; i < (await boxes.count()); i++) await boxes.nth(i).check();
}
/** índice (1-based) do projeto sintético do harness a partir do id */
const idx = (id: unknown) => String(Number.parseInt(String(id).slice(-12), 10) - 0xe00);
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __fake: Fake }).__fake.calls.map((c) => ({ op: c.op, args: c.args })));
async function uploaded(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const st = (window as unknown as { __fake: Fake }).__fake.storage;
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
}
/** média de cinza (0–255) de uma região do quadro em t segundos */
function region(file: string, t: number, crop: string) {
  const px = execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", `crop=${crop},scale=32:32`, "-pix_fmt", "gray", "-f", "rawvideo", "-"]);
  return [...px].reduce((a, b) => a + b, 0) / px.length;
}

test("um por vez; falha isolada; repetir refaz só a falha; resultados com Baixar/Biblioteca/Agendar", async ({ page }) => {
  test.setTimeout(240_000);
  await open(page, "n=3&fail=2&dur=2");
  await selectAll(page);
  const start = page.getByTestId("export-start");
  await expect(start).toBeDisabled(); // falta confirmar os direitos
  await page.getByTestId("export-rights").check();
  await expect(start).toBeEnabled();
  await start.click();
  await expect(page.getByTestId("export-summary")).toHaveText(/2 de 3 concluído\(s\) · 1 com falha/, { timeout: 180_000 });
  const items = page.getByTestId("export-item");
  await expect(items.nth(0)).toHaveAttribute("data-status", "done");
  await expect(items.nth(1)).toHaveAttribute("data-status", "error");
  await expect(items.nth(1)).toContainText("Não foi possível baixar");
  await expect(items.nth(2)).toHaveAttribute("data-status", "done");
  expect(await page.evaluate(() => (window as unknown as { __maxRunning: number }).__maxRunning)).toBe(1);
  // ordem no "servidor": cada item termina (attach) antes de o próximo começar; nenhum projeto é alterado
  const c = await calls(page);
  const seq = c.filter((x) => x.op === "rpc:set_studio_render_state" || x.op === "rpc:attach_studio_render").map((x) => `${x.op.slice(4)}:${idx(x.args.p_project)}:${x.args.p_state ?? ""}`);
  expect(seq).toEqual(["set_studio_render_state:1:rendering", "attach_studio_render:1:", "set_studio_render_state:3:rendering", "attach_studio_render:3:"]);
  expect(c.filter((x) => x.op === "update:studio_projects")).toHaveLength(0);
  expect(c.filter((x) => x.op === "rpc:begin_media_upload")).toHaveLength(2);
  // resultados
  await expect(items.nth(0).getByRole("link", { name: /Agendar Corte 1/ })).toHaveAttribute("href", /\/w\/teste\/create\/quick\?media=00000000-/);
  await expect(items.nth(0).getByRole("button", { name: "Baixar Corte 1" })).toBeVisible();
  await expect(items.nth(0).getByRole("link", { name: /Ver Corte 1 na Biblioteca/ })).toBeVisible();
  await page.screenshot({ path: path.join(OUT, "fila-concluida-com-falha.png"), fullPage: true });
  // repetir: só o item 2 volta para a fila; os concluídos não são refeitos
  await page.getByTestId("export-retry").click();
  await expect(items.nth(1)).toHaveAttribute("data-status", "error", { timeout: 60_000 });
  const c2 = await calls(page);
  expect(c2.filter((x) => x.op === "rpc:begin_media_upload")).toHaveLength(2);
  expect(c2.filter((x) => x.op === "select:studio_projects").map((x) => idx(x.args.id))).toEqual(expect.arrayContaining(["1", "2", "3"]));
  expect(c2.filter((x) => x.op === "select:studio_projects" && idx(x.args.id) === "1")).toHaveLength(1);
});

test("cancelar: o item em andamento para e os pendentes ficam cancelados (estado do projeto volta a rascunho)", async ({ page }) => {
  test.setTimeout(180_000);
  await open(page, "n=3&src=long-talk.mp4&dur=30");
  await selectAll(page);
  await page.getByTestId("export-rights").check();
  await page.getByTestId("export-start").click();
  const items = page.getByTestId("export-item");
  await expect(items.nth(0)).toHaveAttribute("data-status", "running", { timeout: 30_000 });
  await page.waitForTimeout(1500);
  await page.getByTestId("export-stop").click();
  for (let i = 0; i < 3; i++) await expect(items.nth(i)).toHaveAttribute("data-status", "canceled", { timeout: 30_000 });
  const c = await calls(page);
  expect(c.filter((x) => x.op === "rpc:begin_media_upload")).toHaveLength(0);
  expect(c.filter((x) => x.op === "rpc:set_studio_render_state").map((x) => x.args.p_state)).toEqual(["rendering", "draft"]);
  // os cancelados podem sair da fila ou voltar
  await items.nth(2).getByRole("button", { name: /Tirar Corte 3 da fila/ }).click();
  await expect(items).toHaveCount(2);
});

test("kit da marca + formato valem só no arquivo: logotipo no canto e 1:1, projeto salvo intacto", async ({ page }) => {
  test.setTimeout(240_000);
  // sem kit (referência)
  await open(page, "n=1&dur=2");
  await selectAll(page);
  await page.getByTestId("export-rights").check();
  await page.getByTestId("export-resolution").selectOption("1280");
  await page.getByTestId("export-format").selectOption("1:1");
  await page.getByTestId("export-start").click();
  await expect(page.getByTestId("export-item").first()).toHaveAttribute("data-status", "done", { timeout: 120_000 });
  const [plain] = await uploaded(page);
  const fPlain = path.join(OUT, "sem-kit.mp4");
  writeFileSync(fPlain, Buffer.from(plain!, "base64"));
  // com kit (logotipo no canto superior direito) e formato 1:1
  await page.evaluate(() => localStorage.clear());
  await open(page, "n=1&dur=2");
  await selectAll(page);
  await page.getByTestId("export-kit").selectOption({ label: "Kit Teste" });
  await page.getByTestId("export-format").selectOption("1:1");
  await expect(page.getByText("os projetos salvos não mudam")).toBeVisible();
  await page.getByTestId("export-resolution").selectOption("1280");
  await page.getByTestId("export-rights").check();
  await page.getByTestId("export-start").click();
  await expect(page.getByTestId("export-item").first()).toHaveAttribute("data-status", "done", { timeout: 120_000 });
  const [kit] = await uploaded(page);
  const fKit = path.join(OUT, "com-kit-1x1.mp4");
  writeFileSync(fKit, Buffer.from(kit!, "base64"));
  const dims = (f: string) => execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", f], { encoding: "utf8" }).trim();
  expect(dims(fPlain)).toBe("720,720"); // o projeto é 9:16; o formato escolhido vale só no arquivo
  expect(dims(fKit)).toBe("720,720");
  const c = await calls(page);
  expect(c.filter((x) => x.op === "update:studio_projects")).toHaveLength(0);
  // variante (kit/formato): vai para a Biblioteca, mas não substitui o vídeo ligado ao projeto
  expect(c.filter((x) => x.op === "rpc:begin_media_upload")).toHaveLength(1);
  expect(c.filter((x) => x.op === "rpc:attach_studio_render" || x.op === "rpc:set_studio_render_state")).toHaveLength(0);
  // o logotipo aparece no canto superior direito; o canto oposto não muda
  const tr = region(fKit, 1, "iw*0.16:ih*0.05:iw*0.79:ih*0.045");
  const trRef = region(fPlain, 1, "iw*0.16:ih*0.05:iw*0.79:ih*0.045");
  const bl = region(fKit, 1, "iw*0.25:ih*0.25:0:ih*0.72");
  const blRef = region(fPlain, 1, "iw*0.25:ih*0.25:0:ih*0.72");
  console.log(`canto sup. direito: com kit ${tr.toFixed(1)} / sem ${trRef.toFixed(1)} · canto inf. esquerdo: com kit ${bl.toFixed(1)} / sem ${blRef.toFixed(1)}`);
  expect(Math.abs(tr - trRef)).toBeGreaterThan(8);
  expect(Math.abs(bl - blRef)).toBeLessThan(3);
});

test("recarregar no meio: concluídos ficam, o item interrompido volta para a fila e nada recomeça sozinho", async ({ page }) => {
  test.setTimeout(240_000);
  await open(page, "n=3&dur=2");
  await selectAll(page);
  await page.getByTestId("export-rights").check();
  await page.getByTestId("export-start").click();
  const items = page.getByTestId("export-item");
  await expect(items.nth(0)).toHaveAttribute("data-status", "done", { timeout: 120_000 });
  await expect(items.nth(1)).toHaveAttribute("data-status", "running", { timeout: 30_000 });
  page.on("dialog", (d) => void d.accept());
  await page.reload();
  await page.waitForFunction(() => document.body.dataset.ready === "1");
  await expect(page.getByText("A fila anterior foi interrompida")).toBeVisible();
  await expect(items.nth(0)).toHaveAttribute("data-status", "done");
  await expect(items.nth(1)).toHaveAttribute("data-status", "pending");
  await expect(items.nth(1)).toContainText("(interrompido)");
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => (window as unknown as { __fake: Fake }).__fake.calls.length)).toBe(0); // não retomou sozinho
  await page.getByTestId("export-resume").click();
  await expect(page.getByTestId("export-summary")).toHaveText(/3 de 3 concluído/, { timeout: 180_000 });
  const c = await calls(page);
  expect(c.filter((x) => x.op === "rpc:begin_media_upload")).toHaveLength(2); // o item 1 não foi refeito
});

test("travas: sem espaço não começa; celular exige aceite do modo experimental", async ({ page }) => {
  await open(page, "n=10&full=1");
  await selectAll(page);
  await page.getByTestId("export-rights").check();
  await expect(page.getByTestId("export-estimate")).toContainText("não cabe");
  await expect(page.getByTestId("export-start")).toBeDisabled();
  await page.evaluate(() => localStorage.clear());
  await open(page, "n=2&mobile=1");
  await expect(page.getByTestId("export-warning").first()).toContainText("experimental");
  await selectAll(page);
  await page.getByTestId("export-rights").check();
  await expect(page.getByTestId("export-start")).toBeDisabled();
  if (process.env.BETA_DESKTOP_ONLY === "1") {
    // beta controlado: no celular não há aceite possível; segue bloqueado
    await expect(page.getByTestId("export-desktop-only")).toBeVisible();
    await expect(page.getByTestId("export-mobile-ok")).toHaveCount(0);
    await expect(page.getByTestId("export-start")).toBeDisabled();
  } else {
    await expect(page.getByTestId("export-desktop-only")).toHaveCount(0);
    await page.getByTestId("export-mobile-ok").check();
    await expect(page.getByTestId("export-start")).toBeEnabled();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(OUT, "celular-aviso.png"), fullPage: true });
});
