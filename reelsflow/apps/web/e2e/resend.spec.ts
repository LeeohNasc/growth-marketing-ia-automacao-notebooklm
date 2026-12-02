import { expect, test } from "@playwright/test";

// Reenvio do e-mail de confirmação (PR #12). Arquivo próprio para não colidir com outros PRs que acrescentam em public.spec.ts.
test.describe("reenvio do e-mail de confirmação", () => {
  test("cadastro: formulário de reenvio, validação e Auth indisponível sem falso sucesso", async ({ page }) => {
    await page.goto("/check-email?type=signup");
    await page.getByText("Não recebeu o e-mail?").click();
    const email = page.getByLabel("E-mail do cadastro");
    await expect(email).toBeVisible();
    await email.fill("nao-e-email");
    await page.getByRole("button", { name: "Reenviar e-mail de confirmação" }).click();
    await expect(page.getByText("E-mail inválido.")).toBeVisible();
    await email.fill("alguem@exemplo.test");
    await page.getByRole("button", { name: "Reenviar e-mail de confirmação" }).click();
    // Nesta suíte o Auth está inacessível: a tela não pode dizer que enviou.
    await expect(page.getByText("O envio de e-mails está indisponível agora.", { exact: false })).toBeVisible();
    await expect(page.getByText("enviamos um novo link", { exact: false })).toHaveCount(0);
  });

  test("recuperação de senha: oferece pedir um novo link", async ({ page }) => {
    await page.goto("/check-email?type=recovery");
    await expect(page.getByRole("link", { name: "Pedir um novo link" })).toHaveAttribute("href", "/forgot-password");
    await expect(page.getByText("Não recebeu o e-mail?")).toHaveCount(0);
  });
});
