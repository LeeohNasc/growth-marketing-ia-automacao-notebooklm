import { expect, test, type Page } from "@playwright/test";

/**
 * Landing V5 na rota "/". Só roda com o build feito com ZELLON_LANDING_V5=1 (ver next.config.ts);
 * sem a flag, a home React anterior continua valendo e é coberta por public.spec.ts e i18n.spec.ts.
 */
/**
 * O proxy (sessão do Supabase + proteção de rotas) não roda nos arquivos de /zellon-landing-pro/. Estes testes provam que
 * isso não abre rotas privadas nem tira os cabeçalhos de segurança — valem com e sem a flag.
 */
test.describe("landing V5 × proxy", () => {
  for (const path of ["/w", "/w/qualquer/create/studio/1", "/account", "/onboarding", "/reset-password"]) {
    test(`rota privada ${path} continua exigindo login`, async ({ request }) => {
      const res = await request.get(path, { maxRedirects: 0 });
      expect([302, 303, 307, 308]).toContain(res.status());
      expect(res.headers()["location"] ?? "").toMatch(/\/login(\?|$)/);
    });
  }
  test("caminhos que imitam o prefixo da landing não escapam do proxy", async ({ request }) => {
    for (const path of ["/zellon-landing-pro/../w", "/zellon-landing-pro/%2e%2e/w", "/zellon-landing-prox/w", "/w/zellon-landing-pro/assets/app.js"]) {
      const res = await request.get(path, { maxRedirects: 0 });
      // ou o proxy manda para o login, ou a rota simplesmente não existe — nunca 200 com conteúdo privado
      if (res.status() !== 404) expect(res.headers()["location"] ?? "", path).toMatch(/\/login(\?|$)/);
    }
  });
  test("arquivos da landing mantêm os cabeçalhos de segurança e não tocam em cookies", async ({ request }) => {
    for (const path of ["/zellon-landing-pro/index.html", "/zellon-landing-pro/assets/app.js", "/zellon-landing-pro/assets/locale.js"]) {
      const res = await request.get(path);
      expect(res.status(), path).toBe(200);
      expect(res.headers()["content-security-policy"], path).toContain("default-src 'self'");
      expect(res.headers()["x-frame-options"], path).toBe("DENY");
      expect(res.headers()["set-cookie"], path).toBeUndefined();
    }
  });
});


const ALLOWED = new Set(["/", "/signup", "/login", "/privacy", "/terms"]);
const H1 = { "pt-BR": "Crie, edite e publique.", en: "Create, edit and publish.", es: "Crea, edita y publica." };

const img_ = (page: Page) => page.locator("#demo-image");

function watchErrors(page: Page) {
  const errs: string[] = [];
  page.on("pageerror", (e) => errs.push(e.message));
  page.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  page.on("response", (r) => r.status() >= 400 && errs.push(`${r.status()} ${r.url()}`));
  return errs;
}

