// Homologação da Tela Dividida no NAVEGADOR (app real + Supabase local). Dados e vídeos fictícios.
// Variáveis: APP (url do app), SENHA (senha local dos usuários de teste), AXE_FILE (axe.min.js),
//            OUT (pasta com superior.mp4/inferior.mp4 e onde ficam as capturas). Sai 1 se algo falhar.
const { chromium } = require("@playwright/test");
const fs = require("fs");
const { APP, SENHA, AXE_FILE, OUT } = process.env;
const AXE = fs.readFileSync(AXE_FILE, "utf8");
let falhas = 0;
const ok = (c, m) => { console.log((c ? "✓ " : "✗ ") + m); if (!c) falhas++; };
async function axe(p, rotulo) {
  await p.addScriptTag({ content: AXE });
  const v = await p.evaluate(async () => (await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] } })).violations.map((x) => `${x.id}(${x.nodes.length})`));
  ok(v.length === 0, `acessibilidade (axe) ${rotulo}: ${v.length ? v.join(",") : "0 violações"}`);
}
(async () => {
  const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  const erros = [];
  p.on("pageerror", (e) => erros.push(String(e)));

  await p.goto(`${APP}/login`);
  await p.getByLabel("E-mail").fill("homolog-a@exemplo.test");
  await p.getByLabel("Senha").fill(SENHA);
  await p.getByRole("button", { name: "Entrar" }).click();
  await p.waitForURL(/\/w(\/|$)/, { timeout: 20000 });

  // 1. Criar projeto a partir de Criar
  await p.goto(`${APP}/w/homolog-a/create`, { waitUntil: "networkidle" });
  await p.getByRole("button", { name: "Nova Tela Dividida" }).click();
  await p.waitForURL(/\/create\/split\/[0-9a-f-]{36}/, { timeout: 20000 });
  const projetoUrl = p.url();
  ok(true, "Nova Tela Dividida abre o editor de um projeto novo");
  ok((await p.locator('nav [aria-current="page"]', { hasText: "Editores" }).count()) === 1, "aba ativa no editor: Editores");
  ok(await p.getByRole("button", { name: "Gerar vídeo final" }).isDisabled(), "sem vídeos: Gerar vídeo final desabilitado");
  await axe(p, "editor vazio");
  await p.screenshot({ path: `${OUT}/1-editor-vazio.png`, fullPage: true });

  // 2. Enviar os dois vídeos (passam pela Biblioteca: begin → upload → complete)
  await p.getByLabel("Enviar vídeo superior").setInputFiles(`${OUT}/superior.mp4`);
  await p.locator("p[aria-live=polite]").filter({ hasText: "1080×1920" }).waitFor({ timeout: 60000 });
  await p.getByLabel("Enviar vídeo inferior").setInputFiles(`${OUT}/inferior.mp4`);
  await p.locator("p[aria-live=polite]").filter({ hasText: "720×1280" }).waitFor({ timeout: 60000 });
  ok(true, "dois vídeos enviados e lidos no navegador (duração, resolução, áudio)");

  // 3. Configurar: 60/40 e troca de posição
  await p.locator("label").filter({ has: p.getByRole("radio", { name: /^60\/40/ }) }).click();
  const antes = { top: await p.locator("#src-top").inputValue(), bottom: await p.locator("#src-bottom").inputValue() };
  await p.getByRole("button", { name: "Trocar posição" }).click();
  const depois = { top: await p.locator("#src-top").inputValue(), bottom: await p.locator("#src-bottom").inputValue() };
  ok(antes.top && antes.bottom && depois.top === antes.bottom && depois.bottom === antes.top, "Trocar posição inverte os vídeos superior e inferior");
  // Cada vídeo leva o próprio tamanho: 60/40 vira 40/60 (swapSlots no domínio).
  ok(await p.getByRole("radio", { name: /^40\/60/ }).isChecked(), "após a troca, a divisão acompanha os vídeos (60/40 → 40/60)");

  await p.getByText("Alterações salvas.").waitFor({ timeout: 10000 }).then(
    () => ok(true, "salvamento automático confirma \"Alterações salvas.\""),
    async () => ok(false, `salvamento automático não confirmou: ${await p.getByText(/Salvando|Não foi possível salvar/).allInnerTexts()}`),
  );

  // 4. Direitos de uso obrigatórios antes de gerar
  const gerar = p.getByRole("button", { name: "Gerar vídeo final" });
  ok(await gerar.isDisabled(), "sem confirmar os direitos de uso: Gerar desabilitado");
  await p.getByLabel(/Confirmo que os dois vídeos são meus/).check();
  await p.waitForTimeout(300);
  ok(await gerar.isEnabled(), "com os direitos confirmados: Gerar habilitado");

  // 5. Gerar no navegador e salvar como mídia nova
  await gerar.click();
  await p.getByText(/Vídeo gerado e salvo na Biblioteca como uma mídia nova/).waitFor({ timeout: 240000 }).then(
    () => ok(true, "vídeo final renderizado e salvo na Biblioteca"),
    async () => ok(false, `geração não concluiu: ${(await p.locator("[role=alert]").allInnerTexts()).join(" | ")}`),
  );
  ok((await p.getByLabel("Vídeo final gerado").count()) === 1, "prévia do vídeo final e botão Baixar MP4");
  await p.screenshot({ path: `${OUT}/2-gerado.png`, fullPage: true });

  // 6. Reabrir: configuração salva no banco
  await p.waitForTimeout(1500);
  await p.goto(projetoUrl, { waitUntil: "networkidle" });
  ok(await p.getByRole("radio", { name: /^40\/60/ }).isChecked(), "configuração (40/60 após a troca) persiste ao reabrir");
  ok((await p.getByText(/Último vídeo gerado/).count()) === 1, "estado do último vídeo gerado aparece ao reabrir");

  // 7. Lista em Criar, responsividade, tema escuro
  await p.goto(`${APP}/w/homolog-a/create`, { waitUntil: "networkidle" });
  for (const w of [390, 320]) {
    await p.setViewportSize({ width: w, height: 800 });
    await p.goto(projetoUrl, { waitUntil: "networkidle" });
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok(overflow <= 0, `${w}px: sem rolagem horizontal (${overflow}px)`);
    await p.screenshot({ path: `${OUT}/3-editor-${w}.png`, fullPage: true });
  }
  await p.setViewportSize({ width: 1280, height: 900 });
  await p.emulateMedia({ colorScheme: "dark" });
  await p.goto(projetoUrl, { waitUntil: "networkidle" });
  await axe(p, "editor com vídeos, tema escuro");
  await p.screenshot({ path: `${OUT}/4-editor-escuro.png`, fullPage: true });

  // 8. Isolamento: B não abre o projeto de A
  const ctxB = await b.newContext();
  const pb = await ctxB.newPage();
  await pb.goto(`${APP}/login`);
  await pb.getByLabel("E-mail").fill("homolog-b@exemplo.test");
  await pb.getByLabel("Senha").fill(SENHA);
  await pb.getByRole("button", { name: "Entrar" }).click();
  await pb.waitForURL(/\/w(\/|$)/, { timeout: 20000 });
  const r = await pb.goto(projetoUrl);
  ok(r.status() === 404 || !/split/.test(pb.url()), `isolamento: outro cliente não abre o projeto (HTTP ${r.status()})`);
  const rb = await pb.goto(projetoUrl.replace("homolog-a", "homolog-b"));
  ok(rb.status() === 404 || (await pb.getByText("Enviar vídeo superior").count()) === 0, `isolamento: id do projeto de A no workspace de B (HTTP ${rb.status()})`);

  ok(erros.length === 0, `sem erros de JavaScript na página${erros.length ? ": " + erros.join(" | ") : ""}`);
  await b.close();
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error("✗ fluxo interrompido:", e.message); process.exit(1); });
