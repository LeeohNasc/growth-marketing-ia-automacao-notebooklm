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

Deno.test("status: só diz se está pronta, sem login e sem chamar a Zernio", async () => {
  const mk = (env: Record<string, string>) => ({
    env: (n: string) => env[n],
    sql: () => { throw new Error("não deve abrir o banco"); },
    getUserId: () => { throw new Error("não deve autenticar"); },
    zernio: () => { throw new Error("não deve chamar a Zernio"); },
  }) as unknown as Deps;
  const status = (env: Record<string, string>, body = '{"action":"status"}') =>
    handle(new Request("http://f/", { method: "POST", body }), mk(env));
  const on = { ZERNIO_SELF_CONNECT: "true", ZERNIO_API_KEY: "chave-falsa" };
  let r = await status({ ...on, APP_URL: "https://app.example/" });
  assert(r.status === 200 && (await r.json()).ready === true, "pronta");
  r = await status({ ...on, APP_URL: "http://app.example" });
  assert(r.status === 200 && (await r.json()).ready === false, "APP_URL inseguro = não pronta");
  r = await status({ ZERNIO_API_KEY: "x", APP_URL: "https://app.example" });
  assert(r.status === 404 && (await r.json()).error === "disabled", "interruptor desligado");
  r = await status({ ZERNIO_SELF_CONNECT: "true", APP_URL: "https://app.example" });
  assert(r.status === 503 && (await r.json()).error === "not_configured", "sem chave");
  r = await status({ ...on, APP_URL: "https://app.example" }, "null");
  assert(r.status === 400, "corpo nulo");
  r = await status({ ...on, APP_URL: "https://app.example" }, '{"action":"start","workspace_id":"00000000-0000-0000-0000-000000000000"}');
  await r.body?.cancel();
  assert(r.status === 401, "início exige login");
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
  await sql`insert into public.subscriptions (workspace_id, plan) values (${wsA}, 'pro') on conflict (workspace_id) do update set plan = 'pro'`;

  const profiles = new Map<string, { _id: string; name: string; externalId: string }>();
  const accounts = new Map<string, Array<Record<string, unknown>>>();
  const callbacks = new Map<string, URL>();
  const deleted: string[] = [];
  const hex = (id: number) => id.toString(16).padStart(24, "0");
  const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen: () => {} }, async req => {
    const u = new URL(req.url);
    if (req.headers.get("authorization") !== "Bearer chave-falsa") return new Response(null, { status: 401 });
    if (u.pathname === "/api/v1/profiles" && req.method === "GET") {
      const ext = u.searchParams.get("externalId") ?? "";
      return Response.json({ profiles: [...profiles.values()].filter(p => p.externalId === ext) });
    }
    if (u.pathname === "/api/v1/profiles" && req.method === "POST") {
      const input = await req.json();
      const profile = { _id: hex(profiles.size + 100), name: input.name, externalId: input.externalId };
      profiles.set(profile._id, profile);
      return Response.json({ profile });
    }
    const del = u.pathname.match(/^\/api\/v1\/profiles\/([0-9a-f]{24})$/);
    if (del && req.method === "DELETE") {
      if ((accounts.get(del[1]) ?? []).length) return Response.json({ error: "active accounts" }, { status: 400 });
      deleted.push(del[1]);
      profiles.delete(del[1]);
      return Response.json({ ok: true });
    }
    const id = u.searchParams.get("profileId") ?? "";
    if (u.pathname.startsWith("/api/v1/connect/")) {
      callbacks.set(id, new URL(u.searchParams.get("redirect_url")!));
      return Response.json({ authUrl: `https://zernio.example/oauth?p=${id}` });
    }
    if (u.pathname === "/api/v1/accounts") return Response.json({ accounts: accounts.get(id) ?? [] });
    return new Response(null, { status: 404 });
  });
  const token = () => `header.${btoa(JSON.stringify({ session_id: crypto.randomUUID() })).replace(/=+$/, "")}.signature`;
  const primary = token(), otherSession = token(), foreign = token(), editorToken = token();
  const tokens = new Map([[primary, admin], [otherSession, admin], [foreign, adminB], [editorToken, editor]]);
  const deps: Deps = {
    env: n => ({ ZERNIO_SELF_CONNECT: "true", ZERNIO_API_KEY: "chave-falsa", APP_URL: "https://app.example" } as Record<string, string>)[n],
    sql: () => postgres(DB!, { prepare: false, max: 1 }),
    getUserId: async t => tokens.get(t) ?? null,
    zernio: () => new ZernioClient({ apiKey: "chave-falsa", baseUrl: `http://127.0.0.1:${server.addr.port}/api/v1` }),
  };
  const call = (token: string, workspace_id: string, data: Record<string, unknown>) => handle(new Request("http://f/", {
    method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ workspace_id, ...data }),
  }), deps);
  const start = (token = primary, ws = wsA, reconnect_id?: string) =>
    call(token, ws, { action: "start", platform: "instagram", reconnect_id });
  const complete = async (r: Response, accountNumber: number, stableNumber = accountNumber) => {
    const body = await r.json();
    assert(r.ok, `início falhou: ${JSON.stringify(body)}`);
    const profile = new URL(body.authUrl).searchParams.get("p")!;
    const attempt = callbacks.get(profile)!.searchParams.get("attempt")!;
    const account_id = hex(accountNumber);
    accounts.set(profile, [{ _id: account_id, profileId: profile, platform: "instagram",
      platformUserId: `app-${stableNumber}`, metadata: { instagramScopedId: `ig-${stableNumber}` }, isActive: true }]);
    return { action: "finalize", attempt, account_id };
  };

  try {
    assert((await start(editorToken)).status === 403, "editor sem acesso");
    // R1: tentativa cancelada apaga o perfil VAZIO que ela mesma criou na Zernio.
    const abandoned = await (await start()).json();
    const abandonedProfile = new URL(abandoned.authUrl).searchParams.get("p")!;
    const abandonedAttempt = callbacks.get(abandonedProfile)!.searchParams.get("attempt")!;
    assert((await call(primary, wsA, { action: "finalize", attempt: abandonedAttempt, canceled: true })).ok, "cancelamento");
    assert(deleted.includes(abandonedProfile) && !profiles.has(abandonedProfile), "perfil vazio da tentativa cancelada removido");
    const starts = await Promise.all([start(), start()]);
    const ok = starts.find(r => r.status === 200);
    assert(ok && starts.some(r => r.status === 409) && profiles.size === 1, "uma reserva concorrente");
    const first = await complete(ok!, 1);
    assert((await call(primary, wsA, { ...first, account_id: hex(77) })).status === 409, "callback adulterado");
    assert((await call(otherSession, wsA, first)).status === 409, "outra sessão do mesmo usuário");
    assert((await call(foreign, wsB, first)).status === 409, "outro workspace");
    assert((await call(foreign, wsA, first)).status === 403, "sem associação ao workspace");
    const callbacksRace = await Promise.all([call(primary, wsA, first), call(primary, wsA, first)]);
    const linked = callbacksRace.find(r => r.status === 200);
    assert(linked && callbacksRace.some(r => r.status === 409), "callback consumido uma vez");
    const firstId = (await linked!.json()).linked[0].id;
    for (const number of [2, 3]) {
      assert((await call(primary, wsA, await complete(await start(), number))).status === 200, `conta ${number}`);
    }
    const duplicate = await complete(await start(), 4, 2);
    assert((await call(primary, wsA, duplicate)).status === 409, "identidade externa duplicada em outro perfil");
    await call(primary, wsA, { ...duplicate, canceled: true });
    assert(deleted.length === 1, "perfil com conta nunca é apagado no cancelamento");

    const wrong = await complete(await start(primary, wsA, firstId), 5, 99);
    assert((await call(primary, wsA, wrong)).status === 409, "reconexão não pode substituir identidade");
    await call(primary, wsA, { ...wrong, canceled: true });
    const correct = await complete(await start(primary, wsA, firstId), 5, 1);
    const reconnected = await call(primary, wsA, correct);
    assert(reconnected.ok && (await reconnected.json()).linked[0].id === firstId, "reconexão preserva id interno");
    const expired = await complete(await start(), 6);
    await sql`update app.zernio_oauth_reservations set expires_at = now() - interval '1 minute' where id = ${expired.attempt}`;
    assert((await call(primary, wsA, expired)).status === 409, "callback expirado");
    const rows = await sql`select id, external_account_id from public.social_accounts where workspace_id = ${wsA}`;
    assert(rows.length === 3 && rows.some(row => row.id === firstId && row.external_account_id === hex(5)), "três vínculos e referência preservada");

    const crossDuplicate = await complete(await start(foreign, wsB), 71, 2);
    assert((await call(foreign, wsB, crossDuplicate)).status === 409, "conta estável não pode ser duplicada entre workspaces");
    await call(foreign, wsB, { ...crossDuplicate, canceled: true });
    const starter = await complete(await start(foreign, wsB), 70);
    assert((await call(foreign, wsB, starter)).ok, "Starter admite a primeira conta");
    const capped = await start(foreign, wsB);
    assert(capped.status === 409 && (await capped.json()).error === "plan_limit", "Starter não reserva segunda conta da mesma rede");
  } finally {
    await server.shutdown();
    await sql`delete from public.workspaces where id in (${wsA}, ${wsB})`;
    await sql`delete from auth.users where id in (${admin}, ${editor}, ${outsider}, ${adminB})`;
    await sql.end();
  }
});
