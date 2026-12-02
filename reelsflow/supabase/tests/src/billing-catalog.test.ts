// Catálogo versionado, entitlements e quotas (migration 21).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DENIED, addMember, asUser, createUser, createWorkspaceAs, expectPgError, pool, uniqueEmail } from "./helpers";

afterAll(async () => {
  await pool.end();
});

const q = <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => pool.query<T & Record<string, unknown>>(sql, args).then((r) => r.rows);
const versionId = async (plan: string, version: number) =>
  (await q<{ id: string }>("select id from public.billing_plan_versions where plan = $1 and version = $2", [plan, version]))[0]!.id;
const limits = async (ws: string) => (await q<{ l: Record<string, number> }>("select app.workspace_limits($1) as l", [ws]))[0]!.l;
const reserve = async (ws: string, metric: string, key: string, qty = 1, period: string | null = null) =>
  (await q<{ r: Record<string, unknown> }>("select public.quota_reserve($1, $2, $3, $4, interval '1 hour', $5::date) as r", [ws, metric, qty, key, period]))[0]!.r;
const used = async (ws: string, metric: string, period?: string) =>
  Number((await q<{ n: string }>("select app.quota_used($1, $2, coalesce($3::date, app.quota_period($1))) as n", [ws, metric, period ?? null]))[0]!.n);
// Cria uma versão nova (rascunho) de um plano com limites de teste, e ativa.
let testVersion = 100;
async function activeVersion(plan: string, lim: Record<string, number>, features: Record<string, boolean> = {}) {
  testVersion += 1;
  const id = (await q<{ id: string }>(
    "insert into public.billing_plan_versions (plan, version, limits, features, note) values ($1, $2, $3, $4, 'teste') returning id",
    [plan, testVersion, JSON.stringify(lim), JSON.stringify(features)],
  ))[0]!.id;
  await pool.query("select public.billing_activate_plan_version($1)", [id]);
  return id;
}
// Versão em rascunho presa só ao workspace do teste (não muda o plano global de outras suítes).
async function pinnedVersion(plan: string, lim: Record<string, number>) {
  testVersion += 1;
  return (await q<{ id: string }>(
    "insert into public.billing_plan_versions (plan, version, limits, note) values ($1, $2, $3, 'teste') returning id",
    [plan, testVersion, JSON.stringify(lim)],
  ))[0]!.id;
}

describe("catálogo: comportamento atual preservado", () => {
  it("starter/pro/agency ativos com os limites da migration 5; pagos novos só em rascunho e não aprovados", async () => {
    const rows = await q<{ plan: string; version: number; status: string; limits: unknown; note: string }>(
      "select plan, version, status, limits, note from public.billing_plan_versions where version < 100 order by plan, version");
    const by = (p: string, v: number) => rows.find((r) => r.plan === p && r.version === v)!;
    expect(by("starter", 1)).toMatchObject({ status: "active", limits: { seats: 1, accounts_per_platform: 1, videos: 200, storage_bytes: 10737418240 } });
    expect(by("pro", 1)).toMatchObject({ status: "active", limits: { seats: 3, accounts_per_platform: 5, videos: 2000, storage_bytes: 107374182400 } });
    expect(by("agency", 1)).toMatchObject({ status: "active", limits: { seats: 20, accounts_per_platform: 50 } });
    for (const [p, v] of [["business", 1], ["pro", 2], ["premium", 1]] as const) {
      expect(by(p, v).status).toBe("draft");
      expect(by(p, v).note).toMatch(/NÃO aprovados/);
    }
  });

  it("workspace novo nasce starter com os mesmos limites de antes; plan_defaults continua igual", async () => {
    const u = await createUser({ email: uniqueEmail("cat") });
    const ws = (await createWorkspaceAs(u, "Catálogo")).id;
    expect(await limits(ws)).toEqual({ seats: 1, accounts_per_platform: 1, videos: 200, storage_bytes: 10737418240 });
    expect((await q("select app.plan_defaults('agency') as d"))[0]!.d).toMatchObject({ seats: 20 });
  });

  it("nenhum preço semeado e o catálogo público só mostra versões ativas, sem IDs da Stripe", async () => {
    // (outras suítes cadastram preços fictícios em planos de teste próprios; aqui só os planos reais)
    expect(Number((await q(`select count(*) n from public.billing_prices pr join public.billing_plan_versions v on v.id = pr.plan_version_id
                            where v.plan in ('starter','business','pro','premium','agency') and v.version < 100`))[0]!.n)).toBe(0);
    const cat = (await asUser(null, (db) => db.query("select public.billing_catalog() as c"))).rows[0].c as Array<Record<string, unknown>>;
    expect(cat.map((p) => p.plan)).toContain("starter");
    expect(cat.map((p) => p.plan)).not.toContain("business"); // rascunho
    expect(JSON.stringify(cat)).not.toContain("price_");
  });
});

