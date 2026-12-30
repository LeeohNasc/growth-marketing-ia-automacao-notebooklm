// Teste de integração LOCAL: handle() + ZernioClient real contra uma Zernio FALSA (servidor HTTP deste teste)
// + Postgres local (função link_zernio_account de verdade). Nenhuma chamada à Zernio real.
// Rodar: SUPABASE_DB_URL=postgresql://... deno test --allow-net --allow-env supabase/functions/zernio-connect/index.test.ts
import postgres from "npm:postgres@3.4.9";
import { ZernioClient } from "./connect.bundle.js";
import { handle, runCleanup, safeAppUrl, type Deps } from "./index.ts";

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

type Platform = "instagram" | "facebook" | "tiktok" | "youtube";
const PLATFORMS: Platform[] = ["instagram", "facebook", "tiktok", "youtube"];

/** Ambiente completo: Zernio falsa (HTTP local), Postgres local, usuários e workspaces sintéticos. */
async function harness() {
  const sql = postgres(DB!, { prepare: false, max: 2 });
  const tag = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const uid = async (email: string) => (await sql`insert into auth.users (id, email, email_confirmed_at) values (gen_random_uuid(), ${email}, now()) returning id`)[0].id as string;
  const admin = await uid(`zc-admin-${tag}@exemplo.test`);
  const admin2 = await uid(`zc-admin2-${tag}@exemplo.test`);
  const editor = await uid(`zc-editor-${tag}@exemplo.test`);
  const adminB = await uid(`zc-adminb-${tag}@exemplo.test`);
  const ws = async (name: string, owner: string) => {
    const id = (await sql`insert into public.workspaces (name, slug, created_by) values (${name}, ${"zc-" + name.toLowerCase() + "-" + tag}, ${owner}) returning id`)[0].id as string;
    await sql`insert into public.workspace_members (workspace_id, user_id, role) values (${id}, ${owner}, 'owner') on conflict do nothing`;
    return id;
  };
  const wsA = await ws("Alfa", admin);
  const wsB = await ws("Beta", adminB);
  await sql`insert into public.workspace_members (workspace_id, user_id, role) values (${wsA}, ${editor}, 'editor'), (${wsA}, ${admin2}, 'admin')`;
  await sql`insert into public.subscriptions (workspace_id, plan) values (${wsA}, 'pro') on conflict (workspace_id) do update set plan = 'pro'`;

  const profiles = new Map<string, { _id: string; name: string; externalId: string }>();
  const accounts = new Map<string, Array<Record<string, unknown>>>();
  const callbacks = new Map<string, URL>();
  const deleted: string[] = [];
  let seq = 100;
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
      const profile = { _id: hex(seq++ * 4096), name: input.name, externalId: input.externalId };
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
  const primary = token(), otherSession = token(), second = token(), foreign = token(), editorToken = token();
  const tokens = new Map([[primary, admin], [otherSession, admin], [second, admin2], [foreign, adminB], [editorToken, editor]]);
  const pending: Promise<unknown>[] = [];
  const deps: Deps = {
    env: n => ({ ZERNIO_SELF_CONNECT: "true", ZERNIO_API_KEY: "chave-falsa", APP_URL: "https://app.example" } as Record<string, string>)[n],
    sql: () => postgres(DB!, { prepare: false, max: 1 }),
    getUserId: async t => tokens.get(t) ?? null,
    zernio: () => new ZernioClient({ apiKey: "chave-falsa", baseUrl: `http://127.0.0.1:${server.addr.port}/api/v1` }),
    background: work => { pending.push(work); },
  };
  /** Espera a limpeza assíncrona disparada pelas chamadas anteriores. */
  const drain = async () => { while (pending.length) await pending.shift(); };
  const call = (token: string, workspace_id: string, data: Record<string, unknown>) => handle(new Request("http://f/", {
    method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ workspace_id, ...data }),
  }), deps);
  const start = (token = primary, ws = wsA, reconnect_id?: string, platform: Platform = "instagram") =>
    call(token, ws, { action: "start", platform, reconnect_id });
  /** Resposta do início → dados da tentativa; opcionalmente simula a autorização concluída na rede. */
  const opened = async (r: Response) => {
    const body = await r.json();
    assert(r.ok && body.authUrl && body.attempt, `início falhou: ${JSON.stringify(body)}`);
    const profile = new URL(body.authUrl).searchParams.get("p")!;
    const attempt = callbacks.get(profile)!.searchParams.get("attempt")!;
    assert(attempt === body.attempt, "tentativa devolvida = tentativa do retorno");
    return { profile, attempt };
  };
  const authorize = (profile: string, platform: Platform, accountNumber: number, stableNumber = accountNumber) => {
    const account_id = hex(accountNumber);
    accounts.set(profile, [{ _id: account_id, profileId: profile, platform, username: `${platform}${stableNumber}`,
      platformUserId: `${platform}-${stableNumber}`, metadata: platform === "instagram" ? { instagramScopedId: `ig-${stableNumber}` } : {},
      isActive: true }]);
    return account_id;
  };
  const complete = async (r: Response, accountNumber: number, stableNumber = accountNumber, platform: Platform = "instagram") => {
    const { profile, attempt } = await opened(r);
    return { action: "finalize", attempt, account_id: authorize(profile, platform, accountNumber, stableNumber) };
  };
  const status = async (attempt: string) =>
    (await sql`select status, cleanup from app.zernio_oauth_reservations where id = ${attempt}`)[0] as { status: string; cleanup: string } | undefined;
  const close = async () => {
    await drain();
    await server.shutdown();
    await sql`delete from public.workspaces where id in (${wsA}, ${wsB})`;
    await sql`delete from auth.users where id in (${admin}, ${admin2}, ${editor}, ${adminB})`;
    await sql.end();
  };
  return { sql, wsA, wsB, primary, otherSession, second, foreign, editorToken, profiles, accounts, deleted, hex, call, start,
    opened, authorize, complete, status, drain, close, deps };
}

