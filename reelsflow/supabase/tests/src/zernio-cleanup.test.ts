import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createUser, expectPgError, pool, type Db } from "./helpers";

/**
 * Mig 72 — limpeza agendada das tentativas de conexão. Leitura do painel só para o administrador da plataforma,
 * só com contagens; funções internas fora do alcance de clientes e anônimos.
 */
let admin: string, client: string;

async function asAdmin<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("update app.platform_admins set revoked_at = now() where revoked_at is null");
    await c.query("insert into app.platform_admins (user_id, granted_by) values ($1, 'teste') on conflict (user_id) do update set revoked_at = null", [admin]);
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: admin, role: "authenticated", aal: "aal2" })]);
    await c.query("set local role authenticated");
    return await fn(c);
  } finally {
    await c.query("rollback").catch(() => undefined);
    c.release();
  }
}

describe("limpeza de conexões (mig 72)", () => {
  beforeAll(async () => {
    admin = await createUser({ email: `zcl-admin-${Date.now()}@exemplo.test` });
    client = await createUser({ email: `zcl-cli-${Date.now()}@exemplo.test` });
  });

  it("painel: administrador lê só contagens; cliente e anônimo não", async () => {
    const r = await asAdmin((db) => db.query("select public.admin_zernio_cleanup_status() as s"));
    const s = r.rows[0].s as Record<string, unknown>;
    expect(Object.keys(s).sort()).toEqual(["configured", "failed_24h", "in_progress", "kept", "kept_by_platform", "last_check_at",
      "last_run", "queued", "removed_7d", "retrying", "runs_24h", "scheduled"]);
    expect(JSON.stringify(s)).not.toMatch(/[0-9a-f]{24}|@|[0-9a-f]{8}-[0-9a-f]{4}-/i);
    await asUser(client, (db) => expectPgError(db.query("select public.admin_zernio_cleanup_status()"), ["42501"]));
    const c = await pool.connect();
    try {
      await c.query("begin; set local role anon");
      await expectPgError(c.query("select public.admin_zernio_cleanup_status()"), ["42501"]);
    } finally {
      await c.query("rollback");
      c.release();
    }
  });

  it("funções internas e tabelas fora do alcance de clientes", async () => {
    for (const q of [
      "select app.zernio_cleanup_tick()", "select app.zernio_cleanup_due()", "select app.zernio_cleanup_lease(true)",
      "select app.zernio_cleanup_alerts()", "select * from app.zernio_cleanup_runs", "select * from app.zernio_cleanup_state",
      "select * from app.claim_zernio_cleanup(5)",
    ]) {
      await asUser(client, (db) => expectPgError(db.query(q), ["42501"]));
    }
  });

  it("estado aceita só o endereço da própria função", async () => {
    await expectPgError(pool.query("update app.zernio_cleanup_state set function_url = 'https://evil.example/x'"), ["23514"]);
    await expectPgError(pool.query("insert into app.zernio_cleanup_state (id) values (false)"), ["23514"]);
  });
});
