// Auditoria RC1 V4.1 — abuso das cotas de IA e de transcrição chamando as funções DIRETO pela API do banco
// (/rest/v1/rpc, com o JWT do próprio usuário), sem passar pelas rotas do servidor; e concorrência real
// (30 conexões simultâneas, não as 4 do pool comum).
//
// Comportamento esperado (seguro): só o servidor do app reserva e fecha chamadas ao provedor. Um usuário comum
// não pode (a) reservar capacidade global sem chamar o provedor, nem (b) declarar custo/tokens inflados para
// esgotar o orçamento de todos, nem (c) gastar o teto de 600 s da transcrição sem transcrever.
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { DENIED, addMember, createUser, createWorkspaceAs, expectPgError, pool, uniqueEmail } from "./helpers";

// Pool próprio, grande: as 30 chamadas abaixo chegam ao banco ao mesmo tempo.
const big = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 40 });
afterAll(async () => {
  await big.end();
  await pool.end();
});

/** Chave do servidor (migration 44): o app a envia; o usuário não a tem. Nos testes, criada aqui. */
const SERVER_KEY = "chave-de-teste-do-servidor-0123456789abcdef";
const hasServerKey = async () =>
  (await pool.query("select count(*)::int as n from pg_proc where proname = 'ai_begin' and 'p_server_key' = any(proargnames)")).rows[0].n > 0;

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

/** Chamada como o servidor do app faria (com a chave, quando a migration 44 existe). */
async function serverBegin(uid: string, ws: string, estRequests = 1, estTokens = 100, estCost = 100) {
  const withKey = await hasServerKey();
  return as(uid, async (db) =>
    (withKey
      ? await db.query("select public.ai_begin($1, 'caption', 'fast', $2, $3, $4, $5) as r", [ws, estCost, estTokens, estRequests, SERVER_KEY])
      : await db.query("select public.ai_begin($1, 'caption', 'fast', $2, $3, $4) as r", [ws, estCost, estTokens, estRequests])
    ).rows[0].r as { ok: boolean; reason?: string; id?: string; token?: string },
  );
}

async function scenario(n = 3) {
  const users: string[] = [];
  const wss: string[] = [];
  for (let i = 0; i < n; i++) {
    const u = await createUser({ email: uniqueEmail(`abuse-${i}`) });
    users.push(u);
    wss.push((await createWorkspaceAs(u, `Abuso ${i}`)).id);
  }
  return { users, wss };
}

beforeEach(async () => {
  await pool.query("delete from public.ai_requests");
  await pool.query(`update public.ai_settings set enabled = true, user_per_minute = 100, user_concurrent = 20, user_daily_requests = 1000,
    workspace_daily_requests = 1000, workspace_monthly_requests = 10000, global_daily_requests = 10000,
    global_daily_budget_micros = 2000000, global_tokens_per_minute = 0, global_tokens_per_day = 180000, global_requests_per_minute = 8
    where id = 1`);
  if (await hasServerKey()) {
    await pool.query("insert into app.server_keys (name, key_hash) values ('ai', encode(sha256(convert_to($1, 'UTF8')), 'hex')) on conflict (name) do update set key_hash = excluded.key_hash", [SERVER_KEY]);
  }
});

