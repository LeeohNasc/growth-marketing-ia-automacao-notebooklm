// Homologação de cobrança no NAVEGADOR (app real + Supabase local + Stripe simulada). Dados fictícios.
// Variáveis: APP (url do app), STRIPE_FAKE (url da Stripe simulada), SENHA (senha local dos usuários de teste),
//            AXE_FILE (axe.min.js), OUT (pasta das capturas). Sai 1 se qualquer verificação falhar.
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
async function entrar(p, email, senha) {
  await p.goto(`${APP}/login`);
  await p.getByLabel("E-mail").fill(email);
  await p.getByLabel("Senha").fill(senha);
  await p.getByRole("button", { name: "Entrar" }).click();
}
(async () => {
  const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  const W = `${APP}/w/homolog-a/billing`;

  // 1. Login
  await entrar(p, "homolog-a@exemplo.test", "senha-errada-123");
  await p.waitForTimeout(1500);
  ok(/\/login/.test(p.url()), "login com senha errada: continua na tela de login");
  await entrar(p, "homolog-a@exemplo.test", SENHA);
  await p.waitForURL(/\/w(\/|$)/, { timeout: 20000 });
  ok(true, "login com Auth real (local) entra no app");

  // 2. Isolamento: A não vê o workspace de B
  const r = await p.goto(`${APP}/w/homolog-b/billing`);
  const viuB = (await p.getByText("Homologação B").count()) > 0;
  ok(!viuB && (r.status() === 404 || !/homolog-b/.test(p.url())), `isolamento: workspace de outro cliente inacessível (HTTP ${r.status()})`);

  // 3. Estado inicial e catálogo
  await p.goto(W, { waitUntil: "networkidle" });
  ok(await p.getByRole("heading", { name: "Plano e faturamento" }).isVisible(), "tela Plano e faturamento");
  ok((await p.getByText("Sem assinatura paga. Nada é cobrado neste workspace.").count()) === 1, "estado inicial: sem assinatura");
  ok((await p.getByRole("button", { name: /Assinar$/ }).count()) === 5, "5 opções vendáveis (Business e Pro mês/ano, Premium mês)");
  await axe(p, "escolha de plano");
  await p.screenshot({ path: `${OUT}/1-escolha.png`, fullPage: true });

  // 4. Desistência no checkout (outro workspace do mesmo dono)
  await p.goto(`${APP}/w/homolog-a2/billing`, { waitUntil: "networkidle" });
  await p.getByRole("button", { name: "R$ 10,00/mês · Assinar" }).click();
  await p.waitForURL(/\/pay\//);
  await p.getByRole("button", { name: "Voltar" }).click();
  await p.waitForURL(/checkout=canceled/);
  ok((await p.getByText(/Pagamento cancelado\. Nenhuma cobrança foi feita/).count()) === 1, "desistência no checkout: aviso e plano inalterado");

  // 5. Compra Business mensal: só libera após o webhook assinado
  await p.goto(W, { waitUntil: "networkidle" });
  await p.getByRole("button", { name: "R$ 10,00/mês · Assinar" }).click();
  await p.waitForURL(/\/pay\//);
  ok(true, "redirecionado ao checkout hospedado (simulado)");
  await p.getByRole("button", { name: "Pagar (teste)" }).click();
  await p.waitForURL(/checkout=success/);
  ok((await p.getByText(/Confirmando pagamento/).count()) === 1, "retorno do pagamento: aguardando confirmação (nada liberado pelo navegador)");
  await p.getByText("Pagamento confirmado pelo servidor").waitFor({ timeout: 20000 });
  ok(true, "webhook assinado confirmou: plano liberado pelo servidor");
  await p.goto(W, { waitUntil: "networkidle" });
  ok((await p.getByText("Plano Business").count()) >= 1 && (await p.getByText("Ativa", { exact: true }).count()) === 1, "Plano Business · Ativa");
  ok((await p.getByText(/Próxima renovação em/).count()) === 1, "próxima renovação exibida");
  ok((await p.getByRole("link", { name: /Ver fatura/ }).count()) === 1, "fatura listada");
  ok((await p.getByRole("button", { name: /Assinar$/ }).count()) === 0, "com assinatura ativa: sem nova compra");
  await axe(p, "assinatura ativa");
  await p.screenshot({ path: `${OUT}/2-ativa.png`, fullPage: true });

  // 6. Portal, cancelamento e reativação
  await p.getByRole("button", { name: "Mudar de plano ou periodicidade" }).click();
  await p.waitForURL(/\/portal\?/);
  ok(p.url().includes("flow=subscription_update"), "troca de plano abre o portal no fluxo da assinatura");
  await p.goto(W, { waitUntil: "networkidle" });
  await p.getByText("Cancelar assinatura").click();
  await p.getByRole("button", { name: "Confirmar cancelamento no fim do período" }).click();
  await p.waitForURL(/billing_notice=canceled/);
  ok((await p.getByText(/Cancelamento agendado: o plano vale até/).count()) === 1, "cancelamento agendado (plano mantido até o fim do período)");
  await p.getByRole("button", { name: "Reativar assinatura" }).click();
  await p.waitForURL(/billing_notice=reactivated/);
  ok((await p.getByText(/Próxima renovação em/).count()) === 1, "reativada: renovação volta");

  // 7. Tema escuro e celular
  await p.emulateMedia({ colorScheme: "dark" });
  await p.goto(W, { waitUntil: "networkidle" });
  await axe(p, "tema escuro");
  for (const w of [390, 320]) {
    await p.setViewportSize({ width: w, height: 844 });
    await p.goto(W, { waitUntil: "networkidle" });
    ok((await p.evaluate(() => document.documentElement.scrollWidth)) <= w, `${w}px sem rolagem lateral`);
  }
  await p.screenshot({ path: `${OUT}/3-celular-escuro.png`, fullPage: true });
  await b.close();
  console.log(falhas ? `FALHAS NO NAVEGADOR: ${falhas}` : "NAVEGADOR: TUDO OK");
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error("ERRO", e); process.exit(1); });
