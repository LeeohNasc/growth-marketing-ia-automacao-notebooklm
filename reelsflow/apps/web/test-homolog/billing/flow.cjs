const { chromium } = require("@playwright/test"); const fs = require("fs");
const SEED = JSON.parse(fs.readFileSync(process.env.SEED_FILE, "utf8")); const AXE = fs.readFileSync(process.env.AXE_FILE, "utf8");
const OUT = process.env.OUT; const SLUG = process.env.SLUG; const SLUG2 = process.env.SLUG2;
let fails = 0; const ok = (c, m) => { console.log((c ? "✓ " : "✗ ") + m); if (!c) fails++; };
async function axe(p, label) {
  await p.addScriptTag({ content: AXE });
  const v = await p.evaluate(async () => (await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] } })).violations.map((x) => `${x.id}(${x.nodes.length})`));
  ok(v.length === 0, `axe ${label}: ${v.length ? v.join(",") : "0 violações"}`);
}
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }); const p = await ctx.newPage();
  const W = `http://127.0.0.1:3100/w/${SLUG}/billing`;
  await p.goto("http://127.0.0.1:3100/login"); await p.getByLabel("E-mail").fill(SEED.email); await p.getByLabel("Senha").fill(SEED.pass); await p.getByRole("button", { name: "Entrar" }).click(); await p.waitForURL(/\/w(\/|$)/);

  await p.goto(W, { waitUntil: "networkidle" });
  ok((await p.title()).includes("Plano e faturamento") && (await p.getByRole("heading", { name: "Configurações" }).first().isVisible()), "tela Plano e faturamento (título da aba + cabeçalho Configurações)");
  ok((await p.getByText("Sem assinatura paga. Nada é cobrado neste workspace.").count()) === 1, "estado inicial: sem assinatura");
  ok((await p.getByRole("button", { name: /Assinar$/ }).count()) === 5, "5 opções (Business/Pro mês+ano, Premium mês)");
  await axe(p, "escolha de plano (claro)");
  await p.screenshot({ path: `${OUT}/1-escolha.png`, fullPage: true });

  // cancelar no checkout
  await p.goto(`http://127.0.0.1:3100/w/${SLUG2}/billing`, { waitUntil: "networkidle" });
  await p.getByRole("button", { name: "R$ 10,00/mês · Assinar" }).click();
  await p.waitForURL(/\/pay\//); await p.getByRole("button", { name: "Voltar" }).click();
  await p.waitForURL(/checkout=canceled/);
  ok((await p.getByText("Pagamento cancelado. Nenhuma cobrança foi feita").count()) === 1, "voltar do checkout: aviso de cancelamento, plano não muda");

  // compra Business mensal
  await p.goto(W, { waitUntil: "networkidle" });
  await p.getByRole("button", { name: "R$ 10,00/mês · Assinar" }).click();
  await p.waitForURL(/\/pay\//);
  ok(true, "redirecionado ao checkout hospedado (simulado)");
  await p.getByRole("button", { name: "Pagar (teste)" }).click();
  await p.waitForURL(/checkout=success/);
  ok((await p.getByText("Confirmando pagamento").count()) === 1, "volta do pagamento: 'Confirmando pagamento…' (nada liberado ainda)");
  await p.getByText("Pagamento confirmado pelo servidor").waitFor({ timeout: 20000 });
  ok(true, "webhook assinado confirmou: plano liberado pelo servidor");
  await p.goto(W, { waitUntil: "networkidle" });
  ok((await p.getByText("Plano Business").count()) >= 1 && (await p.getByText("Ativa", { exact: true }).count()) === 1, "Plano Business · Ativa");
  ok((await p.getByText(/Próxima renovação em/).count()) === 1, "próxima renovação exibida");
  ok((await p.getByText("Contas sociais (todas as redes)").count()) === 1, "limite total de contas do Business aplicado");
  ok((await p.getByText("TESTE-", { exact: false }).count()) === 0 && (await p.getByRole("link", { name: /Ver fatura/ }).count()) === 1, "fatura listada");
  ok((await p.getByRole("button", { name: /Assinar$/ }).count()) === 0, "com assinatura: sem nova compra");
  await axe(p, "assinatura ativa (claro)");
  await p.screenshot({ path: `${OUT}/2-ativa.png`, fullPage: true });
  // portal: troca de plano
  await p.getByRole("button", { name: "Mudar de plano ou periodicidade" }).click();
  await p.waitForURL(/\/portal\?/); ok(p.url().includes("flow=subscription_update"), "troca de plano abre o portal no fluxo da assinatura");
  // cancelar e reativar
  await p.goto(W, { waitUntil: "networkidle" });
  await p.getByText("Cancelar assinatura").click();
  await p.getByRole("button", { name: "Confirmar cancelamento no fim do período" }).click();
  await p.waitForURL(/billing_notice=canceled/);
  ok((await p.getByText(/Cancelamento agendado: o plano vale até/).count()) === 1, "cancelamento agendado (plano mantido até o fim do período)");
  await p.getByRole("button", { name: "Reativar assinatura" }).click();
  await p.waitForURL(/billing_notice=reactivated/);
  ok((await p.getByText(/Próxima renovação em/).count()) === 1, "reativada: renovação volta");
  // dark + mobile
  await p.emulateMedia({ colorScheme: "dark" }); await p.goto(W, { waitUntil: "networkidle" }); await axe(p, "assinatura ativa (escuro)");
  for (const w of [390, 320]) {
    await p.setViewportSize({ width: w, height: 844 }); await p.goto(W, { waitUntil: "networkidle" });
    ok((await p.evaluate(() => document.documentElement.scrollWidth)) <= w, `${w}px sem rolagem lateral`);
  }
  await p.screenshot({ path: `${OUT}/3-mobile-escuro.png`, fullPage: true });
  await b.close();
  console.log(fails ? `FALHAS: ${fails}` : "TUDO OK"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error("ERRO", e); process.exit(1); });
