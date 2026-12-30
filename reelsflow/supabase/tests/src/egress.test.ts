import { afterAll, describe, expect, it } from "vitest";
import { DENIED, KEY, TEST_SERVER_KEY, asUser, createUser, createWorkspaceAs, expectPgError, pool, seedServerKey, uniqueEmail, type Db } from "./helpers";

// Migration 53: egress (tráfego de saída) com reserva atômica, limite por assinatura, teto da infra e anti-abuso.
afterAll(async () => {
  await pool.end();
});

async function tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    return await fn(c);
  } finally {
    await c.query("rollback").catch(() => undefined);
    c.release();
  }
}
const as = async (db: Db, uid: string) => {
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [uid]);
  await db.query("set local role authenticated");
};
/** Mídia pronta de `bytes` no workspace (inserida como superusuário dentro da transação). */
async function media(db: Db, ws: string, uid: string, bytes: number): Promise<string> {
  const id = (await db.query("select gen_random_uuid() id")).rows[0].id as string;
  await db.query(
    `insert into public.media_assets (id, workspace_id, uploaded_by, name, status, original_filename, mime_type, size_bytes, sha256, storage_path)
     values ($1, $2, $3, 'v', 'ready', 'v.mp4', 'video/mp4', $4, encode(sha256(convert_to($5, 'UTF8')), 'hex'), $5)`,
    [id, ws, uid, bytes, `${ws}/${id}/original.mp4`],
  );
  return id;
}
const reserve = (db: Db, ws: string, ids: string[], purpose = "download") =>
  db.query("select public.egress_reserve($1, $2::uuid[], $3) r", [ws, ids, purpose]).then((r) => r.rows[0].r);