describe("versões: validação, imutabilidade e ativação", () => {
  it("chaves desconhecidas e valores inválidos são recusados", async () => {
    await expectPgError(q("insert into public.billing_plan_versions (plan, version, limits) values ('business', 50, '{\"inventado\": 1}')"), ["22023"]);
    await expectPgError(q("insert into public.billing_plan_versions (plan, version, limits) values ('business', 51, '{\"seats\": -1}')"), ["22023"]);
    await expectPgError(q("insert into public.billing_plan_versions (plan, version, limits) values ('business', 52, '{\"seats\": 1.5}')"), ["22023"]);
    await expectPgError(q("insert into public.billing_plan_versions (plan, version, features) values ('business', 53, '{\"ai_clips\": \"sim\"}')"), ["22023"]);
  });

  it("versão ativa não pode ser editada; ativar outra aposenta a anterior; aposentada não volta", async () => {
    const v1 = await activeVersion("premium", { seats: 2 });
    await expectPgError(q("update public.billing_plan_versions set limits = '{\"seats\": 99}' where id = $1", [v1]), ["55000"]);
    const v2 = await activeVersion("premium", { seats: 3 });
    const st = await q<{ id: string; status: string }>("select id, status from public.billing_plan_versions where id in ($1, $2)", [v1, v2]);
    expect(Object.fromEntries(st.map((r) => [r.id, r.status]))).toEqual({ [v1]: "retired", [v2]: "active" });
    await expectPgError(q("select public.billing_activate_plan_version($1)", [v1]), ["55000"]);
  });

  it("assinante preso a uma versão não muda quando o plano ganha versão nova (grandfathering)", async () => {
    const u = await createUser({ email: uniqueEmail("gf") });
    const ws = (await createWorkspaceAs(u, "Grandfather")).id;
    const old = await activeVersion("business", { seats: 3, social_accounts: 4 });
    await q("update public.subscriptions set plan = 'business', plan_version_id = $2 where workspace_id = $1", [ws, old]);
    await activeVersion("business", { seats: 10, social_accounts: 10 });
    expect(await limits(ws)).toEqual({ seats: 3, social_accounts: 4 });
    // versão de outro plano não pode ser presa
    await expectPgError(q("update public.subscriptions set plan_version_id = $2 where workspace_id = $1", [ws, await versionId("starter", 1)]), ["22023"]);
    // sobrescrita manual vence o plano e também é validada
    await q("update public.subscriptions set limits = '{\"seats\": 7}' where workspace_id = $1", [ws]);
    expect((await limits(ws)).seats).toBe(7);
    await expectPgError(q("update public.subscriptions set limits = '{\"xyz\": 7}' where workspace_id = $1", [ws]), ["22023"]);
  });

  it("alterações de catálogo, preço e plano ficam na auditoria", async () => {
    const id = await activeVersion("business", { seats: 4 });
    const draft = await pinnedVersion("business", { seats: 4 });
    await q("insert into public.billing_prices (plan_version_id, billing_interval, unit_amount, stripe_price_id) values ($1, 'month', 1000, 'price_auditoria1')", [draft]);
    await expectPgError(q("update public.billing_prices set unit_amount = 1 where stripe_price_id = 'price_auditoria1'"), ["55000"]);
    const a = await q<{ action: string }>("select action from public.audit_logs where entity_id = $1 or entity in ('billing_price') order by id", [id]);
    expect(a.map((r) => r.action)).toEqual(expect.arrayContaining(["billing.plan_version.insert", "billing.plan_version.update", "billing.price.insert"]));
    const u = await createUser({ email: uniqueEmail("aud") });
    const ws = (await createWorkspaceAs(u, "Auditoria")).id;
    await q("update public.subscriptions set plan = 'pro' where workspace_id = $1", [ws]);
    const s = await q("select diff from public.audit_logs where workspace_id = $1 and action = 'billing.entitlements_changed'", [ws]);
    expect(s[0]!.diff).toMatchObject({ plan: ["starter", "pro"] });
  });
});

