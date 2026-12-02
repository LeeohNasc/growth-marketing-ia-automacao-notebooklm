// Teste de integração LOCAL: handle() + ZernioClient real contra uma Zernio FALSA (servidor HTTP deste teste)
// + Postgres local (função link_zernio_account de verdade). Nenhuma chamada à Zernio real.
// Rodar: SUPABASE_DB_URL=postgresql://... deno test --allow-net --allow-env supabase/functions/zernio-connect/index.test.ts
import postgres from "npm:postgres@3.4.9";
import { ZernioClient } from "./connect.bundle.js";
import { handle, safeAppUrl, type Deps } from "./index.ts";

const DB = Deno.env.get("SUPABASE_DB_URL");
const assert = (c: unknown, m: string) => {
  if (!c) throw new Error("falhou: " + m);
};

Deno.test("safeAppUrl: só https, ou http em localhost", () => {
  assert(safeAppUrl("https://app.example"), "https");
  assert(safeAppUrl("http://127.0.0.1:3100"), "localhost");
  assert(!safeAppUrl("http://app.example"), "http externo");
  assert(!safeAppUrl("javascript:alert(1)"), "javascript:");
  assert(!safeAppUrl(""), "vazio");
});

Deno.test({ name: "fluxo completo com Zernio falsa e Postgres local", ignore: !DB, sanitizeResources: false, sanitizeOps: false }, async () => {
  const sql = postgres(DB!, { prepare: false, max: 2 });
  const tag = Date.now().toString(36);
  const uid = async (email: string) => (await sql`insert into auth.users (id, email, email_confirmed_at) values (gen_random_uuid(), ${email}, now()) returning id`)[0].id as string;
  const admin = await uid(`zc-admin-${tag}@exemplo.test`);
  const editor = await uid(`zc-editor-${tag}@exemplo.test`);
  const outsider = await uid(`zc-fora-${tag}@exemplo.test`);
  const adminB = await uid(`zc-adminb-${tag}@exemplo.test`);
  const ws = async (name: string, owner: string) => {
    const id = (await sql`insert into public.workspaces (name, slug, created_by) values (${name}, ${"zc-" + name.toLowerCase() + "-" + tag}, ${owner}) returning id`)[0].id as string;
    await sql`insert into public.workspace_members (workspace_id, user_id, role) values (${id}, ${owner}, 'owner') on conflict do nothing`;
    return id;
  };
  const wsA = await ws("Alfa", admin);
  const wsB = await ws("Beta", adminB);
  await sql`insert into public.workspace_members (workspace_id, user_id, role) values (${wsA}, ${editor}, 'editor')`;

  // ---- Zernio falsa
  const PROFILE_A = "a".repeat(24), PROFILE_OTHER = "c".repeat(24);
  const calls: string[] = [];
  let failNext = false;
  const server = Deno.serve({ port: 0, onListen: () => {} }, (req) => {
    const u = new URL(req.url);
    calls.push(`${req.method} ${u.pathname}${u.search}`);
    if (req.headers.get("authorization") !== "Bearer chave-falsa") return Response.json({ error: "auth" }, { status: 401 });
    if (failNext) return (failNext = false), Response.json({ error: { message: "boom" } }, { status: 500 });
    if (u.pathname === "/api/v1/profiles" && req.method === "GET") {
      const ext = u.searchParams.get("externalId");
      return Response.json({ profiles: ext === wsA ? [{ _id: PROFILE_A, name: "A", externalId: wsA }] : [] });
    }
    if (u.pathname === "/api/v1/profiles" && req.method === "POST") return Response.json({ profile: { _id: "d".repeat(24), name: "novo" } });
    if (u.pathname.startsWith("/api/v1/connect/")) return Response.json({ authUrl: `https://zernio.example/oauth?p=${u.searchParams.get("profileId")}` });
    if (u.pathname === "/api/v1/accounts") {
      const p = u.searchParams.get("profileId");
      if (p !== PROFILE_A) return Response.json({ accounts: [] });
      return Response.json({
        accounts: [
          { _id: "1".repeat(24), platform: "instagram", profileId: PROFILE_A, username: "@aurora", displayName: "Aurora" },
          { _id: "2".repeat(24), platform: "tiktok", profileId: { _id: PROFILE_A }, username: "aurora_tt" },
          // devolvida por engano para o perfil errado: não pode ser vinculada
          { _id: "3".repeat(24), platform: "youtube", profileId: PROFILE_OTHER, username: "outro-cliente" },
        ],
      });
    }
    return Response.json({ error: "not found" }, { status: 404 });
  });
  const base = `http://127.0.0.1:${server.addr.port}/api/v1`;

  const env: Record<string, string> = { ZERNIO_SELF_CONNECT: "true", ZERNIO_API_KEY: "chave-falsa", APP_URL: "https://app.example" };
  const tokens: Record<string, string> = { "tok-admin": admin, "tok-editor": editor, "tok-fora": outsider, "tok-adminb": adminB };
  const deps: Deps = {
    env: (n) => env[n],
    sql: () => postgres(DB!, { prepare: false, max: 1 }),
    getUserId: async (t) => tokens[t] ?? null,
    zernio: () => new ZernioClient({ apiKey: "chave-falsa", baseUrl: base }),
  };
  const call = (token: string | null, body: unknown) =>
    handle(new Request("http://f/", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) }), deps);

  try {
    // desligada por padrão
    env.ZERNIO_SELF_CONNECT = "";
    assert((await call("tok-admin", { action: "start", workspace_id: wsA, platform: "instagram" })).status === 404, "desligada → 404");
    env.ZERNIO_SELF_CONNECT = "true";
    assert((await call(null, { action: "start", workspace_id: wsA, platform: "instagram" })).status === 401, "sem token → 401");
    assert((await call("tok-invalido", { action: "start", workspace_id: wsA, platform: "instagram" })).status === 401, "token inválido → 401");
    assert((await call("tok-fora", { action: "start", workspace_id: wsA, platform: "instagram" })).status === 403, "fora do workspace → 403");
    assert((await call("tok-editor", { action: "start", workspace_id: wsA, platform: "instagram" })).status === 403, "editor → 403");
    assert((await call("tok-admin", { action: "start", workspace_id: wsA, platform: "mock" })).status === 400, "rede não suportada → 400");
    assert((await call("tok-admin", { action: "apagar", workspace_id: wsA })).status === 400, "ação inválida → 400");
    assert(calls.length === 0, "nenhuma chamada à Zernio antes de autorizar");

    // início
    const s = await call("tok-admin", { action: "start", workspace_id: wsA, platform: "instagram" });
    const sb = await s.json();
    assert(s.status === 200 && sb.authUrl === `https://zernio.example/oauth?p=${PROFILE_A}`, "início → authUrl do perfil do workspace");
    const connectCall = calls.find((c) => c.includes("/connect/instagram"))!;
    assert(connectCall.includes(`profileId=${PROFILE_A}`) && connectCall.includes(encodeURIComponent(`https://app.example/w/zc-alfa-${tag}/accounts?zernio=retorno`)), "redirect para a tela de contas do próprio workspace");

    // volta: vincula só as contas do perfil de A
    const f = await call("tok-admin", { action: "finalize", workspace_id: wsA });
    const fb = await f.json();
    assert(f.status === 200 && fb.linked.length === 2 && fb.skipped === 1, `volta → 2 vinculadas, 1 ignorada (${JSON.stringify(fb)})`);
    const rows = await sql`select platform::text, external_account_id, provider, provider_profile_id, status from public.social_accounts where workspace_id = ${wsA} order by platform`;
    assert(rows.length === 2 && rows.every((r) => r.provider === "zernio" && r.provider_profile_id === PROFILE_A && r.status === "active"), "contas gravadas como Zernio, ativas, no perfil de A");
    assert(!rows.some((r) => r.external_account_id === "3".repeat(24)), "conta de outro perfil não foi gravada");

    // repetir não duplica
    await call("tok-admin", { action: "finalize", workspace_id: wsA });
    assert((await sql`select count(*)::int n from public.social_accounts where workspace_id = ${wsA}`)[0].n === 2, "finalize idempotente");

    // outro cliente (B) não alcança as contas de A, mesmo chamando finalize
    const fB = await (await call("tok-adminb", { action: "finalize", workspace_id: wsB })).json();
    assert(fB.linked.length === 0 && fB.profileFound === false, "B sem perfil: nada vinculado");
    assert((await sql`select count(*)::int n from public.social_accounts where workspace_id = ${wsB}`)[0].n === 0, "B continua sem contas");
    // admin de B tentando usar o workspace de A
    assert((await call("tok-adminb", { action: "finalize", workspace_id: wsA })).status === 403, "admin de B no workspace de A → 403");

    // erro da Zernio vira 502, sem vazar detalhes
    failNext = true;
    const e = await call("tok-admin", { action: "start", workspace_id: wsA, platform: "tiktok" });
    const eb = await e.json();
    assert(e.status === 502 && eb.error === "provider_error" && !JSON.stringify(eb).includes("boom"), "erro da Zernio → 502 genérico");
    assert(!JSON.stringify(calls).includes("chave-falsa"), "chave nunca aparece em URL");
  } finally {
    await server.shutdown();
    await sql`delete from public.workspaces where id in (${wsA}, ${wsB})`;
    await sql`delete from auth.users where id in (${admin}, ${editor}, ${outsider}, ${adminB})`;
    await sql.end();
  }
});
