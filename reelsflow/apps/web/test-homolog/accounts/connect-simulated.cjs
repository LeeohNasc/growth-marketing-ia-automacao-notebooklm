// E2E SIMULADO da conexão de redes (Zernio FALSA, função zernio-connect local, banco local). Nada real é chamado.
const fs = require("fs");
const { chromium } = require(process.env.PW);
const { createClient } = require(process.env.SBJS);
const { execSync } = require("child_process");
const PW = fs.readFileSync(process.env.PWFILE, "utf8").trim();
const B = "http://127.0.0.1:3100", SB = "http://127.0.0.1:57021", KEY = "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";
const FZ = "http://127.0.0.1:57032", OUT = process.env.OUT;
const sql = (q) => execSync(`psql -h 127.0.0.1 -p 57022 -U postgres -d postgres -tAc "${q.replace(/"/g, '\\"')}"`, { env: { ...process.env, PGPASSWORD: "postgres" } }).toString().trim();
let ok = 0, fail = 0;
const check = (c, m) => { if (c) { ok++; console.log("  ok  " + m); } else { fail++; console.log("  FALHOU  " + m); } };
const tag = Date.now().toString(36);

async function user(name) {
  const email = `zc-${name}-${tag}@sim.local`;
  const db = createClient(SB, KEY, { auth: { persistSession: false } });
  const up = await db.auth.signUp({ email, password: PW });
  if (up.error) throw up.error;
  const { data: ws, error } = await db.rpc("create_workspace", { p_name: `ZC ${name} ${tag}`, p_timezone: "America/Sao_Paulo" });
  if (error) throw error;
  return { email, db, ws };
}
async function login(browser, u) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  p.mode = { kind: "authorize" };
  // "Rede social" falsa: a URL https da Zernio é interceptada; simulamos o usuário autorizando (ou recusando).
  await ctx.route("https://zernio-oauth.test/**", async (route) => {
    const prof = new URL(route.request().url()).searchParams.get("p");
    const m = p.mode;
    const url = m.kind === "deny" ? `${FZ}/test/deny?p=${prof}` : `${FZ}/test/authorize?p=${prof}&account=${m.account}&identity=${m.identity}&username=${m.username}`;
    const r = await (await fetch(url)).json();
    p.lastProfile = prof;
    await route.fulfill({ status: 302, headers: { location: r.redirect } });
  });
  await p.goto(B + "/login"); await p.getByLabel("E-mail").fill(u.email); await p.getByLabel("Senha").fill(PW);
  await p.getByRole("button", { name: "Entrar" }).click(); await p.waitForURL(/\/w(\/|$)/);
  return p;
}
const accounts = (wsId, platform) => sql(`select count(*) from public.social_accounts where workspace_id='${wsId}' and platform='${platform}' and status<>'disconnected'`);
const reservations = (wsId) => sql(`select count(*) from app.zernio_oauth_reservations where workspace_id='${wsId}'`);
const scheduleSnapshot = () => sql("select count(*) || ':' || coalesce(md5(string_agg(id::text || status::text || coalesce(scheduled_at::text,'') || attempt_count, ',' order by id)),'') from public.publication_jobs");

async function waitText(p, t) {
  try { await p.getByText(t).first().waitFor({ timeout: 15000 }); }
  catch (e) { console.log("  [depuração] url:", p.url(), "| alertas:", await p.locator('[role="alert"],[role="status"]').allInnerTexts()); throw e; }
}
async function connect(p, label, mode, slug) {
  p.mode = mode;
  await p.getByRole("button", { name: `Conectar ${label}` }).click();
  try {
    await p.waitForURL((u) => u.toString().includes(`/w/${slug}/accounts?zernio=retorno`), { timeout: 15000 });
  } catch (e) {
    console.log("  [depuração] url:", p.url(), "| alertas:", await p.locator('[role="alert"]').allInnerTexts());
    throw e;
  }
}