describe("permissões", () => {
  let owner: string, viewer: string, outsider: string, ws: string;
  beforeAll(async () => {
    owner = await createUser({ email: uniqueEmail("perm-o") });
    viewer = await createUser({ email: uniqueEmail("perm-v") });
    outsider = await createUser({ email: uniqueEmail("perm-x") });
    ws = (await createWorkspaceAs(owner, "Permissões")).id;
    await q("update public.subscriptions set limits = '{\"seats\": 5}' where workspace_id = $1", [ws]);
    await addMember(ws, viewer, "viewer");
  });

  it("membro (até leitor) lê entitlements; quem é de fora não", async () => {
    for (const u of [owner, viewer]) {
      const e = (await asUser(u, (db) => db.query("select public.workspace_entitlements($1) as e", [ws]))).rows[0].e;
      expect(e).toMatchObject({ plan: "starter", plan_name: "Starter", version: 1, over_limit: [] });
      expect(e.quotas.publications_month).toEqual({ used: 0, limit: null });
    }
    await expectPgError(asUser(outsider, (db) => db.query("select public.workspace_entitlements($1)", [ws])), DENIED);
  });

  it("cliente não escreve catálogo, preços, ledger nem chama as funções de quota", async () => {
    const businessV1 = await versionId("business", 1);
    await expectPgError(asUser(owner, (db) => db.query("insert into public.billing_plan_versions (plan, version) values ('premium', 77)")), DENIED);
    await expectPgError(asUser(owner, (db) => db.query("select * from public.billing_prices")), DENIED);
    await expectPgError(asUser(owner, (db) => db.query("select * from public.usage_ledger")), DENIED);
    await expectPgError(asUser(owner, (db) => db.query("select public.quota_reserve($1, 'publications_month', 1, 'x')", [ws])), DENIED);
    await expectPgError(asUser(owner, (db) => db.query("select public.quota_release($1, 'publications_month', 'x', true)", [ws])), DENIED);
    await expectPgError(asUser(owner, (db) => db.query("select public.billing_activate_plan_version($1)", [businessV1])), DENIED);
    await expectPgError(asUser(owner, (db) => db.query("update public.subscriptions set plan = 'premium' where workspace_id = $1", [ws])), DENIED);
  });
});

