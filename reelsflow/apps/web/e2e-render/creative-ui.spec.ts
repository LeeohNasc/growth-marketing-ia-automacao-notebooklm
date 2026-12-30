import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

/**
 * Creative Library na interface REAL (componentes da aplicação; Supabase falso, sem rede):
 * Editor de vídeo (Studio) e Card Editorial — filtro, intensidade, antes/depois, restaurar, fonte —
 * e o que é gravado no projeto. Também gera as capturas de tela do relatório.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "samples", "creative-shots");
mkdirSync(OUT, { recursive: true });
const FX = path.join(__dirname, "site", "fixtures");
const WS = "11111111-1111-4111-8111-111111111111";

test.use({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });

test("Editor de vídeo: filtro por trecho, intensidade, antes/depois, restaurar e vídeo completo", async ({ page }) => {
  await page.goto("/studio-workspace.html");
  await page.waitForSelector("body[data-ready='1']", { state: "attached" });
  const tl = page.getByTestId("timeline");
  await tl.getByRole("button", { name: /Clipe 1:/ }).click();
  const videos = page.getByRole("tab", { name: "Vídeos", exact: true });
  if ((await videos.getAttribute("aria-selected")) !== "true") await videos.click();
  const look = page.locator("#studio-clip-color [data-creative-look]");
  await expect(look).toBeVisible();
  // 5 categorias × 6 filtros (+ Original)
  // V3: Favoritos e Recentes antes das 5 categorias; busca sem acento
  await expect(look.getByRole("tab")).toHaveCount(7);
  await expect(look.getByRole("tab", { name: /Favoritos/ })).toBeVisible();
  await expect(look.getByRole("tab", { name: "Recentes" })).toBeVisible();
  await look.getByLabel("Buscar filtro").fill("retro");
  await expect(look.locator("[data-filter]:not([data-filter='none'])").first()).toBeVisible();
  await look.getByLabel("Buscar filtro").fill("");
  for (const cat of ["Natural", "Cinema", "Retrô", "Estilo", "Preto e branco"]) {
    await look.getByRole("tab", { name: cat }).click();
    await expect(look.locator("[data-filter]:not([data-filter='none'])")).toHaveCount(6);
  }
  await look.getByRole("tab", { name: "Cinema" }).click();
  await look.locator("[data-filter='teal_orange']").click();
  await expect(look.locator("[data-filter='teal_orange']")).toHaveAttribute("aria-pressed", "true");
  await look.getByRole("slider", { name: /Intensidade/ }).fill("0.7");
  await page.locator("#studio-clip-color").scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, "1-editor-video-filtro.png") });
  // ajustes (15) e antes/depois
  await expect(look.getByRole("slider")).toHaveCount(16); // intensidade + 15 ajustes
  await look.getByRole("slider", { name: /Contraste/ }).fill("0.3");
  await look.getByRole("button", { name: "Antes/depois" }).click();
  await expect(look.getByRole("button", { name: "Antes/depois" })).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, "2-editor-video-antes-depois.png") });
  await look.getByRole("button", { name: "Antes/depois" }).click();
  // restaurar ajustes mantém o filtro
  await look.getByRole("button", { name: "Restaurar ajustes" }).click();
  await expect(look.getByRole("slider", { name: /Contraste/ })).toHaveValue("0");
  await expect(look.locator("[data-filter='teal_orange']")).toHaveAttribute("aria-pressed", "true");
  // vídeo completo: o clipe 2 recebe o mesmo filtro
  await look.getByRole("button", { name: "Aplicar ao vídeo completo" }).click();
  await tl.getByRole("button", { name: /Clipe 2:/ }).click();
  await look.getByRole("tab", { name: "Cinema" }).click();
  await expect(look.locator("[data-filter='teal_orange']")).toHaveAttribute("aria-pressed", "true");
  // Original: remove tudo do trecho
  await look.getByRole("button", { name: "Original", exact: true }).and(look.locator(":not([data-filter])")).click();
  await expect(look.locator("[data-filter='none']")).toHaveAttribute("aria-pressed", "true");
});

test("Editor de vídeo: seletor com as 15 fontes e amostra com acentos", async ({ page }) => {
  await page.goto("/studio-workspace.html");
  await page.waitForSelector("body[data-ready='1']", { state: "attached" });
  await page.getByTestId("timeline").getByRole("button", { name: "Texto: Texto de teste" }).click();
  const picker = page.locator("[data-font-picker]").first();
  await picker.getByRole("button").first().click();
  const list = picker.getByRole("listbox");
  await expect(list.getByRole("option")).toHaveCount(15);
  await expect(list.getByRole("option").first()).toContainText("Ação já! Ótimo é você");
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, "3-editor-video-fontes.png") });
  await list.locator("[data-font='bungee']").click();
  await expect(picker.getByRole("button").first()).toContainText("Bungee");
});

const baseCard = (over: Record<string, unknown> = {}) => ({
  id: "22222222-2222-4222-8222-222222222222", workspace_id: WS, created_by: null, template_type: "editorial_card", template_version: 1, title: "Card de teste",
  page_name: "Pipocou", username: "pipocoumemes", headline: "", caption: null, hashtags: [], format: "feed", media_kind: "image", fit: "cover",
  style: {}, focal: [], avatar_path: null, media_paths: [], media_meta: {}, social_account_id: null, render_status: "draft",
  render_error: null, rendered_media_id: null, render_started_at: null, rendered_at: null, created_at: "", updated_at: "", ...over,
});
const fakeCard = (page: Page) => page.evaluate(() => (window as unknown as { __fake: { card: Record<string, unknown> } }).__fake.card);

test("Card Editorial: filtro só na mídia, fonte da manchete, salvar e arquivo final", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/editor.html");
  await page.waitForSelector("body[data-ready='1']", { state: "attached" });
  await page.evaluate(
    ([c, ws]) => (window as unknown as { mountEditor: (p: unknown) => void }).mountEditor({ slug: "leeoh", workspaceId: ws, canEdit: true, card: c, sourceUrls: { avatar: null, media: [], logo: null }, accounts: [], renderedUrl: null }),
    [baseCard(), WS] as const,
  );
  await page.getByLabel("Foto do perfil (recorte redondo central)").setInputFiles(path.join(FX, "avatar.png"));
  await page.getByLabel("Texto do card").fill("🚨 VEJA | Câmara aprova projeto e votação vira assunto; ação começa já");
  await page.getByLabel("Arquivo da foto").setInputFiles(path.join(FX, "photo1.jpg"));
  await expect(page.getByText("Envie a foto.")).toHaveCount(0);
  // fonte da manchete
  const picker = page.locator("[data-font-picker]").first();
  await picker.getByRole("button").first().click();
  await picker.locator("[data-font='bungee']").click();
  // cor da mídia (aba Estilo)
  await page.getByRole("tab", { name: "Estilo" }).click();
  const look = page.locator("[data-creative-look]");
  await look.getByRole("tab", { name: "Estilo" }).click();
  await look.locator("[data-filter='neon']").click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, "4-card-filtro-fonte.png") });
  await look.getByRole("button", { name: "Antes/depois" }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, "5-card-antes-depois.png") });
  await look.getByRole("button", { name: "Antes/depois" }).click();
  await page.getByRole("button", { name: "Salvar rascunho" }).click();
  await expect(page.getByText("Rascunho salvo.")).toBeVisible({ timeout: 15_000 });
  const style = (await fakeCard(page)).style as { look?: { preset: string }; headlineFont?: string };
  expect(style.look?.preset).toBe("neon");
  expect(style.headlineFont).toBe("bungee");
  await page.getByRole("button", { name: "Renderizar arquivo final" }).click();
  await expect(page.getByText("Pronto para agendar")).toBeVisible({ timeout: 120_000 });
});
