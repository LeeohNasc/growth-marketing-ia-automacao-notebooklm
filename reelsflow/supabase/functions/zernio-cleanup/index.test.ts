// Teste LOCAL da limpeza agendada: handleCleanup() + ZernioClient real contra uma Zernio FALSA + Postgres local.
// Nenhuma chamada à Zernio real. O Vault é simulado (só neste banco de teste) por uma tabela vault.decrypted_secrets.
// Rodar: SUPABASE_DB_URL=postgresql://... deno test --allow-net --allow-env --allow-read supabase/functions/zernio-cleanup/index.test.ts
import postgres from "npm:postgres@3.4.9";
import { ZernioClient } from "../zernio-connect/connect.bundle.js";
import { handleCleanup, safeEqual, type CleanupDeps } from "./index.ts";

const DB = Deno.env.get("SUPABASE_DB_URL");
const assert = (c: unknown, m: string) => {
  if (!c) throw new Error("falhou: " + m);
};
const SECRET = "segredo-de-teste-" + crypto.randomUUID();

Deno.test("safeEqual", () => {
  assert(safeEqual("abc", "abc") && !safeEqual("abc", "abd") && !safeEqual("abc", "abcd") && !safeEqual("", ""), "comparação");
});

Deno.test({ name: "limpeza agendada: autenticação, segurança, concorrência, retentativas e alertas", ignore: !DB, sanitizeResources: false, sanitizeOps: false }, async () => {
  const sql = postgres(DB!, { prepare: false, max: 2 });
  await sql`create schema if not exists vault`;
  await sql`create table if not exists vault.decrypted_secrets (name text primary key, decrypted_secret text)`;
  await sql`insert into vault.decrypted_secrets values ('zernio_cleanup_secret', ${SECRET}) on conflict (name) do update set decrypted_secret = excluded.decrypted_secret`;
  await sql`delete from app.zernio_oauth_reservations`;
  await sql`delete from app.zernio_cleanup_runs`;
  await sql`update app.zernio_cleanup_state set lease_until = null`;
  await sql`delete from public.ops_alerts where kind like 'zernio_cleanup%'`;

  const tag = Date.now().toString(36);
  const uid = async (e: string) => (await sql`insert into auth.users (id, email, email_confirmed_at) values (gen_random_uuid(), ${e}, now()) returning id`)[0].id as string;
  const ua = await uid(`zcl-a-${tag}@exemplo.test`), ub = await uid(`zcl-b-${tag}@exemplo.test`);
  const ws = async (n: string, owner: string) => {
    const id = (await sql`insert into public.workspaces (name, slug, created_by) values (${n}, ${"zcl-" + n.toLowerCase() + "-" + tag}, ${owner}) returning id`)[0].id as string;
    await sql`insert into public.workspace_members (workspace_id, user_id, role) values (${id}, ${owner}, 'owner') on conflict do nothing`;
    return id;
  };
  const wa = await ws("Alfa", ua), wb = await ws("Beta", ub);

  // Zernio falsa com contador de chamadas, atraso e falha controláveis.
  const profiles = new Map<string, { _id: string; externalId: string }>();
  const accounts = new Map<string, unknown[]>();
  const deleted: string[] = [];
  let calls = 0, delay = 0, failDelete = false;
  const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen: () => {} }, async req => {
    calls++;
    if (delay) await new Promise(r => setTimeout(r, delay));
    const u = new URL(req.url);
    if (req.headers.get("authorization") !== "Bearer chave-falsa") return new Response(null, { status: 401 });
    if (u.pathname === "/api/v1/profiles" && req.method === "GET") {
      const ext = u.searchParams.get("externalId") ?? "";
      return Response.json({ profiles: [...profiles.values()].filter(p => p.externalId === ext) });
    }
    const del = u.pathname.match(/^\/api\/v1\/profiles\/([0-9a-f]{24})$/);
    if (del && req.method === "DELETE") {
      if (failDelete) return Response.json({ error: "instável" }, { status: 503 });
      if ((accounts.get(del[1]) ?? []).length) return Response.json({ error: "active accounts" }, { status: 409 });
      deleted.push(del[1]);
      profiles.delete(del[1]);
      return Response.json({ ok: true }, { status: 202 });
    }
    if (u.pathname === "/api/v1/accounts") return Response.json({ accounts: accounts.get(u.searchParams.get("profileId") ?? "") ?? [] });
    return new Response(null, { status: 404 });
  });
  const deps: CleanupDeps = {
    env: n => (n === "ZERNIO_API_KEY" ? "chave-falsa" : undefined),
    sql: () => postgres(DB!, { prepare: false, max: 1 }),
    zernio: () => new ZernioClient({ apiKey: "chave-falsa", baseUrl: `http://127.0.0.1:${server.addr.port}/api/v1` }),
  };
  const call = (headers: Record<string, string> = { "x-cleanup-secret": SECRET }, method = "POST") =>
    handleCleanup(new Request("http://f/", { method, headers, body: method === "POST" ? "{}" : undefined }), deps);
  let seq = 1;
  const hex = () => (0xabc000 + seq++).toString(16).padStart(24, "0");
  /** Tentativa com perfil próprio na Zernio falsa. */
  const attempt = async (w: string, u: string, status: string, opts: { expired?: boolean; cleanup?: string; ownProfile?: boolean; account?: boolean } = {}) => {
    const profile = hex();
    const [r] = await sql`insert into app.zernio_oauth_reservations (workspace_id, user_id, session_id, platform, profile_id, status,
        expires_at, cleanup, cleanup_next_at, ended_at)
      values (${w}, ${u}, gen_random_uuid(), 'instagram', ${profile}, ${status},
        now() + ${opts.expired ? "-1 minute" : "10 minutes"}::interval, ${opts.cleanup ?? "none"},
        ${opts.cleanup === "pending" ? sql`now()` : null}, ${status === "pending" || status === "abandoned" ? null : sql`now()`})
      returning id`;
    profiles.set(profile, { _id: profile, externalId: opts.ownProfile === false ? crypto.randomUUID() : r.id });
    if (opts.account) accounts.set(profile, [{ _id: hex(), profileId: profile, platform: "instagram" }]);
    return { id: r.id as string, profile };
  };
  const row = async (id: string) => (await sql`select status, cleanup, cleanup_attempts from app.zernio_oauth_reservations where id = ${id}`)[0];
  const due = async () => (await sql`select app.zernio_cleanup_due() as n`)[0].n as number;

  try {
    // 1. Autenticação exclusiva de servidor.
    assert((await call({})).status === 403, "sem cabeçalho");
    assert((await call({ "x-cleanup-secret": "errado" })).status === 403, "segredo errado");
    assert((await call({ "x-cleanup-secret": SECRET + "x" })).status === 403, "segredo com sufixo");
    assert((await call({ "x-cleanup-secret": SECRET }, "GET")).status === 403, "só POST");
    assert(calls === 0, "nenhuma chamada à Zernio sem autenticação");

    // 2. Fila vazia: nenhuma chamada à Zernio; execução registrada.
    let r = await call();
    let body = await r.json();
    assert(r.status === 200 && body.claimed === 0 && calls === 0, "fila vazia não chama a Zernio");
    assert((await sql`select count(*)::int n from app.zernio_cleanup_runs where source = 'cron'`)[0].n === 1, "execução registrada");
    assert(Object.keys(body).every(k => ["claimed", "done", "kept", "retry", "skipped"].includes(k)), "resposta só com contagens");

    // 3. Matriz de segurança (dois clientes).
    const expiredEmpty = await attempt(wa, ua, "abandoned", { expired: true });            // vencida, vazia → apaga
    const liveAbandoned = await attempt(wa, ua, "abandoned");                              // no prazo → intocada
    const livePending = await attempt(wb, ub, "pending");                                  // em andamento → intocada
    const withAccount = await attempt(wb, ub, "superseded", { cleanup: "pending", account: true }); // conta autorizada → preserva
    const linked = await attempt(wa, ua, "canceled", { cleanup: "pending" });              // perfil vinculado → preserva
    await sql`set session_replication_role = replica`;
    await sql`insert into public.social_accounts (workspace_id, platform, provider, display_name, external_account_id, provider_profile_id, status)
      values (${wa}, 'instagram', 'zernio', 'Conta legítima', ${hex()}, ${linked.profile}, 'active')`;
    await sql`set session_replication_role = default`;
    const foreignProfile = await attempt(wb, ub, "failed", { cleanup: "pending", ownProfile: false }); // perfil de outro dono → preserva
    const otherWsEmpty = await attempt(wb, ub, "canceled", { cleanup: "pending" });        // outro cliente, vazia → apaga
    assert(await due() === 5, "5 itens na fila (a vencida entrou; as vivas não)");
    calls = 0;
    body = await (await call()).json();
    // done = 2 excluídos + 1 "nada nosso a excluir" (perfil de outro dono: a Zernio não o associa a esta tentativa).
    assert(body.claimed === 5 && body.done === 3 && body.kept === 2, `resultado ${JSON.stringify(body)}`);
    assert(deleted.length === 2, `exatamente 2 exclusões (${deleted.length})`);
    assert(deleted.includes(expiredEmpty.profile) && deleted.includes(otherWsEmpty.profile), "vazias e encerradas apagadas nos dois clientes");
    for (const k of [liveAbandoned, livePending, withAccount, linked, foreignProfile]) assert(!deleted.includes(k.profile), "preservado");
    assert((await row(liveAbandoned.id)).status === "abandoned" && (await row(livePending.id)).status === "pending", "tentativas vivas intactas");
    assert((await sql`select count(*)::int n from public.social_accounts where provider_profile_id = ${linked.profile}`)[0].n === 1, "conta legítima intacta");
    assert(calls <= 5 * 3, `no máximo 3 chamadas por item (${calls})`);
    await sql`select app.zernio_cleanup_alerts()`;
    assert((await sql`select count(*)::int n from public.ops_alerts where kind = 'zernio_cleanup_kept' and resolved_at is null`)[0].n === 1, "alerta de revisão manual no painel");

    // 4. Concorrência: duas execuções ao mesmo tempo → uma só trabalha; nada é apagado duas vezes.
    for (let i = 0; i < 3; i++) await attempt(wa, ua, "superseded", { cleanup: "pending" });
    delay = 80;
    const both = await Promise.all([call(), call()]);
    const bodies = await Promise.all(both.map(b => b.json()));
    delay = 0;
    assert(bodies.some(b => b.skipped === "locked") && bodies.some(b => b.claimed === 3), `uma execução por vez ${JSON.stringify(bodies)}`);
    assert(new Set(deleted).size === deleted.length, "nenhum perfil apagado duas vezes");
    // Arrendamento vencido (função caiu) não trava para sempre.
    await sql`update app.zernio_cleanup_state set lease_until = now() - interval '1 second'`;
    assert((await (await call()).json()).skipped === null, "arrendamento vencido liberado");

    // 5. Lote máximo de 5 por execução.
    for (let i = 0; i < 7; i++) await attempt(wb, ub, "canceled", { cleanup: "pending" });
    assert((await (await call()).json()).claimed === 5, "lote de 5");
    assert((await (await call()).json()).claimed === 2, "restante na execução seguinte");

    // 6. Retentativas com espera crescente; após 5 falhas, preserva para revisão e alerta de falha repetida.
    const flaky = await attempt(wa, ua, "expired", { cleanup: "pending" });
    failDelete = true;
    for (let i = 1; i <= 5; i++) {
      await sql`update app.zernio_oauth_reservations set cleanup_next_at = now() where id = ${flaky.id} and cleanup = 'pending'`;
      body = await (await call()).json();
      assert(body.retry === 1, `tentativa ${i} adiada`);
    }
    failDelete = false;
    const f = await row(flaky.id);
    assert(f.cleanup === "kept" && f.cleanup_attempts === 5 && !deleted.includes(flaky.profile), "após 5 falhas: preservado");
    assert((await sql`select count(*)::int n from public.ops_alerts where kind = 'zernio_cleanup_failing' and resolved_at is null`)[0].n === 1, "alerta de falha repetida");
    assert((await sql`select count(*)::int n from app.zernio_cleanup_runs where failed`)[0].n >= 5, "falhas registradas");
    // Recuperação: execuções bem-sucedidas resolvem o alerta de falha.
    for (let i = 0; i < 3; i++) await call();
    assert((await sql`select count(*)::int n from public.ops_alerts where kind = 'zernio_cleanup_failing' and resolved_at is null`)[0].n === 0, "alerta resolvido sozinho");

    // 7. Passo agendado: sem endereço configurado não despacha; a vencida é marcada só no banco.
    const tickExp = await attempt(wa, ua, "pending", { expired: true });
    const [t] = await sql`select app.zernio_cleanup_tick() as t`;
    assert(t.t.due >= 1 && t.t.dispatched === false && (await row(tickExp.id)).status === "expired", "tick sem URL: só banco");
    assert((await sql`select count(*)::int n from public.ops_alerts where kind = 'zernio_cleanup_stalled' and resolved_at is null`)[0].n === 1, "alerta de rotina não configurada");
  } finally {
    await server.shutdown();
    await sql`delete from app.zernio_oauth_reservations where workspace_id in (${wa}, ${wb})`;
    await sql`delete from public.workspaces where id in (${wa}, ${wb})`;
    await sql`delete from auth.users where id in (${ua}, ${ub})`;
    await sql.end();
  }
});