describe("quotas: reserva, consumo, estorno", () => {
  let ws: string;
  beforeAll(async () => {
    const u = await createUser({ email: uniqueEmail("quota") });
    ws = (await createWorkspaceAs(u, "Quotas")).id;
    await q("update public.subscriptions set plan = 'business', plan_version_id = $2 where workspace_id = $1",
      [ws, await pinnedVersion("business", { uploads_month: 3, ai_credits_month: 10, reports_exports_month: 2 })]);
  });

  it("dentro do limite, no limite e acima do limite", async () => {
    expect(await reserve(ws, "ai_credits_month", "a1", 4)).toMatchObject({ ok: true, state: "reserved", used: 4, limit: 10 });
    expect(await reserve(ws, "ai_credits_month", "a2", 6)).toMatchObject({ ok: true, used: 10 });
    expect(await reserve(ws, "ai_credits_month", "a3", 1)).toMatchObject({ ok: false, reason: "quota_exceeded", used: 10, limit: 10 });
    await expectPgError(q("select public.quota_reserve($1, 'ai_credits_month', 1, 'a4', interval '1 hour', null, true)", [ws]), ["P0001"]);
  });

  it("retentativa com a mesma chave não conta de novo; commit e release são idempotentes", async () => {
    expect(await reserve(ws, "ai_credits_month", "a1", 4)).toMatchObject({ ok: true, idempotent: true });
    expect((await q("select public.quota_commit($1, 'ai_credits_month', 'a1') as r", [ws]))[0]!.r).toBe("committed");
    expect((await q("select public.quota_commit($1, 'ai_credits_month', 'a1') as r", [ws]))[0]!.r).toBe("already_committed");
    expect((await q("select public.quota_release($1, 'ai_credits_month', 'a2') as r", [ws]))[0]!.r).toBe("released");
    expect((await q("select public.quota_release($1, 'ai_credits_month', 'a2') as r", [ws]))[0]!.r).toBe("already_released");
    expect(await used(ws, "ai_credits_month")).toBe(4);
    // consumo confirmado não é estornado por engano; só com p_refund
    expect((await q("select public.quota_release($1, 'ai_credits_month', 'a1') as r", [ws]))[0]!.r).toBe("kept_committed");
    expect((await q("select public.quota_release($1, 'ai_credits_month', 'a1', true) as r", [ws]))[0]!.r).toBe("refunded");
    expect(await used(ws, "ai_credits_month")).toBe(0);
  });

  it("reserva expirada deixa de ocupar a quota", async () => {
    await q("select public.quota_reserve($1, 'reports_exports_month', 2, 'r1', interval '1 hour')", [ws]);
    expect(await reserve(ws, "reports_exports_month", "r2")).toMatchObject({ ok: false });
    await q("update public.usage_ledger set expires_at = now() - interval '1 second' where workspace_id = $1 and idempotency_key = 'r1'", [ws]);
    expect(await reserve(ws, "reports_exports_month", "r2")).toMatchObject({ ok: true });
  });

  it("isolamento: a mesma chave em outro workspace é outra reserva; consumo de um não afeta o outro", async () => {
    const u = await createUser({ email: uniqueEmail("quota-b") });
    const other = (await createWorkspaceAs(u, "Quotas B")).id;
    await q("update public.subscriptions set limits = '{\"ai_credits_month\": 1}' where workspace_id = $1", [other]);
    expect(await reserve(other, "ai_credits_month", "a1", 1)).toMatchObject({ ok: true, idempotent: false, used: 1 });
    expect(await reserve(other, "ai_credits_month", "zz", 1)).toMatchObject({ ok: false });
    // o workspace original não foi tocado pelas reservas de "other"
    const mine = Number((await q("select count(*) n from public.usage_ledger where workspace_id = $1 and idempotency_key = 'zz'", [ws]))[0]!.n);
    expect(mine).toBe(0);
  });

  it("20 reservas simultâneas não passam do limite (3)", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => reserve(ws, "uploads_month", `c${i}`)));
    expect(results.filter((r) => r.ok).length).toBe(3);
    expect(await used(ws, "uploads_month")).toBe(3);
  });

  it("upgrade libera mais quota na hora; downgrade não apaga consumo, só bloqueia novas", async () => {
    const big = await pinnedVersion("premium", { uploads_month: 10 });
    await q("update public.subscriptions set plan = 'premium', plan_version_id = $2 where workspace_id = $1", [ws, big]);
    expect(await reserve(ws, "uploads_month", "up1")).toMatchObject({ ok: true, used: 4, limit: 10 });
    const small = await pinnedVersion("starter", { seats: 1, uploads_month: 2 });
    await q("update public.subscriptions set plan = 'starter', plan_version_id = $2 where workspace_id = $1", [ws, small]);
    expect(await used(ws, "uploads_month")).toBe(4);
    expect(await reserve(ws, "uploads_month", "up2")).toMatchObject({ ok: false, used: 4, limit: 2 });
  });
});

