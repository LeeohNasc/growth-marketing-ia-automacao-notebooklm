// Mig 61 — verificações automáticas da operação: abrem, deduplicam e resolvem alertas sozinhas.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { KEY, asUser, createUser, createWorkspaceAs, expectPgError, DENIED, pool, seedServerKey, uniqueEmail } from "./helpers";

const check = async () => (await pool.query("select app.ops_health_check() as r")).rows[0].r as { ok: boolean; open_alerts: number };
const alert = async (kind: string) =>
  (await pool.query("select severity, message, occurrences, resolved_at from public.ops_alerts where dedupe_key = $1", [kind])).rows[0] as
    | { severity: string; message: string; occurrences: number; resolved_at: Date | null }
    | undefined;

afterAll(async () => {
  await pool.query("update public.ai_settings set global_monthly_budget_micros = null where id = 1");
  await pool.query("update public.transcribe_settings set global_monthly_seconds = null where id = 1");
  await pool.end();
});
beforeEach(async () => {
  await pool.query("delete from public.ops_alerts");
  await pool.query("delete from public.ai_requests");
  await pool.query(`update public.ai_settings set enabled = true, user_per_minute = 120, user_concurrent = 20, user_daily_requests = 10000,
    workspace_daily_requests = 10000, workspace_monthly_requests = 100000, global_daily_requests = 100000,
    global_daily_budget_micros = 100000000, global_tokens_per_minute = 0, global_tokens_per_day = 100000000, global_requests_per_minute = 1000,
    global_monthly_budget_micros = null where id = 1`);
  await pool.query("update public.transcribe_settings set global_monthly_seconds = null where id = 1");
  await seedServerKey();
});

describe("monitoramento automático (mig 61)", () => {
  it("só o servidor executa a verificação (navegador não)", async () => {
    const u = await createUser({ email: uniqueEmail("ops-u") });
    await expectPgError(asUser(u, (db) => db.query("select app.ops_health_check()")), DENIED);
    await expectPgError(asUser(null, (db) => db.query("select app.ops_health_check()")), DENIED);
  });

  it("custo de IA: 80% do teto abre aviso, 100% vira crítico, repetir não duplica, abaixo resolve", async () => {
    const u = await createUser({ email: uniqueEmail("ops-ai") });
    const ws = (await createWorkspaceAs(u, "Ops IA")).id;
    for (let i = 0; i < 9; i++) await asUser(u, (db) => db.query(`select public.ai_begin($1, 'caption', 'fast', 100, 100, 1, ${KEY})`, [ws]), { commit: true });
    await pool.query("update public.ai_settings set global_monthly_budget_micros = 1000 where id = 1"); // 900 de 1000
    await check();
    expect(await alert("ai_monthly_budget")).toMatchObject({ severity: "warning", resolved_at: null });
    await check();
    expect((await alert("ai_monthly_budget"))!.occurrences).toBe(2);
    await pool.query("update public.ai_settings set global_monthly_budget_micros = 900 where id = 1");
    await check();
    expect((await alert("ai_monthly_budget"))!.severity).toBe("critical");
    await pool.query("update public.ai_settings set global_monthly_budget_micros = 100000 where id = 1");
    await check();
    expect((await alert("ai_monthly_budget"))!.resolved_at).not.toBeNull();
  });

  it("cobrança: evento com falha, evento preso, assinatura em atraso → alertas; corrigido → resolvidos", async () => {
    const u = await createUser({ email: uniqueEmail("ops-b") });
    const ws = (await createWorkspaceAs(u, "Ops cobrança")).id;
    await pool.query("insert into public.billing_events (event_id, type, stripe_created, livemode, status, received_at) values ('ops-f1', 'x', now(), false, 'failed', now()), ('ops-p1', 'x', now(), false, 'processing', now() - interval '1 hour')");
    await pool.query("update public.subscriptions set status = 'past_due' where workspace_id = $1", [ws]);
    await check();
    expect((await alert("billing_events_failed"))!.message).toContain("1 evento");
    expect(await alert("billing_events_stuck")).toMatchObject({ severity: "error", resolved_at: null });
    expect(await alert("subscriptions_past_due")).toMatchObject({ severity: "warning", resolved_at: null });
    await pool.query("delete from public.billing_events where event_id in ('ops-f1', 'ops-p1')");
    await pool.query("update public.subscriptions set status = 'active' where workspace_id = $1", [ws]);
    await check();
    for (const k of ["billing_events_failed", "billing_events_stuck", "subscriptions_past_due"]) expect((await alert(k))!.resolved_at).not.toBeNull();
  });

  it("vídeo: job preso com lease vencido abre alerta; ao concluir, resolve", async () => {
    const u = await createUser({ email: uniqueEmail("ops-m") });
    const ws = (await createWorkspaceAs(u, "Ops mídia")).id;
    const { rows } = await pool.query(
      `insert into public.media_jobs (workspace_id, kind, status, lease_owner, lease_expires_at) values ($1, 'probe', 'running', 'w1', now() - interval '20 minutes') returning id`,
      [ws],
    );
    await check();
    expect(await alert("media_jobs_stuck")).toMatchObject({ severity: "error", resolved_at: null });
    await pool.query("update public.media_jobs set status = 'succeeded' where id = $1", [rows[0].id]);
    await check();
    expect((await alert("media_jobs_stuck"))!.resolved_at).not.toBeNull();
  });
});
