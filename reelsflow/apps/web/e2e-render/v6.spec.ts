import { expect, test } from "@playwright/test";

/**
 * V6.0 — a análise por IA do Auto Clips exige escolha consciente: vem desmarcada, mostra o consumo de cota antes,
 * e sem marcar nenhuma chamada de IA é feita (a seleção automática local continua funcionando).
 */
test("Auto Clips: IA desmarcada por padrão, cota visível antes, nenhuma chamada sem escolha", async ({ page }) => {
  const aiCalls: string[] = [];
  await page.route("**/api/ai/usage*", (r) => r.fulfill({ json: { ok: true, configured: true, enabled: true, can_use: true, user_day_used: 2, user_day_limit: 10, workspace_month_used: 5, workspace_month_limit: 100 } }));
  await page.route("**/api/studio/clips*", (r) => { aiCalls.push(r.request().url()); return r.fulfill({ status: 503, json: { ok: false, code: "disabled" } }); });
  await page.goto("/autoclips.html?ai=1");
  await page.waitForFunction(() => document.body.dataset.ready === "1");
  await page.getByTestId("clips-use-saved").click();
  await expect(page.getByTestId("clips-transcript-ok")).toBeVisible();
  const box = page.getByTestId("clips-use-ai");
  await expect(box).not.toBeChecked();
  await expect(page.getByTestId("clips-ai-quota")).toContainText("Restam 8 de 10 hoje");
  await expect(page.getByTestId("clips-ai-quota")).toContainText("workspace: 5 de 100 no mês");
  await expect(page.getByTestId("clips-ai-quota")).toContainText("não consome cota");
  await page.getByTestId("clips-find").click();
  await expect(page.getByTestId("clips-list").getByRole("listitem").first()).toBeVisible({ timeout: 30_000 });
  expect(aiCalls).toHaveLength(0);
  // marcando conscientemente, a chamada acontece (aqui o servidor de teste recusa e a seleção automática assume)
  await box.check();
  await page.getByTestId("clips-find").click();
  await expect.poll(() => aiCalls.length, { timeout: 30_000 }).toBeGreaterThan(0);
});

test("Auto Clips: cota esgotada bloqueia a IA e mantém a seleção automática", async ({ page }) => {
  await page.route("**/api/ai/usage*", (r) => r.fulfill({ json: { ok: true, configured: true, enabled: true, can_use: true, user_day_used: 10, user_day_limit: 10 } }));
  await page.goto("/autoclips.html?ai=1");
  await page.waitForFunction(() => document.body.dataset.ready === "1");
  await expect(page.getByTestId("clips-use-ai")).toBeDisabled();
  await expect(page.getByTestId("clips-ai-quota")).toContainText("cota de IA de hoje acabou");
});

test("Fila de exportação: estado salvo de um usuário não aparece para outro no mesmo navegador", async ({ page }) => {
  await page.goto("/export-queue.html?n=2&user=00000000-0000-4000-8000-0000000000a1");
  await page.waitForFunction(() => document.body.dataset.ready === "1");
  await page.evaluate(() => {
    const ws = "workspace-sintetico";
    const q = { version: 1, createdAt: "2026-12-30T00:00:00Z", options: { brandKitId: null, format: null, resolution: 1920 }, items: [{ id: "00000000-0000-4000-8000-000000003585", title: "Corte 1", status: "pending", progress: 0 }] };
    localStorage.setItem(`zellon:export-queue:v2:00000000-0000-4000-8000-0000000000a1:${ws}`, JSON.stringify(q));
    localStorage.setItem(`zellon:export-queue:${ws}`, JSON.stringify(q)); // formato antigo (V5.1)
  });
  // outro usuário: não vê a fila
  await page.goto("/export-queue.html?n=2&user=00000000-0000-4000-8000-0000000000b2");
  await page.waitForFunction(() => document.body.dataset.ready === "1");
  await page.waitForTimeout(500);
  await expect(page.getByTestId("export-queue-list")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("zellon:export-queue:workspace-sintetico"))).toBeNull(); // chave antiga descartada
  // o dono: vê a fila interrompida
  await page.goto("/export-queue.html?n=2&user=00000000-0000-4000-8000-0000000000a1");
  await page.waitForFunction(() => document.body.dataset.ready === "1");
  await expect(page.getByTestId("export-queue-list")).toBeVisible();
});
