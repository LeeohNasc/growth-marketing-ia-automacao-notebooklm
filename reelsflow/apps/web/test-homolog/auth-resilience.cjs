// Sessão e indisponibilidade do Auth (local, dados sintéticos). Cobre: logout em outra aba, sessão revogada
// em outro dispositivo, cookie inválido (sem ciclo /login ↔ /w e sem dados), e Auth LENTO (8 s, acima do
// limite de 5 s): a página protegida responde em ~5 s com "login indisponível" (503), sem dados e SEM
// deslogar; o login mostra erro em vez de travar; quando o Auth volta, a mesma sessão continua valendo.
//
// Requisitos: Supabase local + seed; app compilado com NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54331
// (este script sobe e reinicia o latency-proxy nessa porta). Uso: node test-homolog/auth-resilience.cjs
const { spawn } = require("node:child_process");
const path = require("node:path");
const { chromium } = require("@playwright/test");
const { SITE, SB, readKey, assertLocal, seed, sql } = require("./config.cjs");
assertLocal();
const KEY = readKey(); const S = seed(), A = S.a;
const PW = require("node:crypto").randomBytes(10).toString("hex");
const DATA_RE = new RegExp(`Perf (100|500) videos|${A.ws}|Video sintetico`);
let fails = 0; const ok = (c, m) => { console.log(`${c ? "OK  " : "FALHA"} ${m}`); if (!c) fails++; };
const created = [];
let proxy = null;
async function startProxy(env) {
  if (proxy) { proxy.kill(); await new Promise((r) => proxy.once("exit", r)); }
  proxy = spawn(process.execPath, [path.join(__dirname, "latency-proxy.cjs")], { env: { ...process.env, PORT: "54331", DELAY_MS: "0", ...env }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((r) => proxy.stdout.once("data", r));
}
async function user(role) {
  const email = `resil.${Date.now()}${Math.random().toString(36).slice(2, 6)}@example.test`;
  const r = await fetch(`${SB}/auth/v1/signup`, { method: "POST", headers: { apikey: KEY, "content-type": "application/json" }, body: JSON.stringify({ email, password: PW }) });
  if (!r.ok) throw new Error("signup " + r.status); created.push(email);
  sql(`insert into workspace_members (workspace_id, user_id, role) select '${A.ws}', id, '${role}' from auth.users where email='${email}'`);
  return email;
}
async function login(b, email) {
  const ctx = await b.newContext(); const p = await ctx.newPage();
  await p.goto(SITE + "/login"); await p.getByLabel("E-mail").fill(email); await p.getByLabel("Senha").fill(PW); await p.getByRole("button", { name: "Entrar" }).click();
  await p.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }); return { ctx, p };
}
async function chain(ctx, p0) {
  let url = SITE + p0; const hops = []; let leaked = false; const t0 = Date.now();
  for (let i = 0; i < 8; i++) {
    const r = await ctx.request.get(url, { maxRedirects: 0, timeout: 120000 }); const loc = r.headers()["location"]; const body = await r.text();
    if (DATA_RE.test(body) && !new URL(url).pathname.startsWith("/login")) leaked = true;
    hops.push(`${new URL(url).pathname}→${r.status()}`);
    if (!loc) return { final: new URL(url).pathname, status: r.status(), hops, leaked, body, ms: Date.now() - t0 };
    url = new URL(loc, SITE).href;
  }
  return { final: "CICLO", status: 0, hops, leaked, ms: Date.now() - t0 };
}
const hasSession = async (ctx) => (await ctx.cookies()).some((c) => c.name.startsWith("sb-") && c.name.includes("auth-token"));
async function revokeAll(email) {
  const t = await (await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: KEY, "content-type": "application/json" }, body: JSON.stringify({ email, password: PW }) })).json();
  return (await fetch(`${SB}/auth/v1/logout?scope=global`, { method: "POST", headers: { apikey: KEY, authorization: `Bearer ${t.access_token}` } })).status;
}

