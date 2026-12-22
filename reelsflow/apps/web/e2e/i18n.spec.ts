import { expect, test, type Page } from "@playwright/test";

/** Idioma da interface (Fase 1: site, entrada e menu). Sem backend: cobre o que não depende de login. */
const pick = async (page: Page, name: RegExp | string, option: string) => {
  await page.getByRole("button", { name }).first().click();
  await page.getByRole("menuitemradio", { name: option }).click();
};

test.describe("idiomas", () => {
  test("português é o padrão, sem detecção automática pelo navegador", async ({ browser }) => {
    test.skip(process.env.ZELLON_LANDING_V5 === "1", "home anterior: substituída pela Landing V5 neste build; coberta no build sem a flag (equivalente V5 em landing-v5.spec)");
    const ctx = await browser.newContext({ locale: "en-US", extraHTTPHeaders: { "accept-language": "en-US,en;q=0.9" } });
    const page = await ctx.newPage();
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Da ideia à publicação. Tudo sob seu controle.");
    await ctx.close();
  });

  test("trocar para inglês e espanhol traduz o site, persiste e chega à entrada", async ({ page }) => {
    test.skip(process.env.ZELLON_LANDING_V5 === "1", "home anterior: substituída pela Landing V5 neste build; coberta no build sem a flag (equivalente V5 em landing-v5.spec)");
    await page.goto("/");
    await pick(page, /Idioma da interface/, "English");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("From idea to post. Fully in your control.");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page).toHaveTitle("Zellon AI · From idea to post. Fully in your control.");
    await expect(page.locator("#planos")).toContainText("aren't available yet");
    // Persiste em outra página e após recarregar.
    await page.goto("/login");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in");
    await expect(page.getByLabel("Email")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in");

    await pick(page, /Interface language/, "Español");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Iniciar sesión");
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await page.goto("/signup");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Crear cuenta");
    await expect(page.getByText("(documentos disponibles en portugués)")).toBeVisible();

    await pick(page, /Idioma de la interfaz/, "Português");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Criar conta");
    await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
  });

  test("mensagens de validação seguem o idioma", async ({ page }) => {
    await page.goto("/signup");
    await pick(page, /Idioma da interface/, "English");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Create account");
    await page.getByLabel("Name").fill("Teste");
    await page.getByLabel("Email").fill("not-an-email");
    await page.getByLabel("Password").fill("short");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Invalid email.")).toBeVisible();
    await expect(page.getByText("Password must be at least 8 characters.")).toBeVisible();
  });

  test("Termos e Privacidade ficam em português, com aviso no idioma escolhido", async ({ page }) => {
    await page.goto("/privacy");
    await expect(page.locator("[data-legal-language-notice]")).toHaveCount(0);
    await pick(page, /Idioma da interface/, "English");
    const notice = page.locator("[data-legal-language-notice]");
    await expect(notice).toContainText("Document available in Portuguese only");
    await expect(notice).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Política de Privacidade");
    await expect(page.locator("main")).toHaveAttribute("lang", "pt-BR");
    await page.goto("/terms");
    await expect(page.locator("[data-legal-language-notice]")).toContainText("only valid one");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Termos de Uso");
  });

  test("cookie de idioma inválido cai para português", async ({ page, context }) => {
    await context.addCookies([{ name: "zellon_locale", value: "fr", url: "http://127.0.0.1:3100" }]);
    await page.goto("/login");
    await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Entrar");
  });

  test("sem rolagem horizontal em inglês e espanhol", async ({ page, context }) => {
    for (const value of ["en", "es"]) {
      await context.addCookies([{ name: "zellon_locale", value, url: "http://127.0.0.1:3100" }]);
      for (const path of ["/", "/login", "/signup", "/forgot-password", "/privacy"]) {
        await page.goto(path);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `${value} ${path}`).toBeLessThanOrEqual(0);
      }
    }
  });
});
