// Cotas comerciais por plano (migration 46): desligadas por padrão, reserva atômica, idempotência, liberação em erro.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { KEY, asUser, createUser, createWorkspaceAs, expectPgError, pool, seedServerKey, uniqueEmail } from "./helpers";

beforeAll(seedServerKey);
afterAll(async () => {
  await pool.query("update public.ai_settings set enforce_plan_quotas = false where id = 1");
  await pool.end();
});

type Begin = { ok: boolean; id?: string; token?: string; reason?: string };
const begin = (uid: string, ws: string): Promise<Begin> =>
  asUser(uid, async (db) => (await db.query(`select public.ai_begin($1, 'caption', 'fast', 100, ${KEY}) as r`, [ws])).rows[0].r, { commit: true });
const finish = (uid: string, id: string, token: string, status: string) =>
  asUser(uid, async (db) => (await db.query(`select public.ai_finish($1, $2, $3, 'openai/gpt-oss-20b', 120, 80, 50, 900, null, ${KEY}) as r`, [id, token, status])).rows[0].r, { commit: true });
const ledger = async (ws: string, metric = "ai_credits_month") =>
  (await pool.query("select state, quantity::int q from public.usage_ledger where workspace_id = $1 and metric = $2 order by created_at", [ws, metric])).rows as { state: string; q: number }[];

async function setup(limits: Record<string, number> | null) {
  const owner = await createUser({ email: uniqueEmail("pq") });
  const ws = (await createWorkspaceAs(owner, "PQ")).id;
  await pool.query("insert into public.subscriptions (workspace_id, plan, limits) values ($1, 'agency', $2) on conflict (workspace_id) do update set plan = 'agency', limits = $2",
    [ws, limits ? JSON.stringify(limits) : "{}"]);
  return { owner, ws };
}

beforeEach(async () => {
  await pool.query("delete from public.ai_requests");
  await pool.query(`update public.ai_settings set enabled = true, enforce_plan_quotas = true, user_per_minute = 60, user_concurrent = 5, user_daily_requests = 100,
    workspace_daily_requests = 100, workspace_monthly_requests = 1000, global_daily_requests = 1000, global_daily_budget_micros = 2000000,
    global_tokens_per_minute = 100000, global_tokens_per_day = 1000000, global_requests_per_minute = 1000 where id = 1`);
});

describe("Cotas por plano — IA", () => {
  it("chave desligada por padrão na migration", async () => {
    const { rows } = await pool.query("select column_default from information_schema.columns where table_name = 'ai_settings' and column_name = 'enforce_plan_quotas'");
    expect(rows[0].column_default).toBe("false");
  });

  it("bloqueia ao passar do limite do plano e desfaz o pedido inteiro", async () => {
    const { owner, ws } = await setup({ ai_credits_month: 2 });
    for (let i = 0; i < 2; i++) {
      const b = await begin(owner, ws);
      expect(b.ok).toBe(true);
      await finish(owner, b.id!, b.token!, "ok");
    }
    await expectPgError(begin(owner, ws), "P0001");
    expect((await pool.query("select count(*)::int n from public.ai_requests where workspace_id = $1", [ws])).rows[0].n).toBe(2);
    expect(await ledger(ws)).toEqual([{ state: "committed", q: 1 }, { state: "committed", q: 1 }]);
  });

  it("erro libera a reserva; timeout confirma; reserva em andamento conta", async () => {
    const { owner, ws } = await setup({ ai_credits_month: 2 });
    const a = await begin(owner, ws);
    await finish(owner, a.id!, a.token!, "error");
    const b = await begin(owner, ws);
    const c = await begin(owner, ws); // b ainda em andamento: reservado
    await expectPgError(begin(owner, ws), "P0001");
    await finish(owner, b.id!, b.token!, "timeout");
    await finish(owner, c.id!, c.token!, "ok");
    expect((await ledger(ws)).map((r) => r.state)).toEqual(["released", "committed", "committed"]);
  });

  it("fechamento repetido não cobra em dobro", async () => {
    const { owner, ws } = await setup({ ai_credits_month: 5 });
    const a = await begin(owner, ws);
    await finish(owner, a.id!, a.token!, "ok");
    await finish(owner, a.id!, a.token!, "ok").catch(() => null);
    const l = await ledger(ws);
    expect(l).toEqual([{ state: "committed", q: 1 }]);
  });

  it("sem limite no plano/assinatura = sem bloqueio comercial (vale só o teto de homologação)", async () => {
    const { owner, ws } = await setup(null);
    const lim = (await pool.query("select app.workspace_limits($1) ->> 'ai_credits_month' as l", [ws])).rows[0].l;
    if (lim === null) {
      for (let i = 0; i < 3; i++) expect((await begin(owner, ws)).ok).toBe(true);
    } else expect(Number(lim)).toBeGreaterThan(0);
  });

  it("chave desligada: nenhum efeito no razão nem bloqueio", async () => {
    await pool.query("update public.ai_settings set enforce_plan_quotas = false where id = 1");
    const { owner, ws } = await setup({ ai_credits_month: 1 });
    for (let i = 0; i < 3; i++) expect((await begin(owner, ws)).ok).toBe(true);
    expect(await ledger(ws)).toEqual([]);
  });

  it("funções do gatilho não são executáveis por clientes", async () => {
    const { rows } = await pool.query(`select has_function_privilege('authenticated', 'app.ai_request_plan_quota()', 'execute') a,
      has_function_privilege('anon', 'app.transcribe_job_plan_quota()', 'execute') b`);
    expect(rows[0]).toEqual({ a: false, b: false });
  });
});

describe("Cotas por plano — transcrição", () => {
  it("reserva minutos arredondados e bloqueia acima do limite", async () => {
    const { owner, ws } = await setup({ video_processing_minutes_month: 1 });
    await pool.query("delete from public.transcribe_jobs");
    await pool.query(`update public.transcribe_settings set enabled = true, max_request_seconds = 300, user_per_minute = 50, user_concurrent = 3,
      user_daily_seconds = 6000, workspace_daily_seconds = 6000, workspace_monthly_seconds = 60000, global_requests_per_minute = 1000,
      global_daily_requests = 80, global_daily_seconds = 36000, total_seconds_cap = 6000, total_seconds_used = 0 where id = 1`);
    const mk = async (n: number) => (await pool.query(
      `insert into public.media_assets (workspace_id, uploaded_by, name, original_filename, storage_path, mime_type, size_bytes, sha256, status, duration_ms, has_audio)
       values ($1, $2, 'v', 'v.mp4', $3, 'video/mp4', 1000, encode(sha256(random()::text::bytea),'hex'), 'uploaded', 50000, true) returning id`,
      [ws, owner, `${ws}/pq${n}-${Date.now()}.mp4`])).rows[0].id as string;
    const m1 = await mk(1), m2 = await mk(2);
    for (const m of [m1, m2]) for (const st of ["processing", "ready"]) await pool.query("update public.media_assets set status = $2 where id = $1", [m, st]);
    const tb = (m: string) => asUser(owner, async (db) => (await db.query(`select public.transcribe_begin($1, $2, 'pt', 50, ${KEY}) as r`, [ws, m])).rows[0].r, { commit: true });
    expect((await tb(m1)).ok).toBe(true);
    await expectPgError(tb(m2), "P0001");
    expect(await ledger(ws, "video_processing_minutes_month")).toEqual([{ state: "reserved", q: 1 }]);
  });
});
