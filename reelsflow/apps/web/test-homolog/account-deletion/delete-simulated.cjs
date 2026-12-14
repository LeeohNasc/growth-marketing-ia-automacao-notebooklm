// E2E SIMULADO da exclusão de conta: app real (build local) → função delete-account real (servida localmente)
// → Supabase LOCAL. Só usuários descartáveis criados aqui. Nada de homologação ou produção.
const fs = require("fs");
const { chromium } = require(process.env.PW);
const { createClient } = require(process.env.SBJS);
const { execSync } = require("child_process");
const PW = fs.readFileSync(process.env.PWFILE, "utf8").trim();
const B = "http://127.0.0.1:3100", SB = "http://127.0.0.1:57021", PROXY = "http://127.0.0.1:57030";
const KEY = "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH", OUT = process.env.OUT;
const sql = (q) => execSync(`psql -h 127.0.0.1 -p 57022 -U postgres -d postgres -tAc "${q.replace(/"/g, '\\"')}"`, { env: { ...process.env, PGPASSWORD: "postgres" } }).toString().trim();
let ok = 0, fail = 0;
const check = (c, m) => { if (c) { ok++; console.log("  ok  " + m); } else { fail++; console.log("  FALHOU  " + m); } };
const tag = Date.now().toString(36);

async function user(name, withWorkspace = true) {
  const email = `del-${name}-${tag}@sim.local`;
  const db = createClient(SB, KEY, { auth: { persistSession: false } });
  const up = await db.auth.signUp({ email, password: PW });
  if (up.error) throw up.error;
  let ws = null;
  if (withWorkspace) {
    const { data, error } = await db.rpc("create_workspace", { p_name: `DEL ${name} ${tag}`, p_timezone: "America/Sao_Paulo" });
    if (error) throw error;
    ws = Array.isArray(data) ? data[0] : data;
  }
  return { email, id: up.data.user.id, ws };
}
async function login(browser, u) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  await p.goto(B + "/login"); await p.getByLabel("E-mail").fill(u.email); await p.getByLabel("Senha").fill(PW);
  await p.getByRole("button", { name: "Entrar" }).click(); await p.waitForURL(/\/w(\/|$)|\/onboarding/);
  return p;
}
async function tryDelete(p, u, ack = false) {
  await p.goto(B + "/account");
  await p.getByLabel(/Digite seu e-mail/).fill(u.email);
  if (ack) await p.getByLabel(/Entendo que perco o acesso pago/).check();
  await p.getByRole("button", { name: "Excluir minha conta" }).click();
  // Espera o fim do envio: ou a navegação para o login, ou o botão volta ao normal com a mensagem no formulário.
  const form = p.locator("form", { has: p.getByLabel(/Digite seu e-mail/) });
  for (let i = 0; i < 80; i++) {
    await p.waitForTimeout(250);
    if (/\/login/.test(p.url())) { await p.waitForLoadState("networkidle").catch(() => {}); break; }
    const pending = await p.getByRole("button", { name: /Excluindo/ }).count().catch(() => 0);
    if (!pending && i > 2) break;
  }
  const alerts = /\/login/.test(p.url()) ? "" : (await form.locator('[role="alert"], [role="status"]').allInnerTexts().catch(() => [])).join(" | ");
  return { url: p.url(), alerts };
}
const exists = (id) => sql(`select count(*) from auth.users where id='${id}'`) === "1";
// Assinatura SIMULADA (nenhuma chamada à Stripe); estado "confirmado agora" como após webhook/releitura.
const liveSub = (ws, cancel, status = "active") => sql(`update public.subscriptions set provider='stripe', stripe_subscription_id='sub_test_${tag}_${Math.random().toString(36).slice(2)}', provider_status='${status}', cancel_at_period_end=${cancel}, provider_synced_at=now(), current_period_end=now() + interval '10 days' where workspace_id='${ws}'`);
const shot = async (p, n) => OUT && p.screenshot({ path: `${OUT}/${n}.png`, fullPage: false });

