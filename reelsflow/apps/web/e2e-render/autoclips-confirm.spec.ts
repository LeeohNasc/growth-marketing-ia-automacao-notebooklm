import { expect, test } from "@playwright/test";

// V4 2.2: no Auto Clips, a legenda automática só vira projeto/MP4 depois que o próprio cliente confirma o texto.
test("Auto Clips: gerar fica bloqueado até o cliente confirmar o texto das legendas", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const paid: string[] = [];
  await page.route(/\/api\/studio\/(transcribe|clips)/, (r) => { paid.push(r.request().url()); return r.abort(); });
  await page.goto("/autoclips.html");
  await page.getByTestId("clips-use-saved").click();
  await expect(page.getByTestId("clips-transcript-ok")).toBeVisible();
  await expect(page.getByTestId("clips-word-times")).toContainText("estimados"); // transcrição sem tempos por palavra
  await page.getByTestId("clips-find").click();
  const items = page.getByTestId("clips-list").getByRole("listitem");
  await expect(items.first()).toBeVisible();
  const first = items.first();
  if (!(await first.getByRole("button", { pressed: true }).count())) await first.getByRole("button", { pressed: false }).filter({ hasText: /Aprovar|Usar/ }).first().click();
  const gen = page.getByTestId("clips-generate");
  const conf = page.getByTestId("clips-captions-confirm").locator("input");
  await expect(conf).not.toBeChecked();
  await expect(gen).toBeDisabled();
  // o texto que será gravado aparece para revisão
  await page.getByTestId("clips-captions-text").first().evaluate((d) => ((d as HTMLDetailsElement).open = true));
  await expect(page.getByTestId("clips-captions-text").first()).toContainText(/semana|tarefas|prioridade/);
  await conf.check();
  await expect(gen).toBeEnabled();
  // mudar os cortes aprovados muda o texto → a confirmação é pedida de novo
  expect(await items.count()).toBeGreaterThan(1);
  const second = items.nth(1);
  {
    await second.getByRole("button", { pressed: false }).filter({ hasText: /Aprovar|Usar/ }).first().click();
    await expect(conf).not.toBeChecked();
    await expect(gen).toBeDisabled();
  }
  expect(paid).toEqual([]); // nenhuma chamada paga
});