describe("quotas ligadas a publicações e uploads", () => {
  let owner: string, ws: string;
  const job = async (status: string, date: string) =>
    (await q<{ id: string }>(
      `insert into public.publication_jobs (workspace_id, local_date, local_time, timezone, scheduled_at, status)
       values ($1, $2::date, '10:00', 'America/Sao_Paulo', ($2::date + time '13:00') at time zone 'UTC', $3::public.job_status) returning id`,
      [ws, date, status],
    ))[0]!.id;
  const ledger = async (key: string) => (await q("select state, period_start::text p from public.usage_ledger where idempotency_key = $1", [key]))[0];

  beforeAll(async () => {
    owner = await createUser({ email: uniqueEmail("pubq") });
    ws = (await createWorkspaceAs(owner, "Publicações")).id;
    await q("update public.subscriptions set plan = 'business', plan_version_id = $2 where workspace_id = $1",
      [ws, await pinnedVersion("business", { publications_month: 2, uploads_month: 1, videos: 100, storage_bytes: 10 ** 12 })]);
  });

  it("agendar reserva no mês da publicação; publicar consome; cancelar libera; o limite bloqueia o 3º agendamento", async () => {
    const a = await job("scheduled", "2031-05-10");
    const b = await job("scheduled", "2031-05-20");
    expect(await ledger(`job:${a}`)).toEqual({ state: "reserved", p: "2031-05-01" });
    await expectPgError(job("scheduled", "2031-05-25"), ["P0001"]);
    // outro mês tem quota própria
    const c = await job("scheduled", "2031-06-02");
    // rascunho não reserva
    const d = await job("draft", "2031-05-26");
    expect(await ledger(`job:${d}`)).toBeUndefined();
    // cancelar b libera; d pode ser agendado
    await q("update public.publication_jobs set status = 'cancelled' where id = $1", [b]);
    expect((await ledger(`job:${b}`))!.state).toBe("released");
    await q("update public.publication_jobs set status = 'scheduled' where id = $1", [d]);
    expect((await ledger(`job:${d}`))!.state).toBe("reserved");
    // caminho do worker: scheduled → queued → preparing → uploading → publishing → published
    for (const s of ["queued", "preparing", "uploading", "publishing", "published"]) {
      await q("update public.publication_jobs set status = $2::public.job_status where id = $1", [a, s]);
    }
    expect(await ledger(`job:${a}`)).toEqual({ state: "committed", p: "2031-05-01" });
    expect(await used(ws, "publications_month", "2031-05-01")).toBe(2);
    expect(await used(ws, "publications_month", "2031-06-01")).toBe(1);
    // apagar job agendado não deixa reserva presa
    await q("delete from public.publication_jobs where id = $1", [c]);
    expect((await ledger(`job:${c}`))!.state).toBe("released");
  });

  it("falha temporária e nova tentativa não consomem duas vezes", async () => {
    await q("update public.subscriptions set limits = '{\"publications_month\": 50}' where workspace_id = $1", [ws]);
    const j = await job("scheduled", "2031-07-01");
    for (const s of ["queued", "preparing", "failed_retryable", "preparing", "uploading", "publishing", "published"]) {
      await q("update public.publication_jobs set status = $2::public.job_status where id = $1", [j, s]);
    }
    expect(await used(ws, "publications_month", "2031-07-01")).toBe(1);
    expect(Number((await q("select count(*) n from public.usage_ledger where idempotency_key = $1", [`job:${j}`]))[0]!.n)).toBe(1);
  });

  it("upload: reserva ao iniciar, consome ao concluir, libera se falhar; o 2º upload do mês é bloqueado", async () => {
    const media = async (name: string) =>
      (await q<{ id: string }>(
        `insert into public.media_assets (workspace_id, uploaded_by, name, original_filename, storage_path, mime_type, size_bytes, sha256)
         values ($1, $2, $3, $3, $4, 'video/mp4', 10, repeat('a', 64)) returning id`,
        [ws, owner, name, `${ws}/${name}`],
      ))[0]!.id;
    const m1 = await media("um.mp4");
    expect((await ledger(`media:${m1}`))!.state).toBe("reserved");
    await expectPgError(media("dois.mp4"), ["P0001"]);
    await q("update public.media_assets set status = 'failed' where id = $1", [m1]);
    expect((await ledger(`media:${m1}`))!.state).toBe("released");
    const m3 = await media("tres.mp4");
    await q("update public.media_assets set status = 'uploaded' where id = $1", [m3]);
    expect((await ledger(`media:${m3}`))!.state).toBe("committed");
  });

  it("depois de um downgrade a tela recebe o que está acima do limite (nada é apagado)", async () => {
    await q("update public.subscriptions set limits = '{\"videos\": 0}' where workspace_id = $1", [ws]);
    const e = (await asUser(owner, (db) => db.query("select public.workspace_entitlements($1) as e", [ws]))).rows[0].e;
    expect(e.over_limit).toEqual([{ key: "videos", used: 2, limit: 0 }]);
    expect(Number((await q("select count(*) n from public.media_assets where workspace_id = $1", [ws]))[0]!.n)).toBe(2);
  });
});

