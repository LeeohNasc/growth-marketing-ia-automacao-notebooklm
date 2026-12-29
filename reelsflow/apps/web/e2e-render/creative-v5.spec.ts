import { expect, test } from "@playwright/test";

/**
 * Creative Productivity V5.0 (interface real, Supabase falso):
 *  - atalhos: tela de ajuda ("?"), marcador (M) e nenhum atalho enquanto digita;
 *  - reutilização de transcrição salva no Studio (sem IA) e informação nos Cortes automáticos;
 *  - kit da marca no Studio: lista do que muda, aplicação explícita e desfazer.
 */
const markerBtn = (page: import("@playwright/test").Page) => page.getByRole("button", { name: /marcador local/, includeHidden: true });
const markerCount = async (page: import("@playwright/test").Page) => Number((await markerBtn(page).getAttribute("title"))?.match(/(\d+)\//)?.[1] ?? -1);

test("V5.0 — atalhos: ajuda, marcador com M e nada ao digitar", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/studio-workspace.html");
  await expect(page.getByTestId("timeline")).toBeVisible();
  await page.evaluate(() => localStorage.clear());
  // ajuda pelo botão e pelo "?"
  await page.getByTestId("studio-shortcuts-open").click();
  const dlg = page.getByTestId("studio-shortcuts");
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText("Dividir o clipe");
  await expect(dlg).toContainText("marcador");
  await page.keyboard.press("Escape");
  await expect(dlg).toBeHidden();
  await page.locator("body").press("Shift+?");
  await expect(dlg).toBeVisible();
  // com a ajuda aberta, M não age por trás do diálogo
  const before = await markerCount(page);
  await page.keyboard.press("m");
  expect(await markerCount(page)).toBe(before);
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);
  // M fora de campos adiciona e remove o marcador no instante atual
  await page.locator("body").press("m");
  await expect.poll(() => markerCount(page)).toBe(before + 1);
  await page.locator("body").press("m");
  await expect.poll(() => markerCount(page)).toBe(before);
  // digitando num campo: "m", "s" e espaço viram texto, não comandos
  await page.getByRole("tab", { name: "Vídeos", exact: true }).click();
  const field = page.getByLabel("Buscar vídeos da Biblioteca");
  await field.click();
  const clips = await page.getByTestId("timeline").getByRole("button", { name: /Clipe \d+:/ }).count();
  await page.keyboard.type("ms m");
  expect(await markerCount(page)).toBe(before);
  expect(await page.getByTestId("timeline").getByRole("button", { name: /Clipe \d+:/ }).count()).toBe(clips);
  await expect(field).toHaveValue("ms m");
  await expect(dlg).toBeHidden();
});

test("V5.0 — Studio reutiliza a transcrição salva do mesmo arquivo, sem IA e com desfazer", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/studio-workspace.html?old-transcript");
  await expect(page.getByTestId("timeline")).toBeVisible();
  await page.getByRole("tab", { name: "Legendas" }).click();
  const info = page.getByTestId("captions-saved-info");
  await expect(info).toContainText("Transcrição salva deste arquivo");
  await expect(info).toContainText("2 trechos");
  await expect(info).toContainText("sem tempo por palavra");
  await expect(info).toContainText("não consome cota");
  const calls = () => page.evaluate(() => (window as unknown as { __fake: { calls: { op: string }[] } }).__fake.calls.map((c) => c.op));
  const before = await calls();
  await page.getByTestId("captions-use-saved").click();
  await expect(page.getByText("Agora", { exact: true }).first()).toBeVisible();
  // nenhuma chamada de transcrição/IA (só leituras e salvamento das legendas)
  const after = (await calls()).slice(before.length);
  expect(after.filter((op) => /transcri|translate|ai/i.test(op))).toEqual([]);
  // havia uma legenda manual: Ctrl+Z volta a ela (a transcrição salva não substituiu nada sem pedido)
  await expect(page.getByText("Legenda de teste")).toHaveCount(0);
  await page.locator("body").press("Control+z");
  await expect(page.getByText("Legenda de teste").first()).toBeVisible();
});

test("V5.0 — kit da marca no Studio: mostra o que muda, aplica só quando pedido e desfaz", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/studio-workspace.html?brand");
  await expect(page.getByTestId("timeline")).toBeVisible();
  await page.getByRole("tab", { name: "Legendas" }).click();
  const preset = page.getByTestId("captions-preset");
  const original = await preset.inputValue();
  await page.getByTestId("studio-brand-open").click();
  const dlg = page.getByTestId("studio-brand");
  await expect(dlg).toBeVisible();
  // sem logotipo: marca-d'água indisponível; textos fora por padrão
  await expect(page.getByTestId("studio-brand-watermark")).toBeDisabled();
  await expect(page.getByTestId("studio-brand-texts")).not.toBeChecked();
  const changes = page.getByTestId("studio-brand-changes");
  await expect(changes).toContainText("Vai mudar");
  // só abrir o diálogo não muda nada
  await expect(preset).toHaveValue(original);
  await page.getByTestId("studio-brand-texts").check();
  await expect(changes).toContainText(/texto/i);
  await page.getByTestId("studio-brand-apply").click();
  await expect(page.getByTestId("studio-brand-undo")).toBeVisible();
  await expect(changes).toContainText("Nada a mudar");
  await page.getByTestId("studio-brand-undo").click();
  await expect(changes).toContainText("Vai mudar");
  await page.keyboard.press("Escape");
  await expect(preset).toHaveValue(original);
  // aplicar de novo e desfazer pelo Ctrl+Z (histórico normal do editor)
  await page.getByTestId("studio-brand-open").click();
  await page.getByTestId("studio-brand-apply").click();
  await page.keyboard.press("Escape");
  await expect(preset).toHaveValue("bold");
  await page.locator("body").press("Control+z");
  await expect(preset).toHaveValue(original);
});

test("V5.0 — Cortes automáticos informam a transcrição salva reutilizável (versão do arquivo e tempos)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/autoclips.html");
  const info = page.getByTestId("clips-saved-info");
  await expect(info).toContainText("trechos");
  await expect(info).toContainText("sem tempo por palavra");
  await expect(info).toContainText("sem consumo de cota");
  await expect(page.getByTestId("clips-use-saved")).toBeEnabled();
});
