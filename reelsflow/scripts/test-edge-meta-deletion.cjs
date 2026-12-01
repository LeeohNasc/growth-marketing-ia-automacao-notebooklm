// Testa a Edge Function REAL (supabase/functions/meta-data-deletion/index.ts) no Deno contra o Postgres LOCAL.
// Segredo de TESTE, gerado aqui (nunca o real). Uso (fora do monorepo, para o Deno não usar o node_modules do pnpm):
//   cp supabase/functions/meta-data-deletion/*.ts /tmp/edge/ && node scripts/test-edge-meta-deletion.cjs <binário deno> /tmp/edge
// Requer o Supabase local (Postgres em 127.0.0.1:54322 com as migrations).
const { createHmac, randomBytes } = require("node:crypto");
const { execFileSync, spawn } = require("node:child_process");
const PG = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const sql = (q) => execFileSync("psql", [PG, "-qAtc", q], { env: { ...process.env, PGPASSWORD: "postgres" } }).toString().trim();
const SECRET = randomBytes(24).toString("hex");
const DENO = process.argv[2], DIR = process.argv[3];
let fails = 0; const ok = (c, m) => { console.log(`${c ? "OK  " : "FALHA"} ${m}`); if (!c) fails++; };
const b64url = (b) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const signed = (p, s = SECRET) => { const e = b64url(Buffer.from(JSON.stringify(p))); return `${b64url(createHmac("sha256", s).update(e).digest())}.${e}`; };
function start(port, env) {
  const p = spawn(DENO, ["run", "--node-modules-dir=none", "--allow-net", "--allow-env", "index.ts"], { cwd: DIR, env: { PATH: process.env.PATH, HOME: process.env.HOME, SUPABASE_DB_URL: PG, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  p.logs = ""; p.stdout.on("data", (d) => (p.logs += d)); p.stderr.on("data", (d) => (p.logs += d));
  return p;
}
const post = (port, body) => fetch(`http://127.0.0.1:${port}/`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body });
async function waitUp(port) { for (let i = 0; i < 120; i++) { try { await fetch(`http://127.0.0.1:${port}/`); return; } catch { await new Promise((r) => setTimeout(r, 500)); } } throw new Error("função não subiu"); }
(async () => {
  const META = `deno-${Date.now()}`;
  const u = sql(`insert into auth.users (id, email, email_confirmed_at, aud, role) values (gen_random_uuid(), 'deno-${Date.now()}@t.local', now(), 'authenticated', 'authenticated') returning id`);
  const ws = sql(`insert into workspaces (name, slug, created_by) values ('Deno', 'deno-${Date.now()}', '${u}') returning id`);
  const acc = sql(`insert into social_accounts (workspace_id, platform, external_account_id, display_name) values ('${ws}', 'instagram', 'ig-${Date.now()}', '@t') returning id`);
  sql(`insert into social_account_tokens (social_account_id, workspace_id, token_type, ciphertext, iv, auth_tag, key_version, meta_user_id) values ('${acc}', '${ws}', 'user', 'c', 'i', 't', 1, '${META}')`);
  // Deno.serve usa a porta 8000 por padrão; a função não lê PORT, então cada instância roda isolada em sequência.
  let fn = start(8000, { META_APP_SECRET: SECRET }); await waitUp(8000);
  const body = (p, s) => `signed_request=${encodeURIComponent(signed(p, s))}`;
  const r1 = await post(8000, body({ algorithm: "HMAC-SHA256", user_id: META })); const j1 = await r1.json();
  ok(r1.status === 200 && /^[0-9a-f]{24}$/.test(j1.confirmation_code ?? ""), `Deno: solicitação válida → 200 com código (${r1.status})`);
  ok(sql(`select count(*) from social_account_tokens where social_account_id='${acc}'`) === "0" && sql(`select status from social_accounts where id='${acc}'`) === "disconnected", "Deno + banco: credenciais apagadas e conta desconectada pela conexão postgres da função");
  const r2 = await post(8000, body({ algorithm: "HMAC-SHA256", user_id: META })); const j2 = await r2.json();
  ok(r2.status === 200 && j2.confirmation_code !== j1.confirmation_code && sql(`select accounts_removed from data_deletion_requests where confirmation_code='${j2.confirmation_code}'`) === "0", "Deno: repetida → 200, novo código, 0 contas (sem efeito em dobro)");
  const par = await Promise.all(Array.from({ length: 5 }, () => post(8000, body({ algorithm: "HMAC-SHA256", user_id: META }))));
  ok(par.every((r) => r.status === 200), `Deno: 5 simultâneas → ${par.map((r) => r.status).join(",")}`);
  const r3 = await post(8000, body({ algorithm: "HMAC-SHA256", user_id: META }, "segredo-errado"));
  ok(r3.status === 400, `Deno: assinatura inválida → ${r3.status}`);
  const r4 = await fetch("http://127.0.0.1:8000/", { method: "GET" }); ok(r4.status === 405, `Deno: GET → ${r4.status}`);
  const sent = signed({ algorithm: "HMAC-SHA256", user_id: META });
  const leaks = [["segredo", SECRET], ["id", META], ["corpo (assinatura)", sent.split(".")[0]], ["corpo (payload)", sent.split(".")[1]]].filter(([, v]) => fn.logs.includes(v)).map(([k]) => k);
  ok(leaks.length === 0, `Deno: logs da função sem segredo, id ou corpo${leaks.length ? " — encontrado: " + leaks.join(",") : ""} (${fn.logs.split("\n").filter(Boolean).length} linha(s) de log)`);
  fn.kill(); await new Promise((r) => fn.once("exit", r));
  fn = start(8000, {}); await waitUp(8000);
  const r5 = await post(8000, body({ algorithm: "HMAC-SHA256", user_id: META })); ok(r5.status === 503, `Deno: sem META_APP_SECRET → ${r5.status}`);
  fn.kill();
  sql(`delete from workspaces where id='${ws}'`); sql(`delete from auth.users where id='${u}'`);
  console.log(fails ? `${fails} FALHA(S)` : "Edge Function no Deno: tudo certo"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error("ERRO", e.message); process.exit(1); });