Deno.test({ name: "fluxo completo com Zernio falsa e Postgres local", ignore: !DB, sanitizeResources: false, sanitizeOps: false }, async () => {
  const h = await harness();
  const { sql, wsA, wsB, primary, otherSession, foreign, editorToken, profiles, deleted, hex, call, start, complete, drain } = h;
  try {
    assert((await start(editorToken)).status === 403, "editor sem acesso");
    // Cancelamento: o perfil VAZIO da tentativa é removido na limpeza assíncrona.
    const abandoned = await h.opened(await start());
    assert((await call(primary, wsA, { action: "finalize", attempt: abandoned.attempt, canceled: true })).ok, "cancelamento (contrato antigo)");
    await drain();
    assert(deleted.includes(abandoned.profile) && !profiles.has(abandoned.profile), "perfil vazio da tentativa cancelada removido");
    // Dois inícios simultâneos do mesmo usuário e rede: nenhum é bloqueado; o mais recente substitui o outro.
    // Se a substituição chega antes de o primeiro terminar, ele responde invalid_attempt (o link já não serviria).
    const starts = await Promise.all([start(), start()]);
    const codes = await Promise.all(starts.map(async r => r.status === 200 ? "ok" : (await r.clone().json()).error));
    assert(codes.includes("ok") && codes.every(c => c === "ok" || c === "invalid_attempt"), `nenhum início bloqueado: ${codes}`);
    const both = await Promise.all(starts.filter(r => r.status === 200).map(r => h.opened(r)));
    const states = await sql`select id, status, profile_id from app.zernio_oauth_reservations where workspace_id = ${wsA}
      and status in ('pending', 'superseded') order by created_at desc limit 2`;
    assert(states.filter(s => s.status === "pending").length === 1 && states.some(s => s.status === "superseded"), "uma ativa e uma substituída");
    const liveRow = states.find(s => s.status === "pending")!, oldRow = states.find(s => s.status === "superseded")!;
    const live = both.find(b => b.attempt === liveRow.id) ?? { attempt: liveRow.id as string, profile: liveRow.profile_id as string };
    const old = { attempt: oldRow.id as string, profile: oldRow.profile_id as string };
    const oldAccount = h.authorize(old.profile, "instagram", 60);
    assert((await call(primary, wsA, { action: "finalize", attempt: old.attempt, account_id: oldAccount })).status === 409, "callback de tentativa substituída recusado");
    h.accounts.delete(old.profile);
    const first = { action: "finalize", attempt: live.attempt, account_id: h.authorize(live.profile, "instagram", 1) };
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
    assert((await h.status(duplicate.attempt))?.status === "failed", "recusa definitiva invalida a tentativa");
    assert((await call(primary, wsA, duplicate)).status === 409, "retorno repetido da tentativa recusada");
    await drain();
    const dupProfile = (await sql`select profile_id from app.zernio_oauth_reservations where id = ${duplicate.attempt}`)[0].profile_id;
    assert(!deleted.includes(dupProfile) && (await h.status(duplicate.attempt))?.cleanup === "kept", "perfil com conta nunca é apagado");

    const wrong = await complete(await start(primary, wsA, firstId), 5, 99);
    assert((await call(primary, wsA, wrong)).status === 409, "reconexão não pode substituir identidade");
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
    const starter = await complete(await start(foreign, wsB), 70);
    assert((await call(foreign, wsB, starter)).ok, "Starter admite a primeira conta");
    const capped = await start(foreign, wsB);
    assert(capped.status === 409 && (await capped.json()).error === "plan_limit", "Starter não reserva segunda conta da mesma rede");
  } finally {
    await h.close();
  }
});

