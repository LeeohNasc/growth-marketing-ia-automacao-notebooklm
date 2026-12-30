import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DENIED, addMember, asUser, createUser, createWorkspaceAs, expectPgError, pool, uniqueEmail } from "./helpers";

/** Mig 56: armazenamento S3/R2 por workspace (preparado). Isolamento, transições, recibos e compatibilidade. */
afterAll(async () => {
  await pool.end();
});

const MB = 1024 * 1024;
const SHA = (c: string) => c.repeat(64).slice(0, 64);
let n = 0;
const file = (size = 2 * MB) => ({ name: `v${++n}.mp4`, size, mime: "video/mp4", sha256: SHA(String(n % 10)) + "" });

async function svc<T = unknown>(sql: string, args: unknown[] = []): Promise<T[]> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local role service_role");
    const { rows } = await c.query(sql, args);
    await c.query("commit");
    return rows as T[];
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}
const begin = (u: string, ws: string, size = 2 * MB) =>
  asUser(u, async (db) => (await db.query<{ media_id: string; storage_path: string }>("select * from public.begin_media_upload($1, $2::jsonb)", [ws, JSON.stringify([file(size)])])).rows[0]!, { commit: true });
const target = (u: string, path: string) => asUser(u, async (db) => (await db.query<{ t: Record<string, unknown> | null }>("select public.storage_put_target($1) t", [path])).rows[0]!.t);

