import { afterAll, describe, expect, it } from "vitest";
import { DENIED, KEY, createUser, createWorkspaceAs, expectPgError, pool, seedServerKey, uniqueEmail, type Db } from "./helpers";

// Migration 54: leitura de vídeo no Storage só com concessão de egress; estimado × medido; plano provisório.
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
  await db.query("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [uid]);
  await db.query("set local role authenticated");
};
async function media(db: Db, ws: string, uid: string, bytes = 5_000_000) {
  const id = (await db.query("select gen_random_uuid() id")).rows[0].id as string;
  const path = `${ws}/${id}/original.mp4`;
  await db.query(
    `insert into public.media_assets (id, workspace_id, uploaded_by, name, status, original_filename, mime_type, size_bytes, sha256, storage_path)
     values ($1, $2, $3, 'v', 'ready', 'v.mp4', 'video/mp4', $4, encode(sha256(convert_to($5, 'UTF8')), 'hex'), $5)`,
    [id, ws, uid, bytes, path],
  );
  await db.query("insert into storage.objects (bucket_id, name) values ('media', $1), ('media', $2)", [path, `${ws}/${id}/thumb.jpg`]);
  return { id, path, thumb: `${ws}/${id}/thumb.jpg` };
}
const visible = async (db: Db, name: string) =>
  (await db.query("select count(*)::int n from storage.objects where bucket_id = 'media' and name = $1", [name])).rows[0].n === 1;

describe("concessão de leitura de vídeo (mig 54)", () => {
  it("membro vê miniatura; vídeo só depois de egress_reserve; concessão expira", async () => {
    const o = await createUser({ email: uniqueEmail("gr1") });
    const ws = (await createWorkspaceAs(o, "Grant 1")).id;
    await tx(async (db) => {
      await db.query("insert into storage.buckets (id, name) values ('media', 'media') on conflict do nothing");
      const m = await media(db, ws, o);
      await as(db, o);
      expect(await visible(db, m.thumb)).toBe(true);
      expect(await visible(db, m.path)).toBe(false); // assinar direto pelo navegador: recusado
      expect(await db.query("select public.egress_reserve($1, $2::uuid[], 'preview') r", [ws, [m.id]]).then((r) => r.rows[0].r.ok)).toBe(true);
      expect(await visible(db, m.path)).toBe(true);
      await db.query("reset role");
      await db.query("update app.egress_grants set expires_at = now() - interval '1 second'");
      await as(db, o);
      expect(await visible(db, m.path)).toBe(false);
    });
  });

  it("concessão é por usuário e por workspace; não-membro nunca vê", async () => {
    const o = await createUser({ email: uniqueEmail("gr2") });
    const x = await createUser({ email: uniqueEmail("gr2x") });
    const ws = (await createWorkspaceAs(o, "Grant 2")).id;
    const wsX = (await createWorkspaceAs(x, "Grant 2X")).id;
    await tx(async (db) => {
      await db.query("insert into storage.buckets (id, name) values ('media', 'media') on conflict do nothing");
      const m = await media(db, ws, o);
      await as(db, o);
      await db.query("select public.egress_reserve($1, $2::uuid[], 'preview')", [ws, [m.id]]);
      await as(db, x);
      expect(await visible(db, m.path)).toBe(false);
      expect(await visible(db, m.thumb)).toBe(false);
      await db.query("savepoint s");
      await expectPgError(db.query("select public.egress_reserve($1, $2::uuid[], 'preview')", [ws, [m.id]]), DENIED);
      await db.query("rollback to savepoint s");
      // mídia alheia no próprio workspace: 0 bytes e nenhuma concessão
      await db.query("select public.egress_reserve($1, $2::uuid[], 'preview')", [wsX, [m.id]]);
      expect(await visible(db, m.path)).toBe(false);
    });
  });

  it("limite atingido (cotas ligadas): recusa e não concede leitura", async () => {
    const o = await createUser({ email: uniqueEmail("gr3") });
    const ws = (await createWorkspaceAs(o, "Grant 3")).id;
    await tx(async (db) => {
      await db.query("insert into storage.buckets (id, name) values ('media', 'media') on conflict do nothing");
      await db.query("update public.ai_settings set enforce_plan_quotas = true");
      await db.query("update public.subscriptions set limits = '{\"egress_bytes_month\": 1000}' where workspace_id = $1", [ws]);
      const m = await media(db, ws, o);
      await as(db, o);
      const r = (await db.query("select public.egress_reserve($1, $2::uuid[], 'preview') r", [ws, [m.id]])).rows[0].r;
      expect(r).toMatchObject({ ok: false, reason: "quota_exceeded" });
      expect(await visible(db, m.path)).toBe(false);
    });
  });

  it("estimado × medido separados; só o servidor grava medição; plano provisório com 150 GiB", async () => {
    await seedServerKey();
    const o = await createUser({ email: uniqueEmail("gr4") });
    const ws = (await createWorkspaceAs(o, "Grant 4")).id;
    await tx(async (db) => {
      await db.query("insert into storage.buckets (id, name) values ('media', 'media') on conflict do nothing");
      const m = await media(db, ws, o, 7_000_000);
      await db.query(
        `select public.egress_measured_record($1, 3500000, 'provider_logs', date_trunc('day', now()), date_trunc('day', now()) + interval '1 day', ${KEY})`,
        [ws],
      );
      await as(db, o);
      await db.query("select public.egress_reserve($1, $2::uuid[], 'download')", [ws, [m.id]]);
      const e = (await db.query("select public.workspace_egress($1) e", [ws])).rows[0].e;
      expect(e).toMatchObject({ estimated_bytes: 7_000_000, measured_bytes: 3_500_000, estimated_method: "url_issuance_full_file", measured_sources: ["provider_logs"] });
      await db.query("savepoint s");
      await expectPgError(db.query("insert into public.egress_measurements (workspace_id, period_start, bytes, source, window_start, window_end) values ($1, current_date, 1, 'manual_audit', now(), now() + interval '1 hour')", [ws]), DENIED);
      await db.query("rollback to savepoint s");
      await expectPgError(db.query("select public.egress_measured_record($1, 1, 'manual_audit', now(), now() + interval '1 hour', 'errada')", [ws]), DENIED);
    });
    const v = (await pool.query("select limits from public.billing_plan_versions where plan = 'pro' and version = 3")).rows[0].limits;
    expect(v).toMatchObject({ egress_bytes_month: 161061273600, storage_bytes: 53687091200, video_processing_minutes_month: 300, ai_credits_month: 300, accounts_per_platform: 1 });
  });
});