Deno.test({ name: "sem bloqueio: janela fechada, cancelamento, troca de rede e reconexão imediata (4 redes)", ignore: !DB, sanitizeResources: false, sanitizeOps: false }, async () => {
  const h = await harness();
  const { wsA, primary, second, foreign, call, start, drain, deleted } = h;
  try {
    let n = 200;
    for (const [i, platform] of PLATFORMS.entries()) {
      const next = PLATFORMS[(i + 1) % PLATFORMS.length];
      // 1) Janela fechada (detectada pelo navegador) → outra rede começa na hora.
      const a = await h.opened(await start(primary, wsA, undefined, platform));
      const ended = await call(primary, wsA, { action: "end", attempt: a.attempt, reason: "abandoned" });
      assert(ended.ok && (await ended.json()).ended === "abandoned", `${platform}: janela fechada registrada`);
      const other = await start(primary, wsA, undefined, next);
      assert(other.status === 200, `${platform}: ${next} inicia logo após fechar a janela`);
      const b = await h.opened(other);
      // 2) Mesmo SEM aviso do navegador (aba fechada, celular): reconectar a mesma rede funciona e substitui.
      const again = await start(primary, wsA, undefined, platform);
      assert(again.status === 200, `${platform}: reconexão imediata da mesma rede`);
      const c = await h.opened(again);
      assert((await h.status(a.attempt))?.status === "superseded", `${platform}: tentativa abandonada substituída`);
      assert((await h.status(b.attempt))?.status === "pending", `${platform}: a outra rede continua válida`);
      await drain(); // a limpeza assíncrona da substituída roda aqui (perfil ainda vazio)
      assert(deleted.includes(a.profile), `${platform}: perfil vazio da substituída removido`);
      // 3) Callback antigo (da janela fechada) chega depois: recusado, sem vínculo.
      const oldAccount = h.authorize(a.profile, platform, n++);
      const late = await call(primary, wsA, { action: "finalize", attempt: a.attempt, account_id: oldAccount });
      assert(late.status === 409 && (await late.json()).error === "invalid_attempt", `${platform}: callback antigo recusado`);
      h.accounts.delete(a.profile);
      // 4) Cancelamento explícito → nova tentativa da mesma rede na hora.
      assert((await call(primary, wsA, { action: "end", attempt: c.attempt, reason: "canceled" })).ok, `${platform}: cancelar`);
      assert((await h.status(c.attempt))?.status === "canceled", `${platform}: cancelada`);
      const d = await h.opened(await start(primary, wsA, undefined, platform));
      // 5) Conclusão normal da tentativa atual.
      const ok = await call(primary, wsA, { action: "finalize", attempt: d.attempt, account_id: h.authorize(d.profile, platform, n++) });
      assert(ok.status === 200 && (await ok.json()).linked[0].platform === platform, `${platform}: conectada`);
      // 6) Retorno legítimo depois de a janela "fechar" (falso positivo do navegador): ainda conclui.
      const e = await h.opened(await start(primary, wsA, undefined, next));
      await call(primary, wsA, { action: "end", attempt: e.attempt, reason: "abandoned" });
      const lateOk = await call(primary, wsA, { action: "finalize", attempt: e.attempt, account_id: h.authorize(e.profile, next, n++) });
      assert(lateOk.status === 200, `${platform}: retorno após aviso de janela fechada ainda conclui`);
      await call(primary, wsA, { action: "end", attempt: b.attempt, reason: "canceled" });
      await drain();
      assert(deleted.includes(a.profile) && deleted.includes(c.profile) && deleted.includes(b.profile), `${platform}: perfis vazios limpos`);
      assert(!deleted.includes(d.profile) && !deleted.includes(e.profile), `${platform}: perfis vinculados preservados`);
      // Limpa os vínculos para a próxima rede caber no plano.
      await h.sql`delete from public.social_accounts where workspace_id = ${wsA}`;
    }
    // Tentativas simultâneas de redes diferentes e de administradores diferentes não se bloqueiam.
    const many = await Promise.all([
      ...PLATFORMS.map(p => start(primary, wsA, undefined, p)),
      start(second, wsA, undefined, "instagram"),
    ]);
    assert(many.every(r => r.status === 200), "cinco tentativas simultâneas iniciadas");
    const opened = await Promise.all(many.map(r => h.opened(r)));
    const finals = await Promise.all(opened.map((o, i) => call(i === 4 ? second : primary, wsA, {
      action: "finalize", attempt: o.attempt, account_id: h.authorize(o.profile, i === 4 ? "instagram" : PLATFORMS[i], 900 + i),
    })));
    assert(finals.every(r => r.status === 200), "todas concluídas sem conflito");
    // Isolamento: outro cliente não encerra tentativa alheia.
    const mine = await h.opened(await start(primary, wsA, undefined, "tiktok"));
    assert((await call(foreign, wsA, { action: "end", attempt: mine.attempt, reason: "canceled" })).status === 403, "cliente de fora não encerra");
    assert((await h.status(mine.attempt))?.status === "pending", "tentativa intacta");
  } finally {
    await h.close();
  }
});