(async () => {
  await startProxy({});
  const b = await chromium.launch();
  const page = `/w/${A.slug}/overview`;

  // 1. duas abas: sair numa → a outra vai para o login, sem ciclo e sem dados
  { const e = await user("editor"); const { ctx, p } = await login(b, e); const p2 = await ctx.newPage(); await p2.goto(SITE + page);
    ok((await p2.content()).includes("Início"), "duas abas: segunda aba abre o workspace");
    const out = await p.request.post(SITE + "/auth/signout", { maxRedirects: 0 }); 
    const c = await chain(ctx, `/w/${A.slug}/library`);
    ok(out.status() < 400 && c.final === "/login" && c.status === 200 && !c.leaked, `duas abas: logout numa, a outra termina no login (${c.hops.join(" ")})`); await ctx.close(); }

  // 2. sessão revogada em outro dispositivo → limpa só este dispositivo e vai ao login com aviso
  { const e = await user("editor"); const { ctx } = await login(b, e); ok((await revokeAll(e)) === 204, "outro dispositivo: logout global aceito pelo Auth");
    const c = await chain(ctx, page);
    ok(c.final === "/login" && c.status === 200 && !c.leaked && !(await hasSession(ctx)), `revogada: termina no login, sem ciclo, sem dados e sem cookie (${c.hops.join(" ")})`);
    ok(/sess[aã]o foi encerrada/i.test(c.body ?? ""), "revogada: aviso 'sua sessão foi encerrada' no login"); await ctx.close(); }

  // 3. cookie inválido/expirado → login, sem ciclo
  { const ctx = await b.newContext(); await ctx.addCookies([{ name: "sb-127-auth-token", value: "base64-eyJhY2Nlc3NfdG9rZW4iOiJ4In0", url: SITE }]);
    const c = await chain(ctx, page); ok(c.final === "/login" && !c.leaked, `cookie inválido: login sem ciclo (${c.hops.join(" ")})`); await ctx.close(); }

  // 4. Auth LENTO (8 s em todo /auth/v1/): limite de 5 s, falha fechada, sem deslogar
  const e = await user("editor"); const { ctx } = await login(b, e);
  ok((await chain(ctx, page)).status === 200, "antes da queda: workspace abre normalmente");
  await startProxy({ AUTH_DELAY_MS: "8000", AUTH_DELAY_ALL: "1" });
  { const c = await chain(ctx, page);
    ok(c.final === "/auth/indisponivel" && c.status === 503, `Auth lento: página protegida → 'login indisponível' 503 (${c.hops.join(" ")})`);
    ok(c.ms < 7500, `Auth lento: resposta em ${c.ms} ms (limite de 5 s; sem a correção seriam 8 s ou mais)`);
    ok(!c.leaked, "Auth lento: nenhum dado do workspace em nenhuma resposta");
    ok(/Tentar novamente/.test(c.body ?? "") && c.body.includes(`href="${page}"`), "Auth lento: botão 'Tentar novamente' volta para a página pedida");
    ok(await hasSession(ctx), "Auth lento: a sessão NÃO é apagada (o usuário não é deslogado)"); }
  { const c = await chain(ctx, "/auth/session-ended"); ok(c.final === "/auth/indisponivel" && (await hasSession(ctx)), `Auth lento em /auth/session-ended: não desloga (${c.hops.join(" ")})`); }
  { const c2 = await b.newContext(); const p = await c2.newPage(); await p.goto(SITE + "/login");
    await p.getByLabel("E-mail").fill(e); await p.getByLabel("Senha").fill(PW); const t0 = Date.now(); await p.getByRole("button", { name: "Entrar" }).click();
    await p.getByRole("alert").filter({ hasText: /Não foi possível concluir/ }).waitFor({ timeout: 20000 }); const ms = Date.now() - t0;
    ok(ms < 7500 && new URL(p.url()).pathname === "/login", `Auth lento no login: erro amigável em ${ms} ms, continua no login`); await c2.close(); }

  // 5. Auth volta: a mesma sessão continua valendo
  await startProxy({});
  { const c = await chain(ctx, page); ok(c.status === 200 && c.final === page, `Auth de volta: mesma sessão abre o workspace (${c.hops.join(" ")})`); }
  await ctx.close(); await b.close(); proxy.kill();
  sql(`delete from auth.users where email in (${created.map((x) => `'${x}'`).join(",")})`);
  console.log(fails ? `\n${fails} FALHA(S)` : "\nsessão e indisponibilidade do Auth: tudo certo"); process.exit(fails ? 1 : 0);
})().catch((err) => { console.error("ERRO", err.message); proxy?.kill(); if (created.length) sql(`delete from auth.users where email in (${created.map((x) => `'${x}'`).join(",")})`); process.exit(1); });