describe("RPM global (migration 40) — concorrência real", () => {
  it("30 reservas SIMULTÂNEAS (30 conexões, 10 pessoas, 10 workspaces) com limite 8/min → exatamente 8", async () => {
    const s = await scenario(10);
    const t0 = Date.now();
    const results = await Promise.all(Array.from({ length: 30 }, (_, i) => serverBegin(s.users[i % 10]!, s.wss[i % 10]!)));
    const ms = Date.now() - t0;
    const ok = results.filter((r) => r.ok).length;
    const busy = results.filter((r) => r.reason === "provider_busy").length;
    console.log(`[RPM] 30 simultâneas: aceitas=${ok} provider_busy=${busy} tempo=${ms} ms`);
    expect(ok).toBe(8);
    expect(busy).toBe(22);
    const { rows } = await pool.query("select count(*)::int as n from public.ai_requests");
    expect(rows[0].n).toBe(8);
  });

  it("várias sessões do MESMO usuário em paralelo não furam o limite por usuário (6/min)", async () => {
    await pool.query("update public.ai_settings set user_per_minute = 6, global_requests_per_minute = 1000 where id = 1");
    const s = await scenario(1);
    const results = await Promise.all(Array.from({ length: 20 }, () => serverBegin(s.users[0]!, s.wss[0]!)));
    const ok = results.filter((r) => r.ok).length;
    console.log(`[RPM] 20 sessões paralelas do mesmo usuário (limite 6/min): aceitas=${ok}`);
    expect(ok).toBe(6);
  });
});

describe("Abuso pela API do banco (sem passar pelo servidor)", () => {
  it("usuário comum NÃO reserva capacidade do provedor chamando ai_begin direto", async () => {
    const s = await scenario(1);
    // Sem a chave do servidor: a chamada direta precisa ser recusada.
    const direct = as(s.users[0]!, (db) => db.query("select public.ai_begin($1, 'caption', 'fast', 0, 0, 20) as r", [s.wss[0]!]));
    await expectPgError(direct, [...DENIED, "42883"]); // 42883: assinatura antiga não existe mais
  });

  it("usuário comum NÃO esgota o orçamento/tokens globais declarando custo inflado no ai_finish", async () => {
    const s = await scenario(2);
    const [attacker, victim] = s.users;
    // Atacante tenta: reserva (direto ou via servidor, tanto faz) e fecha com custo de US$ 100 e 1 M de tokens.
    const r = await serverBegin(attacker!, s.wss[0]!);
    expect(r.ok).toBe(true);
    const fin = as(attacker!, (db) =>
      db.query("select public.ai_finish($1, $2, 'ok', 'm', 1000000, 1000000, 100000000, 10, null) as r", [r.id, r.token]),
    );
    await expectPgError(fin, [...DENIED, "42883"]);
    // A vítima continua conseguindo usar a IA.
    const v = await serverBegin(victim!, s.wss[1]!);
    expect(v, JSON.stringify(v)).toMatchObject({ ok: true });
  });
});

describe("Transcrição (migration 43) — abuso do teto de 600 s", () => {
  it("usuário comum NÃO gasta o teto acumulado chamando transcribe_begin direto (sem transcrever)", async () => {
    const s = await scenario(1);
    const [u] = s.users;
    const ws = s.wss[0]!;
    const { rows } = await pool.query(
      `insert into public.media_assets (workspace_id, uploaded_by, name, original_filename, storage_path, mime_type, size_bytes, sha256, status, duration_ms, has_audio)
       values ($1, $2, 'v', 'v.mp4', $3, 'video/mp4', 1000, repeat('a', 64), 'ready', 60000, true) returning id`,
      [ws, u, `${ws}/abuse.mp4`],
    );
    await pool.query("update public.transcribe_settings set enabled = true, total_seconds_used = 0, total_seconds_cap = 600 where id = 1");
    try {
      const direct = as(u!, (db) => db.query("select public.transcribe_begin($1, $2, 'pt', 60) as r", [ws, rows[0].id]));
      await expectPgError(direct, [...DENIED, "42883"]);
      const used = (await pool.query("select total_seconds_used::int as n from public.transcribe_settings")).rows[0].n;
      expect(used).toBe(0);
    } finally {
      await pool.query("update public.transcribe_settings set enabled = false, total_seconds_used = 0 where id = 1");
      await pool.query("delete from public.transcribe_jobs");
    }
  });
});

