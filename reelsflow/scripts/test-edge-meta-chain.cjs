// Ponta a ponta LOCAL (app → gateway → função no Deno → Postgres). Requer: Supabase local, node scripts/edge-local-gateway.cjs,
// app compilado com NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54341 rodando em :3100, e PUBKEY=<chave pública LOCAL>.
// Uso: node scripts/test-edge-meta-chain.cjs <binário deno> <cópia da pasta da função fora do monorepo>
// Ponta a ponta: POST na rota pública do app → gateway → Edge Function no Deno → Postgres local. Segredo de TESTE.
const { createHmac, randomBytes } = require("node:crypto");
const { execFileSync, spawn } = require("node:child_process");
const PG = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const sql = (q) => execFileSync("psql", [PG, "-qAtc", q], { env: { ...process.env, PGPASSWORD: "postgres" } }).toString().trim();
const SECRET = randomBytes(24).toString("hex"); const [DENO, DIR] = process.argv.slice(2);
let fails = 0; const ok = (c, m) => { console.log(`${c ? "OK  " : "FALHA"} ${m}`); if (!c) fails++; };
const b64url = (b) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const signed = (p, s = SECRET) => { const e = b64url(Buffer.from(JSON.stringify(p))); return `${b64url(createHmac("sha256", s).update(e).digest())}.${e}`; };
const APP = "http://127.0.0.1:3100/api/meta/data-deletion";
const post = (sr) => fetch(APP, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `signed_request=${encodeURIComponent(sr)}` });
(async () => {
  const META = `chain-${Date.now()}`;
  const u = sql(`insert into auth.users (id, email, email_confirmed_at, aud, role) values (gen_random_uuid(), 'deno-chain-${Date.now()}@t.local', now(), 'authenticated', 'authenticated') returning id`);
  const ws = sql(`insert into workspaces (name, slug, created_by) values ('Chain', 'chain-${Date.now()}', '${u}') returning id`);
  const acc = sql(`insert into social_accounts (workspace_id, platform, external_account_id, display_name) values ('${ws}', 'instagram', 'igch-${Date.now()}', '@c') returning id`);
  sql(`insert into social_account_tokens (social_account_id, workspace_id, token_type, ciphertext, iv, auth_tag, key_version, meta_user_id) values ('${acc}', '${ws}', 'user', 'c', 'i', 't', 1, '${META}')`);
  const fn = spawn(DENO, ["run", "--node-modules-dir=none", "--allow-net", "--allow-env", "index.ts"], { cwd: DIR, env: { PATH: process.env.PATH, HOME: process.env.HOME, SUPABASE_DB_URL: PG, META_APP_SECRET: SECRET }, stdio: "ignore" });
  for (let i = 0; i < 120; i++) { try { await fetch("http://127.0.0.1:8000/"); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
  const r1 = await post(signed({ algorithm: "HMAC-SHA256", user_id: META })); const j1 = await r1.json();
  ok(r1.status === 200 && /^https:\/\/app\.exemplo\.test\/data-deletion\/[0-9a-f]{24}$/.test(j1.url) && j1.url.endsWith(j1.confirmation_code), `app → função: 200 com {url, confirmation_code} (${r1.status} ${j1.url ?? JSON.stringify(j1)})`);
  ok(sql(`select status from social_accounts where id='${acc}'`) === "disconnected", "app → função → banco: conta desconectada");
  // A página /data-deletion/<código> consulta esta mesma função como anônimo; o Supabase LOCAL não aceita a chave
  // pública nova como token anônimo (o hospedado aceita — conferido em produção, só leitura). Aqui, a função direto:
  const st = await (await fetch("http://127.0.0.1:54341/rest/v1/rpc/data_deletion_status", { method: "POST", headers: { apikey: process.env.PUBKEY, "content-type": "application/json" }, body: JSON.stringify({ p_code: j1.confirmation_code }) })).json();
  ok(st[0]?.status === "completed" && st[0]?.accounts_removed === 1, `status do código consultável: ${JSON.stringify(st[0] ?? null)}`);
  const r2 = await post(signed({ algorithm: "HMAC-SHA256", user_id: META })); ok(r2.status === 200, `repetida pela rota pública → ${r2.status}`);
  const r3 = await post(signed({ algorithm: "HMAC-SHA256", user_id: META }, "errado")); const j3 = await r3.json();
  ok(r3.status === 400 && j3.error === "invalid_signed_request", `assinatura inválida pela rota pública → ${r3.status} ${j3.error}`);
  fn.kill(); await new Promise((r) => fn.once("exit", r));
  const r4 = await post(signed({ algorithm: "HMAC-SHA256", user_id: META })); ok(r4.status === 502 || r4.status === 503, `função fora do ar → rota pública ${r4.status} (sem travar)`);
  sql(`delete from workspaces where id='${ws}'`); sql(`delete from auth.users where id='${u}'`);
  console.log(fails ? `${fails} FALHA(S)` : "ponta a ponta: tudo certo"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error("ERRO", e.message); process.exit(1); });