(async () => {
  const before = scheduleSnapshot();
  const A = await user("alfa"), Bu = await user("beta"), C = await user("gama");
  const ent = await A.db.rpc("workspace_entitlements", { p_workspace: A.ws.id });
  const perPlatform = ent.data?.limits?.accounts_per_platform;
  console.log("limite por rede no plano padrão:", perPlatform);
  const browser = await chromium.launch();
  const pa = await login(browser, A), pb = await login(browser, Bu);
  const base = BigInt(Date.now()) << 16n; const hex = (n) => (base + BigInt(n)).toString(16).padStart(24, "0");

  console.log("1. Botão 'Conectar primeira conta' (A)");
  await pa.goto(`${B}/w/${A.ws.slug}/accounts`);
  check(await pa.getByText("Sua primeira conexão começa aqui").isVisible(), "estado vazio exibido");
  await pa.getByRole("link", { name: "Conectar primeira conta" }).click();
  const destaque = await pa.locator("#redes-sociais[data-destaque]").count();
  await pa.waitForTimeout(700);
  const focused = await pa.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  check(destaque === 1, "a seção de redes fica destacada");
  check(focused === "Conectar Instagram", `o foco vai para o primeiro "Conectar" (${focused})`);
  check(await pa.getByRole("button", { name: /^Conectar (Instagram|Facebook|TikTok|YouTube)$/ }).count() === 4, "4 redes com botão Conectar");
  check(await pa.getByText("Indisponível neste ambiente").count() === 0, "nenhuma rede indisponível");
  await pa.screenshot({ path: `${OUT}/01-primeira-conta.png` });

  console.log("2. A conecta o Instagram");
  await connect(pa, "Instagram", { kind: "authorize", account: hex(0xa1), identity: `ig-alfa-${tag}`, username: "alfa_ig" }, A.ws.slug);
  await waitText(pa, "Conta conectada: @alfa_ig.");
  check(true, "mensagem de sucesso exibida");
  check(accounts(A.ws.id, "instagram") === "1", "1 conta no workspace de A");
  check(reservations(A.ws.id) === "0", "reserva consumida");
  check(sql(`select count(*) from public.audit_logs where workspace_id='${A.ws.id}' and action='account.connected'`) >= "1", "auditoria account.connected");
  await pa.screenshot({ path: `${OUT}/02-a-conectada.png` });

  console.log("3. B conecta separadamente e volta ao próprio workspace");
  await pb.goto(`${B}/w/${Bu.ws.slug}/accounts`);
  await connect(pb, "Instagram", { kind: "authorize", account: hex(0xb1), identity: `ig-beta-${tag}`, username: "beta_ig" }, Bu.ws.slug);
  await waitText(pb, "Conta conectada: @beta_ig.");
  check(pb.url().includes(`/w/${Bu.ws.slug}/`), "retorno no workspace de B");
  check(accounts(Bu.ws.id, "instagram") === "1" && accounts(A.ws.id, "instagram") === "1", "cada workspace com a sua conta");

  console.log("4. A não vê nem controla a conta de B");
  await pa.goto(`${B}/w/${A.ws.slug}/accounts`);
  check(await pa.getByText("beta_ig").count() === 0, "conta de B não aparece para A");
  const bRow = sql(`select id from public.social_accounts where workspace_id='${Bu.ws.id}' and platform='instagram'`);
  const sel = await A.db.from("social_accounts").select("id").eq("workspace_id", Bu.ws.id);
  check((sel.data ?? []).length === 0, "A lê 0 contas de B pela API");
  await A.db.from("social_accounts").update({ paused: true }).eq("id", bRow);
  check(sql(`select paused from public.social_accounts where id='${bRow}'`) === "f", "A não pausa a conta de B");
  const resp = await pa.goto(`${B}/w/${Bu.ws.slug}/accounts`);
  check(!pa.url().includes(`/w/${Bu.ws.slug}/accounts`) || resp.status() === 404 || (await pa.getByText("beta_ig").count()) === 0, `A não abre a página de B (${resp.status()} ${new URL(pa.url()).pathname})`);

  console.log("5. Reconexão e nova conexão da mesma conta não duplicam");
  await pa.goto(`${B}/w/${A.ws.slug}/accounts`);
  const aRow = sql(`select id from public.social_accounts where workspace_id='${A.ws.id}' and platform='instagram'`);
  pa.mode = { kind: "authorize", account: hex(0xa2), identity: `ig-alfa-${tag}`, username: "alfa_ig" };
  await pa.getByRole("button", { name: /^Reconectar alfa_ig/ }).click();
  await pa.waitForURL((u) => u.toString().includes("zernio=retorno"), { timeout: 15000 });
  await waitText(pa, "Conta conectada: @alfa_ig.");
  check(accounts(A.ws.id, "instagram") === "1", "reconexão: continua 1 conta");
  check(sql(`select id from public.social_accounts where workspace_id='${A.ws.id}' and platform='instagram'`) === aRow, "reconexão: mesmo id interno");
  check(sql(`select external_account_id from public.social_accounts where id='${aRow}'`) === hex(0xa2), "reconexão: vínculo atualizado");
  // Com o limite de 1 Instagram, a nova tentativa é recusada já no início (antes do OAuth).
  await pa.goto(`${B}/w/${A.ws.slug}/accounts`);
  await pa.getByRole("button", { name: "Conectar Instagram" }).click();
  await waitText(pa, "O plano deste workspace não permite mais contas.");
  check(pa.url().endsWith(`/w/${A.ws.slug}/accounts`), "segunda conexão do Instagram recusada antes do OAuth");
  check(accounts(A.ws.id, "instagram") === "1", "sem duplicata");

  console.log("6. Cancelamento e falha mostram mensagens claras");
  await pa.goto(`${B}/w/${A.ws.slug}/accounts`);
  await connect(pa, "TikTok", { kind: "deny" }, A.ws.slug);
  await waitText(pa, "A autorização foi cancelada na rede social.");
  await pa.waitForTimeout(1500);
  check(reservations(A.ws.id) === "0", "cancelamento libera a reserva");
  check(accounts(A.ws.id, "tiktok") === "0", "cancelamento não cria conta");
  await pa.screenshot({ path: `${OUT}/06-cancelada.png` });
  await fetch(`${FZ}/test/fail?on=1`);
  await pa.goto(`${B}/w/${A.ws.slug}/accounts`);
  await pa.getByRole("button", { name: "Conectar YouTube" }).click();
  await waitText(pa, "O serviço de conexão está instável agora. Tente de novo em instantes.");
  check(pa.url().includes(`/w/${A.ws.slug}/accounts`), "falha do provedor: continua na página");
  check(reservations(A.ws.id) === "0", "falha do provedor: reserva desfeita");
  await fetch(`${FZ}/test/fail?on=0`);

  console.log("7. Limite do plano e mesma conta em outro workspace");
  check(perPlatform === 1, `plano padrão: ${perPlatform} conta por rede`);
  check(await pa.getByText("1 de 1 contas no plano").count() >= 1, "uso do plano exibido (1 de 1)");
  const pc = await login(browser, C);
  await pc.goto(`${B}/w/${C.ws.slug}/accounts`);
  await connect(pc, "Instagram", { kind: "authorize", account: hex(0xc1), identity: `ig-alfa-${tag}`, username: "alfa_ig" }, C.ws.slug);
  await waitText(pc, "A conta já está conectada ou não corresponde à conta escolhida.");
  check(accounts(C.ws.id, "instagram") === "0", "a conta de A não é vinculada ao workspace de C");
  check(accounts(A.ws.id, "instagram") === "1", "a conta continua só com A");

  console.log("8. Agendamentos existentes intactos");
  const after = scheduleSnapshot();
  check(before === after, `publication_jobs iguais antes e depois (${after.split(":")[0]} linhas)`);

  console.log("9. Serviço indisponível: mensagens claras e botão leva à explicação");
  await fetch("http://127.0.0.1:57031/__ctl?key=off");
  await pc.goto(`${B}/w/${C.ws.slug}/accounts`);
  check(await pc.getByText("A conexão de redes sociais está em configuração neste ambiente.").isVisible(), "sem chave: aviso 'em configuração'");
  check(await pc.getByText("Indisponível neste ambiente").count() === 4, "4 redes marcadas como indisponíveis");
  check(await pc.getByText("A conexão de redes sociais ainda não está liberada neste ambiente. Veja os detalhes abaixo.").isVisible(), "estado vazio explica a indisponibilidade");
  await pc.getByRole("link", { name: "Ver redes sociais" }).click();
  await pc.waitForTimeout(700);
  check(await pc.evaluate(() => document.activeElement?.id) === "redes-sociais", "foco na seção com a explicação");
  await pc.screenshot({ path: `${OUT}/09-indisponivel.png` });
  await fetch("http://127.0.0.1:57031/__ctl?key=on");
  await fetch("http://127.0.0.1:57030/__fn?down=1");
  await pc.goto(`${B}/w/${C.ws.slug}/accounts`);
  check(await pc.getByText("O serviço de conexão não respondeu agora.").isVisible(), "função fora do ar: aviso 'não respondeu'");
  await fetch("http://127.0.0.1:57030/__fn?down=0");
  await pc.goto(`${B}/w/${C.ws.slug}/accounts`);
  check(await pc.getByRole("button", { name: "Conectar Instagram" }).isVisible(), "volta a oferecer Conectar quando a função responde");

  await browser.close();
  console.log(`\nRESULTADO: ${ok} ok, ${fail} falhas`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("ERRO", e); process.exit(2); });