describe("egress", () => {
  it("cotas desligadas: registra o tamanho real (do banco) uma vez por hora, sem bloquear", async () => {
    const o = await createUser({ email: uniqueEmail("eg1") });
    const ws = (await createWorkspaceAs(o, "Egress 1")).id;
    await tx(async (db) => {
      const a = await media(db, ws, o, 5_000_000);
      await as(db, o);
      expect(await reserve(db, ws, [a])).toMatchObject({ ok: true, bytes: 5_000_000, enforced: false });
      await reserve(db, ws, [a]); // mesma hora/usuário/finalidade: idempotente
      await db.query("reset role");
      const used = (await db.query("select app.quota_used($1, 'egress_bytes_month', app.quota_period($1)) u", [ws])).rows[0].u;
      expect(Number(used)).toBe(5_000_000);
    });
  });

  it("limite por assinatura com cotas ligadas: bloqueia sem cobrar excedente; outra assinatura não é afetada", async () => {
    const o = await createUser({ email: uniqueEmail("eg2") });
    const b = await createUser({ email: uniqueEmail("eg2b") });
    const ws = (await createWorkspaceAs(o, "Egress 2")).id;
    const wsB = (await createWorkspaceAs(b, "Egress 2B")).id;
    await tx(async (db) => {
      await db.query("update public.ai_settings set enforce_plan_quotas = true");
      await db.query("update public.subscriptions set limits = '{\"egress_bytes_month\": 8000000}' where workspace_id = $1", [ws]);
      const a = await media(db, ws, o, 5_000_000);
      const c = await media(db, ws, o, 5_000_000);
      const x = await media(db, wsB, b, 5_000_000);
      await as(db, o);
      expect(await reserve(db, ws, [a])).toMatchObject({ ok: true });
      expect(await reserve(db, ws, [c])).toMatchObject({ ok: false, reason: "quota_exceeded", limit: 8_000_000 });
      await db.query("reset role");
      await as(db, b);
      expect(await reserve(db, wsB, [x])).toMatchObject({ ok: true }); // isolamento entre clientes
    });
  });

  it("isolamento: não conta nem assina mídia de outro workspace; não-membro é recusado", async () => {
    const o = await createUser({ email: uniqueEmail("eg3") });
    const intruso = await createUser({ email: uniqueEmail("eg3i") });
    const ws = (await createWorkspaceAs(o, "Egress 3")).id;
    const wsI = (await createWorkspaceAs(intruso, "Egress 3I")).id;
    await tx(async (db) => {
      const a = await media(db, ws, o, 5_000_000);
      await as(db, intruso);
      await db.query("savepoint s");
      await expectPgError(reserve(db, ws, [a]), DENIED);
      await db.query("rollback to savepoint s");
      // mídia alheia passada para o próprio workspace: ignorada (0 bytes)
      expect(await reserve(db, wsI, [a])).toMatchObject({ ok: true, bytes: 0 });
    });
  });

  it("anti-abuso: limite de URLs por minuto por usuário", async () => {
    const o = await createUser({ email: uniqueEmail("eg4") });
    const ws = (await createWorkspaceAs(o, "Egress 4")).id;
    await tx(async (db) => {
      await db.query("update app.infra_settings set egress_urls_per_minute = 3");
      const a = await media(db, ws, o, 1000);
      await as(db, o);
      for (let i = 0; i < 3; i++) await reserve(db, ws, [a], "preview");
      expect(await expectPgError(reserve(db, ws, [a], "preview"), "54000")).toBeTruthy();
    });
  });

  it("teto global da infraestrutura (quando configurado) e finalidade inválida", async () => {
    const o = await createUser({ email: uniqueEmail("eg5") });
    const ws = (await createWorkspaceAs(o, "Egress 5")).id;
    await tx(async (db) => {
      const used = Number((await db.query("select coalesce(sum(quantity),0) s from public.usage_ledger where metric='egress_bytes_month' and created_at >= date_trunc('month', now())")).rows[0].s);
      await db.query("update app.infra_settings set egress_month_bytes_global = $1", [used + 1_000_000]);
      const a = await media(db, ws, o, 5_000_000);
      await as(db, o);
      expect(await reserve(db, ws, [a])).toMatchObject({ ok: false, reason: "infra_egress_cap" });
      expect(await expectPgError(reserve(db, ws, [a], "qualquer"), "22023")).toBeTruthy();
    });
  });

  it("worker registra publicação com a chave do servidor; sem chave, recusado", async () => {
    await seedServerKey();
    const o = await createUser({ email: uniqueEmail("eg6") });
    const ws = (await createWorkspaceAs(o, "Egress 6")).id;
    await tx(async (db) => {
      const a = await media(db, ws, o, 2_000_000);
      const r = (await db.query(`select public.egress_record($1, $2::uuid[], 'publish', ${KEY}) r`, [ws, [a]])).rows[0].r;
      expect(r).toMatchObject({ ok: true, bytes: 2_000_000 });
      await as(db, o);
      await expectPgError(db.query("select public.egress_record($1, $2::uuid[], 'publish', 'errada')", [ws, [a]]), DENIED);
    });
    expect(TEST_SERVER_KEY.length).toBeGreaterThan(10);
  });

  it("consumo mostra egress e mercado; catálogo não mistura moedas; plano único com 1 conta por rede", async () => {
    const o = await createUser({ email: uniqueEmail("eg7") });
    const ws = (await createWorkspaceAs(o, "Egress 7")).id;
    const e = await asUser(o, async (db) => (await db.query("select public.workspace_entitlements($1) e", [ws])).rows[0].e);
    expect(e.market).toBe("br");
    expect(e.quotas).toHaveProperty("egress_bytes_month");
    await tx(async (db) => {
      // Mig 55: o Brasil contrata pelo Asaas. Aqui se testa a lógica multimercado da Stripe (expansão futura): só nesta transação.
      await db.query("update public.billing_markets set payment_provider = 'stripe' where code = 'br'");
      const v = (await db.query("select id, limits from public.billing_plan_versions where plan='pro' and version=3")).rows[0];
      expect(v.limits).toMatchObject({ accounts_per_platform: 1, storage_bytes: 53687091200, video_processing_minutes_month: 300, ai_credits_month: 300 });
      expect(v.limits).not.toHaveProperty("social_accounts");
      await db.query("update public.billing_plan_versions set status='retired', retired_at=now() where plan='pro' and status='active'");
      await db.query("update public.billing_plan_versions set status='active', activated_at=now() where id=$1", [v.id]);
      await db.query("insert into public.billing_prices (plan_version_id,billing_interval,currency,unit_amount,stripe_price_id,market) values ($1,'month','brl',9990,'price_c53b','br'),($1,'month','usd',2000,'price_c53u','intl')", [v.id]);
      const br = (await db.query("select public.billing_catalog(false, 'br') c")).rows[0].c.find((p: { plan: string }) => p.plan === "pro");
      const us = (await db.query("select public.billing_catalog(false, 'intl') c")).rows[0].c.find((p: { plan: string }) => p.plan === "pro");
      expect(br.prices.month).toEqual({ amount: 9990, currency: "brl" });
      expect(us.prices.month).toEqual({ amount: 2000, currency: "usd" });
      // chamada antiga (só p_livemode) continua funcionando = Brasil
      const old = (await db.query("select public.billing_catalog(false) c")).rows[0].c.find((p: { plan: string }) => p.plan === "pro");
      expect(old.prices.month.currency).toBe("brl");
    });
  });
});
