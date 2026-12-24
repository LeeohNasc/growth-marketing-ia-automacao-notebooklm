// E2E do Asaas em SANDBOX (sem dinheiro real): app local/homologação + API real do Asaas Sandbox.
// Segredos só em arquivos locais (nunca no código/log): senha do usuário e token do webhook.
// Uso: NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=... node asaas-sandbox-e2e.cjs
// Env: APP, EMAIL, SENHA_FILE, WHTOK_FILE, DB (psql, só local), WS_PIX, WS_BOLETO, WS_STRIPE, OUT (pasta de evidências)
// O webhook é ENTREGUE por este script (o Sandbox não alcança localhost) com o mesmo formato do Asaas; o estado é sempre
// relido da API real pelo servidor. Entrega real pelo Asaas só no ambiente publicado (homologação).
const { chromium } = require("playwright");
const fs = require("fs");
const { execFileSync } = require("child_process");

const APP = process.env.APP ?? "http://127.0.0.1:3200";
const ASAAS = "https://api-sandbox.asaas.com/v3";
const WHTOK = fs.readFileSync(process.env.WHTOK_FILE, "utf8").trim();
const OUT = process.env.OUT ?? ".";
const results = [];
const ok = (name, cond, detail = "") => {
  results.push({ name, ok: Boolean(cond), detail });
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
};
const sql = (q) => execFileSync("psql", [process.env.DB, "-X", "-At", "-c", q], { encoding: "utf8" }).trim();
// chave injetada pelo proxy do ambiente; o valor abaixo é um marcador, não uma chave
const asaas = async (method, path, body) => {
  const r = await fetch(ASAAS + path, { method, headers: { access_token: "$aact_hmlg_marcador", "User-Agent": "zellon-ai-e2e", "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  return { status: r.status, body: t ? JSON.parse(t) : {} };
};
const brToday = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
let n = 0;
const hook = async (event, payment, token = WHTOK) => {
  const r = await fetch(APP + "/api/billing/asaas/webhook", {
    method: "POST",
    headers: { "Content-Type": "application/json", "asaas-access-token": token },
    body: JSON.stringify({ id: `evt_e2e_${Date.now()}_${++n}`, event, dateCreated: new Date().toISOString().replace("T", " ").slice(0, 19), payment }),
  });
  return { status: r.status, body: await r.text() };
};
const sub = (ws) => sql(`select coalesce(plan,'')||'|'||coalesce(provider,'')||'|'||coalesce(provider_status,'')||'|'||cancel_at_period_end||'|'||coalesce(asaas_subscription_id,'') from public.subscriptions where workspace_id = (select id from public.workspaces where slug='${ws}')`).split("|");
const lastRef = (ws) => sql(`select provider_ref from public.billing_checkout_sessions where workspace_id = (select id from public.workspaces where slug='${ws}') and provider='asaas' and provider_ref is not null order by created_at desc limit 1`);

(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await p.goto(APP + "/login");
  await p.fill("input[type=email]", process.env.EMAIL);
  await p.fill("input[type=password]", fs.readFileSync(process.env.SENHA_FILE, "utf8").trim());
  await Promise.all([p.waitForURL(/\/w(\/|$)/, { timeout: 30000 }), p.click("button[type=submit]")]);
  const billing = (ws) => p.goto(`${APP}/w/${ws}/billing`, { waitUntil: "networkidle" });
  // Regra que impede ir à página do Asaas: só valida o formulário enviado
  const submitForm = async (form, fields) => {
    for (const [k, v] of Object.entries(fields)) {
      const el = form.locator(`[name=${k}]`);
      if ((await el.first().getAttribute("type")) === "radio") await form.locator(`[name=${k}][value=${v}]`).check();
      else await el.fill(v);
    }
    const [resp] = await Promise.all([p.waitForNavigation({ timeout: 45000 }).catch(() => null), form.locator("button[type=submit]").click()]);
    return p.url();
  };

  // 0. Assinante Stripe existente: preservado, sem oferta Asaas em paralelo
  await billing(process.env.WS_STRIPE);
  ok("assinatura Stripe existente preservada (sem formulário Asaas)", (await p.locator("[data-testid^=asaas-form-]").count()) === 0 && (await p.getByText("Gerenciar assinatura").count()) > 0);

  // 1. Pix mensal
  const WS = process.env.WS_PIX;
  await billing(WS);
  const form = p.locator("[data-testid=asaas-form-pro]");
  ok("checkout Asaas visível com Pix/cartão/boleto e mensal/anual", (await form.count()) === 1 && (await form.locator("[name=billing_type]").count()) === 3 && (await form.locator("[name=interval]").count()) === 2);
  await p.screenshot({ path: `${OUT}/asaas-01-checkout.png`, fullPage: true });
  let url = await submitForm(form, { interval: "month", billing_type: "PIX", name: "Cliente Sandbox", cpf_cnpj: "123.456.789-00" });
  ok("CPF inválido recusado antes de falar com o Asaas", url.includes("billing_error=invalid_document"));
  await billing(WS);
  url = await submitForm(p.locator("[data-testid=asaas-form-pro]"), { interval: "month", billing_type: "PIX", name: "Cliente Sandbox", cpf_cnpj: "529.982.247-25" });
  ok("redireciona para a fatura do Asaas Sandbox", /^https:\/\/sandbox\.asaas\.com\/i\//.test(url), url.replace(/\/i\/.*/, "/i/…"));
  const sid = lastRef(WS);
  const s1 = await asaas("GET", `/subscriptions/${sid}`);
  ok("assinatura no Asaas: R$ 99,90, MONTHLY, PIX", s1.body.value === 99.9 && s1.body.cycle === "MONTHLY" && s1.body.billingType === "PIX");
  const pays = (await asaas("GET", `/subscriptions/${sid}/payments`)).body.data;
  const qr = await asaas("GET", `/payments/${pays[0].id}/pixQrCode`);
  ok("QR Code Pix gerado", qr.status === 200 && typeof qr.body.payload === "string" && qr.body.payload.length > 20);
  let h = await hook("PAYMENT_CREATED", { id: pays[0].id, subscription: sid, customer: s1.body.customer });
  ok("webhook antes do pagamento: plano NÃO liberado", h.status === 200 && sub(WS)[2] === "incomplete" && sub(WS)[0] !== "pro", sub(WS).slice(0, 3).join("/"));
  h = await hook("PAYMENT_RECEIVED", { id: pays[0].id, subscription: sid, customer: s1.body.customer }, "token-errado-".padEnd(40, "x"));
  ok("webhook com token errado → 401, nada muda", h.status === 401 && sub(WS)[2] === "incomplete");
  const paid = await asaas("POST", `/payments/${pays[0].id}/receiveInCash`, { paymentDate: brToday(), value: 99.9, notifyCustomer: false });
  ok("pagamento simulado no Sandbox (receiveInCash)", paid.status === 200 && paid.body.status === "RECEIVED_IN_CASH");
  const evBody = { id: pays[0].id, subscription: sid, customer: s1.body.customer };
  const evId = `evt_e2e_dup_${Date.now()}`;
  const send = () => fetch(APP + "/api/billing/asaas/webhook", { method: "POST", headers: { "Content-Type": "application/json", "asaas-access-token": WHTOK }, body: JSON.stringify({ id: evId, event: "PAYMENT_RECEIVED_IN_CASH", dateCreated: "2026-12-24 10:00:00", payment: evBody }) }).then(async (r) => ({ status: r.status, body: await r.text() }));
  const first = await send();
  ok("ativação automática após confirmação relida na API", first.status === 200 && sub(WS)[0] === "pro" && sub(WS)[2] === "active", sub(WS).slice(0, 3).join("/"));
  const dup = await send();
  ok("evento repetido é idempotente", dup.status === 200 && dup.body.includes("duplicate") && sql(`select count(*) from public.billing_events where event_id='asaas:${evId}'`) === "1");
  await billing(WS);
  ok("painel: histórico de pagamentos com status Pago", (await p.locator("[data-testid=asaas-payments]").innerText()).includes("Pago"));
  await p.screenshot({ path: `${OUT}/asaas-02-ativo-historico.png`, fullPage: true });

  // 2. Cancelamento (sem novas cobranças; acesso até o fim do período)
  await p.locator("summary", { hasText: "Cancelar assinatura" }).click();
  await Promise.all([p.waitForURL(/billing_notice=canceled/, { timeout: 30000 }), p.getByRole("button", { name: "Confirmar cancelamento" }).click()]);
  const sDel = await asaas("GET", `/subscriptions/${sid}`);
  ok("cancelar remove a assinatura no Asaas", sDel.body.deleted === true || sDel.body.status !== "ACTIVE", `deleted=${sDel.body.deleted} status=${sDel.body.status}`);
  ok("plano mantido até o fim do período, cancelamento agendado", sub(WS)[0] === "pro" && sub(WS)[3] === "true");
  await p.screenshot({ path: `${OUT}/asaas-03-cancelado.png`, fullPage: true });

  // 3. Reativação com cartão: nova assinatura começa no fim do período pago
  await billing(WS);
  url = await submitForm(p.locator("[data-testid=asaas-form-pro]"), { interval: "month", billing_type: "CREDIT_CARD" });
  ok("reativação redireciona para a fatura (cartão)", /^https:\/\/sandbox\.asaas\.com\/i\//.test(url));
  const sid2 = lastRef(WS);
  const s2 = await asaas("GET", `/subscriptions/${sid2}`);
  const p2 = (await asaas("GET", `/subscriptions/${sid2}/payments`)).body.data[0];
  ok("nova assinatura vence no fim do período atual", s2.body.billingType === "CREDIT_CARD" && p2.dueDate > brToday(), `vencimento ${p2.dueDate}`);
  const holder = { name: "Cliente Sandbox", email: "cliente.sandbox@exemplo.test", cpfCnpj: "52998224725", postalCode: "01310100", addressNumber: "100", phone: "11999999999" };
  const card = (number) => ({ holderName: "CLIENTE SANDBOX", number, expiryMonth: "12", expiryYear: "2030", ccv: "123" });
  const declined = await asaas("POST", `/payments/${p2.id}/payWithCreditCard`, { creditCard: card("5184019740373151"), creditCardHolderInfo: holder });
  ok("cartão recusado (número de teste) não confirma", declined.status >= 400, `HTTP ${declined.status}`);
  const approved = await asaas("POST", `/payments/${p2.id}/payWithCreditCard`, { creditCard: card("5162306219378829"), creditCardHolderInfo: holder });
  ok("cartão aprovado (fictício) confirma no Sandbox", approved.status === 200 && approved.body.status === "CONFIRMED", `HTTP ${approved.status} ${approved.body.status ?? ""}`);
  h = await hook("PAYMENT_CONFIRMED", { id: p2.id, subscription: sid2, customer: s2.body.customer });
  ok("reativação paga substitui a assinatura cancelada", h.status === 200 && sub(WS)[4] === sid2 && sub(WS)[2] === "active" && sub(WS)[3] === "false", sub(WS).join("/"));

  // 4. Boleto anual + troca de forma antes de pagar (sem duplicar cobrança)
  const WB = process.env.WS_BOLETO;
  await billing(WB);
  url = await submitForm(p.locator("[data-testid=asaas-form-pro]"), { interval: "year", billing_type: "BOLETO", name: "Empresa Sandbox", cpf_cnpj: "11.222.333/0001-81" });
  const sb = lastRef(WB);
  const sbody = (await asaas("GET", `/subscriptions/${sb}`)).body;
  const pb = (await asaas("GET", `/subscriptions/${sb}/payments`)).body.data[0];
  const linha = await asaas("GET", `/payments/${pb.id}/identificationField`);
  ok("boleto anual R$ 899,10 com linha digitável", sbody.cycle === "YEARLY" && sbody.value === 899.1 && pb.bankSlipUrl && linha.status === 200, `fatura ${/^https:\/\/sandbox\.asaas\.com\/i\//.test(url)}`);
  await billing(WB);
  await submitForm(p.locator("[data-testid=asaas-form-pro]"), { interval: "year", billing_type: "PIX" });
  const old = (await asaas("GET", `/subscriptions/${sb}`)).body;
  const sbNew = lastRef(WB);
  ok("trocar a forma antes de pagar remove a assinatura anterior no Asaas", sbNew !== sb && (old.deleted === true || old.status !== "ACTIVE"));
  ok("workspace sem pagamento continua sem plano pago", sub(WB)[0] !== "pro");

  // 5. Reconciliação (agendador)
  const rec = await fetch(APP + "/api/billing/reconcile", { method: "POST", headers: { authorization: `Bearer ${fs.readFileSync(process.env.RECONCILE_FILE, "utf8").trim()}` } });
  ok("reconciliação responde (Stripe + Asaas)", rec.status === 200 || rec.status === 207, `HTTP ${rec.status} ${await rec.text()}`);

  await b.close();
  fs.writeFileSync(`${OUT}/asaas-e2e-resultado.json`, JSON.stringify({ quando: new Date().toISOString(), ambiente: APP.includes("127.0.0.1") ? "local + Asaas Sandbox" : APP, results }, null, 2));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} PASS`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error("ERRO", String(e).slice(0, 400));
  process.exit(2);
});
