// Testa a Edge Function REAL `delete-account` no Deno, com as chaves NOVAS do Supabase LOCAL (sb_publishable_/
// sb_secret_ em JSON), sem as legadas. Nunca aponta para produção. Uso (fora do monorepo):
//   mkdir -p /tmp/edge/delete-account /tmp/edge/_shared && cp supabase/functions/delete-account/index.ts /tmp/edge/delete-account/ \
//     && cp supabase/functions/_shared/keys.ts /tmp/edge/_shared/ \
//     && LOCAL_SB_SECRET=… LOCAL_SB_PUBLISHABLE=… node scripts/test-edge-delete-account.cjs <binário deno> /tmp/edge/delete-account
// As chaves locais saem do Supabase CLI (kong.yml); o script nunca as imprime.
const { execFileSync, spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const URL = "http://127.0.0.1:54321";
const PG = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const SECRET = process.env.LOCAL_SB_SECRET, PUB = process.env.LOCAL_SB_PUBLISHABLE;
const DENO = process.argv[2], DIR = process.argv[3];
if (!SECRET?.startsWith("sb_secret_") || !PUB?.startsWith("sb_publishable_")) throw new Error("defina LOCAL_SB_SECRET e LOCAL_SB_PUBLISHABLE (chaves locais)");
const sql = (q) => execFileSync("psql", [PG, "-qAtc", q]).toString().trim();
let fails = 0; const ok = (c, m) => { console.log(`${c ? "OK   " : "FALHA"} ${m}`); if (!c) fails++; };

function start(env) {
  const p = spawn(DENO, ["run", "--node-modules-dir=none", "--allow-net", "--allow-env", "--allow-read", "index.ts"], { cwd: DIR, env: { PATH: process.env.PATH, HOME: process.env.HOME, SUPABASE_URL: URL, ...env } });
  p.logs = ""; p.stdout.on("data", (d) => (p.logs += d)); p.stderr.on("data", (d) => (p.logs += d));
  return p;
}
async function waitUp() { for (let i = 0; i < 240; i++) { try { await fetch("http://127.0.0.1:8000/"); return; } catch { await new Promise((r) => setTimeout(r, 500)); } } throw new Error("função não subiu"); }
const stop = (p) => new Promise((r) => { p.once("exit", r); p.kill("SIGTERM"); });

async function newUser(tag) {
  const email = `del-${tag}-${Date.now()}@t.local`, password = randomBytes(12).toString("hex");
  const c = await fetch(`${URL}/auth/v1/admin/users`, { method: "POST", headers: { apikey: SECRET, "content-type": "application/json" }, body: JSON.stringify({ email, password, email_confirm: true }) });
  const u = await c.json(); if (!c.ok) throw new Error(`criar usuário: ${c.status}`);
  const t = await fetch(`${URL}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: PUB, "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
  const s = await t.json(); if (!t.ok) throw new Error(`login: ${t.status}`);
  return { id: u.id, token: s.access_token };
}
const call = (token) => fetch("http://127.0.0.1:8000/", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {} });

(async () => {
  // 1) só as chaves NOVAS (sem SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY)
  let fn = start({ SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: PUB }), SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET }) });
  await waitUp();
  ok((await call(null)).status === 401, "sem token → 401");
  ok((await call("token-invalido")).status === 401, "token inválido → 401");

  const solo = await newUser("solo");
  const ws = sql(`insert into public.workspaces (name, slug, created_by) values ('Solo', 'solo-${Date.now()}', '${solo.id}') returning id`);
  sql(`insert into public.workspace_members (workspace_id, user_id, role) values ('${ws}', '${solo.id}', 'owner')`);
  const r1 = await call(solo.token);
  ok(r1.status === 200, `único membro → ${r1.status} ${JSON.stringify(await r1.json())}`);
  ok(sql(`select count(*) from auth.users where id='${solo.id}'`) === "0", "usuário removido do Auth");
  ok(sql(`select count(*) from public.workspaces where id='${ws}'`) === "0", "workspace de membro único removido");

  const owner = await newUser("dono"), other = await newUser("membro");
  const ws2 = sql(`insert into public.workspaces (name, slug, created_by) values ('Equipe', 'eq-${Date.now()}', '${owner.id}') returning id`);
  sql(`insert into public.workspace_members (workspace_id, user_id, role) values ('${ws2}', '${owner.id}', 'owner'), ('${ws2}', '${other.id}', 'editor')`);
  const r2 = await call(owner.token); const j2 = await r2.json();
  ok(r2.status === 409 && j2.error === "sole_owner" && j2.workspaces?.includes("Equipe"), `único proprietário com equipe → ${r2.status} ${JSON.stringify(j2)}`);
  ok(sql(`select count(*) from auth.users where id='${owner.id}'`) === "1", "proprietário preservado");
  ok(fn.logs.includes('"secret":"secret_keys"') && fn.logs.includes('"publishable":"publishable_keys"'), "log registra a origem das chaves (novas)");
  ok(!fn.logs.includes(SECRET) && !fn.logs.includes(PUB), "log não contém valores de chave");
  await stop(fn);

  // 2) sem nenhuma chave → 503 not_configured (não quebra com erro genérico)
  fn = start({}); await waitUp();
  const r3 = await call(other.token);
  ok(r3.status === 503, `sem chaves configuradas → ${r3.status}`);
  await stop(fn);

  // 3) só as LEGADAS (configuração atual da produção): o fallback mantém a função funcionando
  if (process.env.LOCAL_LEGACY_ANON && process.env.LOCAL_LEGACY_SERVICE) {
    fn = start({ SUPABASE_ANON_KEY: process.env.LOCAL_LEGACY_ANON, SUPABASE_SERVICE_ROLE_KEY: process.env.LOCAL_LEGACY_SERVICE }); await waitUp();
    const leg = await newUser("legado");
    const r4 = await call(leg.token);
    ok(r4.status === 200 && sql(`select count(*) from auth.users where id='${leg.id}'`) === "0", `só chaves legadas (fallback) → ${r4.status}`);
    ok(fn.logs.includes('"secret":"legacy"'), "log registra origem legada");
    await stop(fn);
    // 4) chave secreta nova BEM FORMADA mas RECUSADA + legada ativa → nova tentativa com a legada
    fn = start({ SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: PUB }), SUPABASE_SECRET_KEYS: JSON.stringify({ default: "sb_secret_chave_recusada_0000000000" }), SUPABASE_SERVICE_ROLE_KEY: process.env.LOCAL_LEGACY_SERVICE }); await waitUp();
    const rec = await newUser("recusada");
    const r5 = await call(rec.token);
    ok(r5.status === 200 && sql(`select count(*) from auth.users where id='${rec.id}'`) === "0", `nova recusada + legada ativa → ${r5.status} (nova tentativa com a legada)`);
    ok(fn.logs.includes("new secret key rejected"), "log registra a recusa da chave nova (sem valores)");
    await stop(fn);
    // 5) nova recusada SEM legada → falha segura: 500, usuário preservado
    fn = start({ SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: PUB }), SUPABASE_SECRET_KEYS: JSON.stringify({ default: "sb_secret_chave_recusada_0000000000" }) }); await waitUp();
    const keep = await newUser("semlegada");
    const r6 = await call(keep.token);
    ok(r6.status === 500 && sql(`select count(*) from auth.users where id='${keep.id}'`) === "1", `nova recusada sem legada → ${r6.status}, usuário preservado`);
    await stop(fn);
    // 6) nova recusada + legada presente, mas PROIBIDA (fase final) → 500, sem usar a legada
    fn = start({ SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: PUB }), SUPABASE_SECRET_KEYS: JSON.stringify({ default: "sb_secret_chave_recusada_0000000000" }), SUPABASE_SERVICE_ROLE_KEY: process.env.LOCAL_LEGACY_SERVICE, SUPABASE_KEYS_ALLOW_LEGACY: "false" }); await waitUp();
    const r7 = await call(keep.token);
    ok(r7.status === 500 && sql(`select count(*) from auth.users where id='${keep.id}'`) === "1" && !fn.logs.includes("retrying with legacy"), `legada proibida → ${r7.status}, sem nova tentativa com a legada, usuário preservado`);
    await stop(fn);
    sql(`delete from auth.users where id = '${keep.id}'`);
  } else console.log("(fases legadas não executadas: defina LOCAL_LEGACY_ANON e LOCAL_LEGACY_SERVICE)");

  // limpeza dos dados fictícios restantes
  sql(`delete from public.workspaces where id = '${ws2}'`);
  sql(`delete from auth.users where id in ('${owner.id}', '${other.id}')`);
  console.log(fails ? `${fails} FALHA(S)` : "delete-account com chaves novas: sem falhas");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error("ERRO", e.message); process.exit(1); });
