// Mig 57: limite global e persistente da rota de envio (por usuário da sessão) e privilégios padrão endurecidos.
import { afterAll, describe, expect, it } from "vitest";
import { DENIED, asAdmin, asUser, createUser, expectPgError, pool, uniqueEmail } from "./helpers";

afterAll(async () => {
  await pool.end();
});

const check = (u: string) => asUser(u, async (db) => (await db.query("select public.storage_rate_check() r")).rows[0].r, { commit: true });

describe("limite de envio S3/R2 (migs 57 e 58)", () => {
  it("120 por minuto por usuário; a 121ª é recusada com espera; outro usuário não é afetado; anônimo negado", async () => {
    const a = await createUser({ email: uniqueEmail("rate-a") });
    const b = await createUser({ email: uniqueEmail("rate-b") });
    // cruza a fronteira do minuto? recomeça para não depender do relógio
    const sec = new Date().getUTCSeconds();
    if (sec > 50) await new Promise((r) => setTimeout(r, (61 - sec) * 1000));
    let last: { allowed: boolean; retry_after: number } = { allowed: true, retry_after: 0 };
    await asUser(a, async (db) => { for (let i = 0; i < 120; i++) await db.query("select public.storage_rate_check()"); }, { commit: true });
    last = await check(a);
    expect(last.allowed).toBe(false);
    expect(last.retry_after).toBeGreaterThan(0);
    expect(last.retry_after).toBeLessThanOrEqual(60);
    expect((await check(b)).allowed).toBe(true);
    await expectPgError(asUser(null, (db) => db.query("select public.storage_rate_check()")), DENIED);
    // só hashes no banco, nunca o id do usuário
    const raw = await asAdmin((db) => db.query("select count(*)::int c from public.auth_rate_limits where bucket like 'storage:%' and key_hash like $1", [`%${a}%`]));
    expect(raw.rows[0].c).toBe(0);
  }, 90_000);

  it("janela de 1 hora: 1.500 por usuário, mesmo espaçadas abaixo do limite por minuto", async () => {
    const u = await createUser({ email: uniqueEmail("rate-h") });
    const h = (await asAdmin((db) => db.query("select encode(sha256(convert_to('storage|' || $1::text, 'UTF8')), 'hex') h", [u]))).rows[0].h;
    await asAdmin((db) => db.query("insert into public.auth_rate_limits (bucket, key_hash, window_start, hits) values ('storage:user_hour', $1, to_timestamp(floor(extract(epoch from now()) / 3600) * 3600), 1500)", [h]));
    const r = await check(u);
    expect(r.allowed).toBe(false);
    expect(r.retry_after).toBeGreaterThan(0);
    expect(r.retry_after).toBeLessThanOrEqual(3600);
  });

  it("contagem simultânea é exata (20 chamadas em paralelo = 20)", async () => {
    const u = await createUser({ email: uniqueEmail("rate-c") });
    await Promise.all(Array.from({ length: 20 }, () => check(u)));
    const { rows } = await asAdmin((db) => db.query(
      "select max(hits)::int h from public.auth_rate_limits where bucket = 'storage:user_hour' and key_hash = encode(sha256(convert_to('storage|' || $1, 'UTF8')), 'hex')", [u]));
    expect(rows[0].h).toBe(20);
  });

  it("função nova no esquema public não fica executável por anon/authenticated sem concessão explícita", async () => {
    await asAdmin((db) => db.query("create or replace function public.zz_m57_probe() returns int language sql security definer set search_path = '' as 'select 1'"));
    try {
      const { rows } = await asAdmin((db) => db.query(
        "select has_function_privilege('anon', 'public.zz_m57_probe()', 'execute') anon, has_function_privilege('authenticated', 'public.zz_m57_probe()', 'execute') auth"));
      expect(rows[0]).toEqual({ anon: false, auth: false });
    } finally {
      await asAdmin((db) => db.query("drop function public.zz_m57_probe()"));
    }
  });
});
