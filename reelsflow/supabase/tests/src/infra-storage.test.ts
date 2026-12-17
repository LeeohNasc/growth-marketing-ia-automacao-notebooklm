import { afterAll, describe, expect, it } from "vitest";
import { DENIED, asUser, createUser, createWorkspaceAs, expectPgError, pool, uniqueEmail, type Db } from "./helpers";

// Migration 51: tetos de armazenamento da infraestrutura (Free), independentes do plano comercial.
afterAll(async () => {
  await pool.end();
});

const file = (sha: string, size: number) => JSON.stringify([{ name: "v.mp4", size, mime: "video/mp4", sha256: sha.repeat(64) }]);
const begin = (db: Db, ws: string, sha: string, size: number) => db.query("select * from public.begin_media_upload($1, $2::jsonb)", [ws, file(sha, size)]);
/** Ajusta os tetos só dentro da transação do teste (rollback ao final; não afeta outros arquivos de teste). */
const caps = async (db: Db, ws: number, global: number) => {
  await db.query("set local role postgres");
  await db.query("update app.infra_settings set workspace_storage_bytes = $1, global_storage_bytes = $2", [ws, global]);
  await db.query("set local role authenticated");
};

describe("tetos de armazenamento da infraestrutura", () => {
  it("padrão conservador: 200 MB por workspace e 900 MB no total; planos intactos", async () => {
    const r = (await pool.query("select workspace_storage_bytes w, global_storage_bytes g from app.infra_settings")).rows;
    expect(r).toEqual([{ w: "209715200", g: "943718400" }]);
    const o = await createUser({ email: uniqueEmail("inf0") });
    const ws = (await createWorkspaceAs(o, "Infra 0")).id;
    // o catálogo comercial continua reportando o limite do plano
    expect((await pool.query("select app.workspace_limits($1)->>'storage_bytes' s", [ws])).rows[0].s).toBe("10737418240");
    const cap = await asUser(o, async (db) => (await db.query("select public.storage_capacity($1) c", [ws])).rows[0].c);
    expect(cap).toMatchObject({ used_bytes: 0, limit_bytes: 209715200, plan_limit_bytes: 10737418240, service_full: false });
    expect(cap.max_file_bytes).toBeGreaterThan(0);
  });

  it("teto por workspace bloqueia o registro com erro próprio, sem apagar nada", async () => {
    const o = await createUser({ email: uniqueEmail("inf1") });
    const ws = (await createWorkspaceAs(o, "Infra 1")).id;
    await asUser(o, async (db) => {
      await caps(db, 3_000_000, 10 ** 12);
      await begin(db, ws, "a", 2_000_000);
      const err = await begin(db, ws, "b", 2_000_000).catch((e) => e);
      expect(err.message).toBe("plan limit: infra_storage_workspace");
    });
  });

  it("o limite do plano, quando menor, continua sendo o erro mostrado", async () => {
    const o = await createUser({ email: uniqueEmail("inf2") });
    const ws = (await createWorkspaceAs(o, "Infra 2")).id;
    await pool.query("update public.subscriptions set limits = $2 where workspace_id = $1", [ws, JSON.stringify({ storage_bytes: 1_000_000 })]);
    await asUser(o, async (db) => {
      await caps(db, 1_500_000, 10 ** 12);
      const err = await begin(db, ws, "c", 2_000_000).catch((e) => e);
      expect(err.message).toBe("plan limit: storage_bytes");
    });
  });

  it("teto global usa o bucket real e não expõe o uso de outros clientes", async () => {
    const a = await createUser({ email: uniqueEmail("inf3a") });
    const b = await createUser({ email: uniqueEmail("inf3b") });
    const wa = (await createWorkspaceAs(a, "Infra A")).id;
    const wb = (await createWorkspaceAs(b, "Infra B")).id;
    await asUser(a, async (db) => {
      await db.query("set local role postgres");
      const base = Number((await db.query("select app.media_bucket_bytes() n")).rows[0].n);
      await db.query("insert into storage.objects (bucket_id, name, owner, metadata) values ('media', $1, $2, jsonb_build_object('size', 5000000))", [`${wb}/x/big.mp4`, b]);
      await db.query("update app.infra_settings set workspace_storage_bytes = 10^9, global_storage_bytes = $1", [base + 5_500_000]);
      await db.query("set local role authenticated");
      await db.query("savepoint s");
      const err = await begin(db, wa, "d", 1_000_000).catch((e) => e);
      expect(err.message).toBe("plan limit: infra_storage_global");
      await db.query("rollback to savepoint s");
      const cap = (await db.query("select public.storage_capacity($1) c", [wa])).rows[0].c;
      expect(cap).toMatchObject({ used_bytes: 0, service_full: false, service_free_bytes: 500000 });
      expect(Object.keys(cap).sort()).toEqual(["limit_bytes", "max_file_bytes", "plan_limit_bytes", "service_free_bytes", "service_full", "used_bytes"]);
    });
  });

  it("capacidade só para membros; tabela e funções internas fechadas", async () => {
    const o = await createUser({ email: uniqueEmail("inf4") });
    const x = await createUser({ email: uniqueEmail("inf4x") });
    const ws = (await createWorkspaceAs(o, "Infra 4")).id;
    await expectPgError(asUser(x, (db) => db.query("select public.storage_capacity($1)", [ws])), DENIED);
    await expectPgError(asUser(null, (db) => db.query("select public.storage_capacity($1)", [ws])), DENIED);
    await expectPgError(asUser(o, (db) => db.query("select * from app.infra_settings")), DENIED);
    await expectPgError(asUser(o, (db) => db.query("update app.infra_settings set global_storage_bytes = 10^12")), DENIED);
    await expectPgError(asUser(o, (db) => db.query("select app.media_bucket_bytes()")), DENIED);
  });
});