describe("backfill da migration 21", () => {
  it("reserva criada pela migration para jobs que já estavam agendados é a mesma chave do gatilho (não duplica ao publicar)", async () => {
    const u = await createUser({ email: uniqueEmail("bf") });
    const ws = (await createWorkspaceAs(u, "Backfill")).id;
    const id = (await q<{ id: string }>(
      `insert into public.publication_jobs (workspace_id, local_date, local_time, timezone, scheduled_at, status)
       values ($1, '2031-09-10', '10:00', 'America/Sao_Paulo', '2031-09-10 13:00Z', 'draft') returning id`, [ws]))[0]!.id;
    // simula o estado anterior à migration: job agendado sem linha no ledger, e reaplica o backfill
    await q("update public.publication_jobs set status = 'scheduled' where id = $1", [id]);
    await q("delete from public.usage_ledger where idempotency_key = $1", [`job:${id}`]);
    await q(`insert into public.usage_ledger (workspace_id, metric, period_start, quantity, state, idempotency_key, expires_at)
             select j.workspace_id, 'publications_month', date_trunc('month', j.local_date)::date, 1, 'reserved', 'job:' || j.id::text, greatest(j.scheduled_at, now()) + interval '3 days'
               from public.publication_jobs j where j.id = $1 on conflict (workspace_id, metric, idempotency_key) do nothing`, [id]);
    for (const s of ["queued", "preparing", "uploading", "publishing", "published"]) {
      await q("update public.publication_jobs set status = $2::public.job_status where id = $1", [id, s]);
    }
    const rows = await q("select state from public.usage_ledger where idempotency_key = $1", [`job:${id}`]);
    expect(rows).toEqual([{ state: "committed" }]);
  });
});

describe("contas sociais e assentos: limite total à prova de concorrência", () => {
  it("com social_accounts = 2, 6 conexões simultâneas em redes diferentes: só 2 passam", async () => {
    const u = await createUser({ email: uniqueEmail("acc") });
    const ws = (await createWorkspaceAs(u, "Contas")).id;
    await q("update public.subscriptions set limits = '{\"social_accounts\": 2, \"accounts_per_platform\": 5}' where workspace_id = $1", [ws]);
    const platforms = ["instagram", "facebook", "tiktok", "youtube", "instagram", "facebook"];
    const res = await Promise.allSettled(platforms.map((p, i) =>
      pool.query(`insert into public.social_accounts (workspace_id, platform, external_account_id, display_name, status)
                  values ($1, $2::public.social_platform, $3, 'c', 'active')`, [ws, p, `ext-${i}`])));
    expect(res.filter((r) => r.status === "fulfilled").length).toBe(2);
    expect(res.filter((r) => r.status === "rejected").every((r) => String((r as PromiseRejectedResult).reason.message).includes("plan limit: social_accounts"))).toBe(true);
  });
});