Deno.test({ name: "limites do plano com tentativas simultâneas e limpeza segura", ignore: !DB, sanitizeResources: false, sanitizeOps: false }, async () => {
  const h = await harness();
  const { sql, wsA, primary, call, start, drain, deleted } = h;
  try {
    // Pro com teto total de 2 contas: três redes autorizadas ao mesmo tempo → só duas vinculam.
    await sql`update public.subscriptions set limits = '{"social_accounts": 2}'::jsonb where workspace_id = ${wsA}`;
    const tries = await Promise.all((["instagram", "tiktok", "youtube"] as Platform[]).map(p => start(primary, wsA, undefined, p)));
    assert(tries.every(r => r.status === 200), "três inícios (nenhuma conta ainda)");
    const open = await Promise.all(tries.map(r => h.opened(r)));
    const finals = await Promise.all(open.map((o, i) => call(primary, wsA, {
      action: "finalize", attempt: o.attempt, account_id: h.authorize(o.profile, (["instagram", "tiktok", "youtube"] as Platform[])[i], 500 + i),
    })));
    const codes = await Promise.all(finals.map(async r => r.status === 200 ? "ok" : (await r.json()).error));
    assert(codes.filter(c => c === "ok").length === 2 && codes.includes("plan_limit"), `limite respeitado: ${codes}`);
    const linked = await sql`select count(*)::int as n from public.social_accounts where workspace_id = ${wsA}`;
    assert(linked[0].n === 2, "nunca acima do contratado");
    const capped = await start(primary, wsA, undefined, "facebook");
    assert(capped.status === 409 && (await capped.json()).error === "plan_limit", "nova tentativa já avisa o limite");
    await drain();
    const refused = open[codes.indexOf("plan_limit")];
    assert(!deleted.includes(refused.profile), "perfil com conta autorizada é preservado (revisão manual)");
    // Perfil referenciado por uma conta vinculada nunca é apagado, mesmo se a tentativa aparecer na fila.
    const linkedProfile = (await sql`select provider_profile_id from public.social_accounts where workspace_id = ${wsA} limit 1`)[0].provider_profile_id;
    // Reinsere na fila a tentativa ORIGINAL desse perfil (mesmo externalId), como se um bug a tivesse reaberto.
    const original = h.profiles.get(linkedProfile)!.externalId;
    const [fake] = await sql`insert into app.zernio_oauth_reservations (id, workspace_id, user_id, session_id, platform, profile_id, status, cleanup, cleanup_next_at)
      select ${original}, ${wsA}, user_id, session_id, platform, ${linkedProfile}, 'superseded', 'pending', now() - interval '1 hour'
        from app.zernio_oauth_reservations where workspace_id = ${wsA} limit 1 returning id`;
    h.accounts.delete(linkedProfile); // mesmo que a Zernio dissesse "sem contas"
    const r = await runCleanup(h.deps, 10);
    assert(!deleted.includes(linkedProfile) && (await h.status(fake.id))?.cleanup === "kept" && r.kept >= 1, "perfil vinculado preservado");
    // Expiração: só limpeza. Uma tentativa vencida não impede nada e vira 'expired' na limpeza.
    await sql`update public.subscriptions set limits = '{}'::jsonb where workspace_id = ${wsA}`;
    const x = await h.opened(await start(primary, wsA, undefined, "facebook"));
    await sql`update app.zernio_oauth_reservations set expires_at = now() - interval '1 second' where id = ${x.attempt}`;
    assert((await start(primary, wsA, undefined, "tiktok")).status === 200, "vencida não bloqueia");
    await drain();
    assert((await h.status(x.attempt))?.status === "expired" && deleted.includes(x.profile), "vencida expirada e limpa");
  } finally {
    await h.close();
  }
});