describe("Chave do servidor (migration 44): não permite agir em nome de outro usuário", () => {
  const FIN = "select public.ai_finish($1, $2, 'ok', 'm', 1, 1, 1, 1, null, null, null, null, null, 1, $3) as r";

  it("B, mesmo COM a chave, não fecha a reserva de A (id + token de A); A continua podendo fechar", async () => {
    if (!(await hasServerKey())) return;
    const { users, wss } = await scenario(2);
    const a = await serverBegin(users[0]!, wss[0]!);
    expect(a.ok).toBe(true);
    const byB = await as(users[1]!, async (db) => (await db.query(FIN, [a.id, a.token, SERVER_KEY])).rows[0].r);
    expect(byB).not.toBe("finished");
    const st = await pool.query("select status, user_id from public.ai_requests where id = $1", [a.id]);
    expect(st.rows[0]).toMatchObject({ status: "running", user_id: users[0]! });
    expect(await as(users[0]!, async (db) => (await db.query(FIN, [a.id, a.token, SERVER_KEY])).rows[0].r)).toBe("finished");
  });

  it("B, COM a chave, não reserva no workspace de A (não é membro)", async () => {
    if (!(await hasServerKey())) return;
    const { users, wss } = await scenario(2);
    const r = await as(users[1]!, async (db) =>
      (await db.query("select public.ai_begin($1, 'caption', 'fast', 10, 100, 1, $2) as r", [wss[0]!, SERVER_KEY])).rows[0].r,
    ).catch((e: { code?: string }) => ({ ok: false, code: e.code })) as { ok: boolean };
    expect(r.ok).toBe(false);
    expect(Number((await pool.query("select count(*) from public.ai_requests where workspace_id = $1", [wss[0]!])).rows[0].count)).toBe(0);
  });

  it("a chave sozinha (sem sessão) não serve: anon recusado; authenticated sem usuário recusado", async () => {
    if (!(await hasServerKey())) return;
    const { wss } = await scenario(1);
    const c = await big.connect();
    try {
      await c.query("begin");
      await c.query("set local role anon");
      await expect(c.query("select public.ai_begin($1, 'caption', 'fast', 10, 100, 1, $2)", [wss[0]!, SERVER_KEY])).rejects.toMatchObject({ code: "42501" });
      await c.query("rollback");
      await c.query("begin");
      await c.query("set local role authenticated");
      await expect(c.query("select public.ai_begin($1, 'caption', 'fast', 10, 100, 1, $2)", [wss[0]!, SERVER_KEY])).rejects.toMatchObject({ code: expect.stringMatching(/^(28000|42501)$/) });
      await c.query("rollback");
    } finally {
      c.release();
    }
  });

  it("chave quase certa, curta, vazia ou nula é recusada", async () => {
    if (!(await hasServerKey())) return;
    const { users, wss } = await scenario(1);
    for (const k of [SERVER_KEY.slice(0, -1) + "X", SERVER_KEY + " ", "curta", "", null]) {
      await expect(
        as(users[0]!, (db) => db.query("select public.ai_begin($1, 'caption', 'fast', 10, 100, 1, $2)", [wss[0]!, k])),
      ).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("hash e funções internas inacessíveis a anon, authenticated e service_role", async () => {
    if (!(await hasServerKey())) return;
    const r = await pool.query(`
      select x.role, has_table_privilege(x.role, 'app.server_keys', 'select') as tbl,
             has_function_privilege(x.role, 'app.server_key_ok(text)', 'execute') as fn,
             has_function_privilege(x.role, 'app.ai_begin(uuid,text,text,bigint,int,int)', 'execute') as begin_,
             has_function_privilege(x.role, 'app.ai_finish(uuid,text,text,text,int,int,bigint,int,text,int,int,int,int,int)', 'execute') as finish_
        from (values ('anon'), ('authenticated'), ('service_role')) x(role)`);
    for (const row of r.rows) expect(row).toMatchObject({ tbl: false, fn: false, begin_: false, finish_: false });
  });
});

// mantém addMember importado para cenários futuros sem aviso do linter
void addMember;
