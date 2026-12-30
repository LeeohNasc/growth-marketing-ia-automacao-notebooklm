// Mig 59 — teto MENSAL global de IA (custo) e transcrição (segundos), nos wrappers públicos, com concorrência real.
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createUser, createWorkspaceAs, pool, uniqueEmail } from "./helpers";

const big = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 40 });
afterAll(async () => {
  await pool.query("update public.ai_settings set global_monthly_budget_micros = null where id = 1");
  await pool.query("update public.transcribe_settings set global_monthly_seconds = null where id = 1");
  await big.end();
  await pool.end();
});
const SERVER_KEY = "chave-de-teste-do-servidor-0123456789abcdef";

async function as<T>(uid: string, fn: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await big.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('request.jwt.claim.sub', $1, true)", [uid]);
    await c.query("set local role authenticated");
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}
type R = { ok: boolean; reason?: string; limit?: number; used?: number };
const aiBegin = (uid: string, ws: string, cost = 100) =>
  as(uid, async (db) => (await db.query("select public.ai_begin($1, 'caption', 'fast', $2, 100, 1, $3) as r", [ws, cost, SERVER_KEY])).rows[0].r as R);
const trBegin = (uid: string, ws: string, secs: number) =>
  as(uid, async (db) => (await db.query("select public.transcribe_begin($1, gen_random_uuid(), 'pt', $2, $3) as r", [ws, secs, SERVER_KEY])).rows[0].r as R);

beforeEach(async () => {
  await pool.query("delete from public.ai_requests");
  await pool.query(`update public.ai_settings set enabled = true, user_per_minute = 120, user_concurrent = 20, user_daily_requests = 10000,
    workspace_daily_requests = 10000, workspace_monthly_requests = 100000, global_daily_requests = 100000,
    global_daily_budget_micros = 100000000, global_tokens_per_minute = 0, global_tokens_per_day = 100000000, global_requests_per_minute = 1000,
    global_monthly_budget_micros = null where id = 1`);
  await pool.query("update public.transcribe_settings set global_monthly_seconds = null where id = 1");
  await pool.query("insert into app.server_keys (name, key_hash) values ('ai', encode(sha256(convert_to($1, 'UTF8')), 'hex')) on conflict (name) do update set key_hash = excluded.key_hash", [SERVER_KEY]);
});

describe("teto mensal global (mig 59)", () => {
  it("IA: 30 pedidos SIMULTÂNEOS de US$ 0,0001 com teto de US$ 0,001 → exatamente 10 aceitos; demais recusados com motivo mensal", async () => {
    const users = await Promise.all([0, 1, 2].map((i) => createUser({ email: uniqueEmail(`mcap-${i}`) })));
    const wss = await Promise.all(users.map(async (u, i) => (await createWorkspaceAs(u, `Teto ${i}`)).id));
    await pool.query("update public.ai_settings set global_monthly_budget_micros = 1000 where id = 1");
    const out = await Promise.all(Array.from({ length: 30 }, (_, i) => aiBegin(users[i % 3]!, wss[i % 3]!)));
    expect(out.filter((r) => r.ok)).toHaveLength(10);
    const refused = out.filter((r) => !r.ok);
    expect(refused.every((r) => r.reason === "global_monthly_limit" && r.limit === 1000)).toBe(true);
  });

  it("IA: sem teto (nulo) não muda nada; teto conta pedidos concluídos pelo custo real", async () => {
    const u = await createUser({ email: uniqueEmail("mcap-n") });
    const ws = (await createWorkspaceAs(u, "Sem teto")).id;
    expect((await aiBegin(u, ws)).ok).toBe(true);
    await pool.query("update public.ai_requests set status = 'ok', cost_micros = 900 where workspace_id = $1", [ws]);
    await pool.query("update public.ai_settings set global_monthly_budget_micros = 1000 where id = 1");
    const r = await aiBegin(u, ws, 200);
    expect(r).toMatchObject({ ok: false, reason: "global_monthly_limit", used: 900 });
    expect((await aiBegin(u, ws, 100)).ok).toBe(true);
  });

  it("transcrição: pedido que passaria do teto mensal é recusado antes da lógica interna; abaixo do teto segue o fluxo normal", async () => {
    const u = await createUser({ email: uniqueEmail("mcap-t") });
    const ws = (await createWorkspaceAs(u, "Transcrição")).id;
    await pool.query("update public.transcribe_settings set global_monthly_seconds = 5 where id = 1");
    expect(await trBegin(u, ws, 30)).toMatchObject({ ok: false, reason: "global_monthly_limit", limit: 5 });
    await pool.query("update public.transcribe_settings set global_monthly_seconds = 100000 where id = 1");
    expect((await trBegin(u, ws, 30)).reason).not.toBe("global_monthly_limit");
  });

  it("sem a chave do servidor continua recusado (o teto não abre outra porta)", async () => {
    const u = await createUser({ email: uniqueEmail("mcap-k") });
    const ws = (await createWorkspaceAs(u, "Chave")).id;
    await expect(as(u, (db) => db.query("select public.ai_begin($1, 'caption', 'fast', 100, 100, 1, 'errada')", [ws]))).rejects.toThrow(/server key/);
  });
});