(async () => {
  const browser = await chromium.launch();
  try {
    console.log("1. erro original: função não publicada (404)");
    await fetch(PROXY + "/__fn?missing=1");
    const u0 = await user("orig");
    let p = await login(browser, u0);
    let r = await tryDelete(p, u0);
    await shot(p, "01-funcao-ausente");
    check(/indisponível no momento/.test(r.alerts) && /Nenhum dado foi apagado/.test(r.alerts), "mensagem compreensível: " + r.alerts);
    check(!/NOT_FOUND|Requested function|404/.test(r.alerts), "sem detalhes internos na tela");
    check(exists(u0.id), "nada apagado");
    await fetch(PROXY + "/__fn?missing=0");

    console.log("2. mesma conta, função publicada → nova tentativa conclui");
    r = await tryDelete(p, u0);
    await shot(p, "02-excluida");
    check(/\/login\?notice=account-deleted/.test(r.url), "redireciona para login com aviso");
    check(await p.getByText("Sua conta foi excluída.").isVisible(), "aviso 'Sua conta foi excluída.'");
    check(!exists(u0.id), "conta removida");
    check(sql(`select count(*) from public.workspaces where id='${u0.ws.id}'`) === "0", "workspace só dela removido");
    await p.context().close();

    console.log("3. assinatura ativa simulada");
    const u1 = await user("pago");
    liveSub(u1.ws.id, false);
    p = await login(browser, u1);
    r = await tryDelete(p, u1);
    await shot(p, "03-assinatura-ativa");
    check(/assinatura ativa/.test(r.alerts) && r.alerts.includes(`DEL pago ${tag}`), "explica a assinatura e o workspace: " + r.alerts);
    check(exists(u1.id), "nada apagado");
    liveSub(u1.ws.id, true, "past_due");
    r = await tryDelete(p, u1);
    check(/pagamento pendente/.test(r.alerts) && exists(u1.id), "em cancelamento com pagamento pendente: bloqueia: " + r.alerts);
    liveSub(u1.ws.id, true);
    await p.goto(B + "/account");
    const notice = await p.locator("[data-periodo-pago]").innerText().catch(() => "");
    await shot(p, "03b-periodo-pago");
    check(/acesso pago até/.test(notice) && /não há reembolso automático/.test(notice), "aviso do período pago na tela: " + notice);
    r = await tryDelete(p, u1, false);
    check(/acesso pago ainda vale/.test(r.alerts) && exists(u1.id), "sem marcar a confirmação: não exclui");
    r = await tryDelete(p, u1, true);
    check(/account-deleted/.test(r.url) && !exists(u1.id), "com a confirmação marcada, exclui");
    await p.context().close();

    console.log("4. proprietário de workspace com membro + membro de workspace compartilhado");
    const owner = await user("dono");
    const member = await user("membro", false);
    sql(`insert into public.workspace_members (workspace_id, user_id, role) values ('${owner.ws.id}', '${member.id}', 'editor')`);
    liveSub(owner.ws.id, false);
    const mediaBefore = sql(`select count(*) from public.media_assets where workspace_id='${owner.ws.id}'`);
    p = await login(browser, owner);
    r = await tryDelete(p, owner);
    await shot(p, "04-proprietario-unico");
    check(/único proprietário/.test(r.alerts), "proprietário único bloqueado: " + r.alerts);
    check(exists(owner.id), "proprietário intacto");
    await p.context().close();
    p = await login(browser, member);
    r = await tryDelete(p, member);
    check(/account-deleted/.test(r.url) && !exists(member.id), "membro excluído");
    check(sql(`select count(*) from public.workspaces where id='${owner.ws.id}'`) === "1", "workspace compartilhado preservado");
    check(sql(`select provider_status from public.subscriptions where workspace_id='${owner.ws.id}'`) === "active", "assinatura do dono intacta");
    check(sql(`select count(*) from public.media_assets where workspace_id='${owner.ws.id}'`) === mediaBefore, "mídias do workspace intactas");
    await p.context().close();

    console.log("5. registro de auditoria sem dados pessoais");
    const rows = sql(`select string_agg(row_to_json(d)::text, ' ') from app.account_deletions d where deleted_at > now() - interval '10 minutes'`);
    check(rows.length > 0, "registros gravados");
    check(![u0, u1, member].some((u) => rows.includes(u.email) || rows.includes(u.id)), "sem e-mail nem id");

    // limpeza: dono descartável
    sql(`update public.subscriptions set cancel_at_period_end=true where workspace_id='${owner.ws.id}'`);
    sql(`delete from auth.users where id='${owner.id}'`);
  } finally {
    await browser.close();
  }
  console.log(`\n${ok} ok, ${fail} falhas`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