describe("armazenamento S3 por workspace (mig 56)", () => {
  let owner: string, editor: string, viewer: string, outsider: string;
  let ws: string, other: string;
  beforeAll(async () => {
    owner = await createUser({ email: uniqueEmail("r2o") });
    editor = await createUser({ email: uniqueEmail("r2e") });
    viewer = await createUser({ email: uniqueEmail("r2v") });
    outsider = await createUser({ email: uniqueEmail("r2x") });
    ws = (await createWorkspaceAs(owner, "R2 A")).id;
    other = (await createWorkspaceAs(outsider, "R2 B")).id;
    await addMember(ws, editor, "editor");
    await addMember(ws, viewer, "viewer");
  });

  it("padrão: workspaces novos em 'supabase'; o cliente lê o estado mas não o altera", async () => {
    const r = await asUser(owner, async (db) => (await db.query("select storage_backend from public.workspaces where id = $1", [ws])).rows[0]);
    expect(r.storage_backend).toBe("supabase");
    await expectPgError(asUser(owner, (db) => db.query("update public.workspaces set storage_backend = 's3' where id = $1", [ws])), DENIED);
    await expectPgError(asUser(owner, (db) => db.query("select public.storage_set_backend($1, 'migrating')", [ws])), DENIED);
    await expectPgError(asUser(owner, (db) => db.query("select public.storage_record_object($1, 1)", [`${ws}/x/y.mp4`])), DENIED);
    // isolamento: outro workspace não aparece
    const seen = await asUser(owner, async (db) => (await db.query("select id from public.workspaces where id = $1", [other])).rowCount);
    expect(seen).toBe(0);
  });

  it("driver global 's3' faz workspaces NOVOS nascerem em 's3' (e volta)", async () => {
    await pool.query("update app.storage_settings set driver = 's3'");
    try {
      const u = await createUser({ email: uniqueEmail("r2n") });
      const w = await createWorkspaceAs(u, "R2 novo");
      expect((await pool.query("select storage_backend from public.workspaces where id = $1", [w.id])).rows[0].storage_backend).toBe("s3");
    } finally {
      await pool.query("update app.storage_settings set driver = 'supabase'");
    }
  });

  it("transições: só as permitidas, com auditoria; 's3' recusado com cópia não verificada", async () => {
    const u = await createUser({ email: uniqueEmail("r2t") });
    const w = (await createWorkspaceAs(u, "R2 trans")).id;
    await expectPgError(svc("select public.storage_set_backend($1, 's3')", [w]), "22023");
    await svc("select public.storage_set_backend($1, 'migrating', 'teste')", [w]);
    await svc("select public.storage_log_copy($1, $2, 'to_s3', 1, null, 'failed', 'erro')", [w, `${w}/m/original.mp4`]);
    await expectPgError(svc("select public.storage_set_backend($1, 's3')", [w]), "55000");
    await svc("select public.storage_log_copy($1, $2, 'to_s3', 1, null, 'verified')", [w, `${w}/m/original.mp4`]);
    await svc("select public.storage_set_backend($1, 's3')", [w]);
    await expectPgError(svc("select public.storage_set_backend($1, 'supabase')", [w]), "22023"); // precisa reverter antes
    await svc("select public.storage_set_backend($1, 'reverting')", [w]);
    await svc("select public.storage_set_backend($1, 'supabase')", [w]);
    const a = await pool.query("select count(*)::int c from audit_logs where workspace_id = $1 and action = 'storage.backend_changed'", [w]);
    expect(a.rows[0].c).toBe(4);
  });

  it("autorização de escrita direta (espelha as políticas do storage.objects)", async () => {
    const b = await begin(editor, ws);
    expect(await target(editor, b.storage_path)).toMatchObject({ kind: "original", backend: "supabase", size_bytes: 2 * MB });
    expect(await target(viewer, b.storage_path)).toBeNull();
    expect(await target(outsider, b.storage_path)).toBeNull();
    expect(await target(editor, `${ws}/../${other}/x/original.mp4`)).toBeNull();
    expect(await target(editor, `${ws}/${b.media_id}/thumb.jpg`)).toMatchObject({ kind: "thumbnail" });
    expect(await target(editor, `${ws}/${b.media_id}/outro.jpg`)).toBeNull();
    expect(await target(editor, `${other}/${b.media_id}/thumb.jpg`)).toBeNull();
  });

  it("conclusão pelo recibo do S3: tamanho certo conclui; errado falha e agenda remoção; sem recibo recusa", async () => {
    const u = await createUser({ email: uniqueEmail("r2c") });
    const w = (await createWorkspaceAs(u, "R2 conclui")).id;
    await svc("select public.storage_set_backend($1, 'migrating')", [w]);
    const ok = await begin(u, w);
    expect(await target(u, ok.storage_path)).toMatchObject({ backend: "s3" });
    await expectPgError(asUser(u, (db) => db.query("select public.complete_media_upload($1)", [ok.media_id])), "P0002");
    await svc("select public.storage_record_object($1, $2, 'etag')", [ok.storage_path, 2 * MB]);
    const r1 = await asUser(u, async (db) => (await db.query("select public.complete_media_upload($1) s", [ok.media_id])).rows[0].s, { commit: true });
    expect(r1).toBe("uploaded");
    expect(await target(u, ok.storage_path)).toBeNull(); // concluído: não grava mais por cima
    const bad = await begin(u, w);
    await svc("select public.storage_record_object($1, $2)", [bad.storage_path, 2 * MB - 1]);
    const r2 = await asUser(u, async (db) => (await db.query("select public.complete_media_upload($1) s", [bad.media_id])).rows[0].s, { commit: true });
    expect(r2).toBe("failed");
    const j = await pool.query("select count(*)::int c from media_jobs where media_asset_id = $1 and kind = 'purge'", [bad.media_id]);
    expect(j.rows[0].c).toBe(1);
    await expectPgError(svc("select public.storage_record_object($1, 1)", ["../etc/passwd"]), "22023");
  });

  it("compatibilidade: workspace em 'supabase' continua exigindo o objeto do Supabase", async () => {
    const b = await begin(owner, ws);
    await asUser(owner, (db) => db.query("insert into storage.objects (bucket_id, name, owner, metadata) values ('media', $1, $2, jsonb_build_object('size', $3::bigint))", [b.storage_path, owner, 2 * MB]), { commit: true });
    const r = await asUser(owner, async (db) => (await db.query("select public.complete_media_upload($1) s", [b.media_id])).rows[0].s, { commit: true });
    expect(r).toBe("uploaded");
  });

  it("cancelar envio de workspace gravando no S3 agenda a remoção do objeto (mesmo sem recibo)", async () => {
    const u = await createUser({ email: uniqueEmail("r2k") });
    const w = (await createWorkspaceAs(u, "R2 cancela")).id;
    await svc("select public.storage_set_backend($1, 'migrating')", [w]);
    const b = await begin(u, w);
    await asUser(u, (db) => db.query("select public.cancel_media_upload($1)", [b.media_id]), { commit: true });
    const j = await pool.query("select payload from media_jobs where workspace_id = $1 and kind = 'purge'", [w]);
    expect(j.rows.map((r) => r.payload.paths[0])).toContain(b.storage_path);
  });

  it("teto global do Supabase não bloqueia quem grava no S3; o teto por workspace continua", async () => {
    const u = await createUser({ email: uniqueEmail("r2g") });
    const w = (await createWorkspaceAs(u, "R2 teto")).id;
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("update app.infra_settings set global_storage_bytes = 1");
      await c.query("select set_config('request.jwt.claim.sub', $1, true)", [u]);
      await c.query("savepoint a");
      await c.query("set local role authenticated");
      await expect(c.query("select * from public.begin_media_upload($1, $2::jsonb)", [w, JSON.stringify([file()])])).rejects.toThrow(/infra_storage_global/);
      await c.query("rollback to savepoint a");
      await c.query("reset role");
      await c.query("update public.workspaces set storage_backend = 'migrating' where id = $1", [w]);
      await c.query("set local role authenticated");
      const { rowCount } = await c.query("select * from public.begin_media_upload($1, $2::jsonb)", [w, JSON.stringify([file()])]);
      expect(rowCount).toBe(1);
      await c.query("savepoint b");
      await expect(c.query("select * from public.begin_media_upload($1, $2::jsonb)", [w, JSON.stringify([file(300 * MB)])])).rejects.toThrow();
    } finally {
      await c.query("rollback");
      c.release();
    }
  });

  it("objetos esperados para a cópia (só service_role)", async () => {
    await expectPgError(asUser(owner, (db) => db.query("select * from public.storage_expected_objects($1)", [ws])), DENIED);
    const rows = await svc<{ path: string; kind: string }>("select * from public.storage_expected_objects($1)", [ws]);
    expect(rows.every((r) => r.path.startsWith(`${ws}/`))).toBe(true);
  });
});