test.describe("landing V5", () => {
  test.skip(process.env.ZELLON_LANDING_V5 !== "1", "landing V5 desligada neste build");
  test("GET / entrega a V5 sem redirecionar, com cabeçalhos de segurança", async ({ request }) => {
    const res = await request.get("/", { maxRedirects: 0 });
    expect(res.status()).toBe(200);
    expect(res.headers()["x-frame-options"]).toBe("DENY");
    expect(res.headers()["content-security-policy"]).toContain("default-src 'self'");
    const html = await res.text();
    expect(html).toContain('<html lang="pt-BR"');
    expect(html).toContain("zellon-vsl-60s.mp4");
  });

  test("português é o padrão, sem detecção automática pelo navegador", async ({ browser }) => {
    const ctx = await browser.newContext({ locale: "en-US", extraHTTPHeaders: { "accept-language": "en-US,en;q=0.9" } });
    const page = await ctx.newPage();
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
    await ctx.close();
  });

  test("conteúdo, assets e links internos", async ({ page, request }) => {
    const errs = watchErrors(page);
    await page.goto("/");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(H1["pt-BR"]);
    const refs = await page.evaluate(() =>
      [...document.querySelectorAll("[href],[src],[poster],[data-src]")].flatMap((el) =>
        ["href", "src", "poster", "data-src"].map((k) => el.getAttribute(k)).filter((v): v is string => Boolean(v)),
      ),
    );
    const assets = [...new Set(refs.filter((r) => r.startsWith("/zellon-landing-pro/")))];
    expect(assets.length).toBeGreaterThan(15);
    for (const a of assets) expect((await request.get(a)).status(), a).toBe(200);
    for (const r of refs.filter((r) => !r.startsWith("/zellon-landing-pro/") && !r.startsWith("#"))) expect(ALLOWED.has(r), r).toBe(true);
    // Imagens carregadas de fato (não só respondendo 200).
    await page.evaluate(() => document.querySelectorAll("img").forEach((i) => (i.loading = "eager")));
    await expect.poll(() => page.evaluate(() => [...document.images].filter((i) => !i.complete || i.naturalWidth === 0).length)).toBe(0);
    expect(errs).toEqual([]);
  });

  test("VSL de 60 s carrega e toca, com legendas nos três idiomas", async ({ page }) => {
    await page.goto("/");
    const video = page.locator("#product-film");
    await video.scrollIntoViewIfNeeded();
    const state = await video.evaluate(async (v: HTMLVideoElement) => {
      v.muted = true;
      await v.play();
      await new Promise((r) => setTimeout(r, 1500));
      const out = { duration: v.duration, time: v.currentTime, err: v.error?.code ?? null, tracks: [...v.textTracks].map((t) => t.language) };
      v.pause();
      return out;
    });
    expect(state.err).toBeNull();
    expect(Math.round(state.duration)).toBe(60);
    expect(state.time).toBeGreaterThan(0.3);
    expect(state.tracks.sort()).toEqual(["en", "es", "pt-BR"]);
  });

  test("abas do produto, tema e ampliação de tela", async ({ page, isMobile }) => {
    await page.goto("/");
    const img = page.locator("#demo-image");
    await page.getByRole("tab", { name: "Calendário" }).click();
    await expect(img).toHaveAttribute("src", /calendario\.webp$/);
    await page.getByRole("tab", { name: "Calendário" }).press("ArrowRight");
    await expect(page.getByRole("tab", { name: "Editor de vídeo" })).toHaveAttribute("aria-selected", "true");
    const theme = await page.locator("html").getAttribute("data-theme");
    if (isMobile) {
      await page.locator(".mobile-menu summary").click();
      await page.locator(".mobile-theme").click();
    } else await page.locator("#theme-toggle").click();
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", theme ?? "");
    for (const [tab, img] of [["Auto Clips", "clips"], ["Card Editorial", "card"], ["Legendas", "legendas"], ["Biblioteca", "biblioteca"], ["Tela Dividida", "estudio"]]) {
      await page.getByRole("tab", { name: tab }).click();
      await expect(img_(page)).toHaveAttribute("src", new RegExp(`${img}\\.webp$`));
    }
    await page.locator('[data-zoom="studio-image"]').click();
    await expect(page.locator("#image-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#image-dialog")).toBeHidden();
  });

  test("CTAs levam ao cadastro e ao login reais", async ({ page, isMobile }) => {
    await page.goto("/");
    await page.locator('.actions a[href="/signup"]').click();
    await expect(page).toHaveURL(/\/signup$/);
    await expect(page.locator('input[type="email"]')).toBeVisible();
    await page.goto("/");
    if (isMobile) await page.locator(".mobile-menu summary").click();
    await page.locator(isMobile ? '.mobile-nav a[href="/login"]' : 'a.login[href="/login"]').click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.locator('input[type="password"]')).toBeVisible();
    await page.goto("/");
    await page.locator('.footer a[href="/privacy"]').click();
    await expect(page).toHaveURL(/\/privacy$/);
  });

  test("idiomas: escolha vale para / e para o app", async ({ page, isMobile }) => {
    const pick = async (lang: string) => {
      if (isMobile) {
        await page.locator(".mobile-menu summary").click();
        await page.locator(`.language-mobile a[hreflang="${lang}"]`).click();
      } else await page.locator(`.language a[hreflang="${lang}"]`).click();
    };
    await page.goto("/");
    await pick("en");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(H1.en);
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await page.goto("/signup");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await page.goto("/");
    await pick("es");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(H1.es);
    await page.goto("/login");
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await page.goto("/");
    await pick("pt-BR");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(H1["pt-BR"]);
  });

  for (const width of [320, 390, 768, 1024, 1366, 1920]) {
    test(`sem rolagem horizontal em ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      for (const path of ["/", "/zellon-landing-pro/en/index.html", "/zellon-landing-pro/es/index.html"]) {
        await page.goto(path);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, path).toBeLessThanOrEqual(0);
      }
    });
  }
});
