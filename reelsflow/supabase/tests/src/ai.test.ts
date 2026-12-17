// IA (migration 36): permissões, isolamento, ritmo, concorrência, cotas, orçamento e fechamento seguro.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DENIED, KEY, addMember, asUser, createUser, createWorkspaceAs, expectPgError, pool, seedServerKey, uniqueEmail } from "./helpers";

beforeAll(seedServerKey);
afterAll(async () => {
  await pool.end();
});

type Begin = { ok: boolean; id?: string; token?: string; reason?: string; limit?: number };

const begin = (uid: string, ws: string, feature = "caption", tier = "fast", est = 100): Promise<Begin> =>
  asUser(uid, async (db) => (await db.query(`select public.ai_begin($1, $2, $3, $4, ${KEY}) as r`, [ws, feature, tier, est])).rows[0].r, { commit: true });

const finish = (uid: string, id: string, token: string, status = "ok", cost = 50) =>
  asUser(
    uid,
    async (db) =>
      (await db.query(`select public.ai_finish($1, $2, $3, 'openai/gpt-oss-20b', 120, 80, $4, 900, null, ${KEY}) as r`, [id, token, status, cost])).rows[0].r as string,
    { commit: true },
  );

async function settings(patch: Record<string, number | boolean>) {
  const cols = Object.keys(patch);
  await pool.query(`update public.ai_settings set ${cols.map((c, i) => `${c} = $${i + 1}`).join(", ")} where id = 1`, Object.values(patch));
}

async function scenario() {
  const owner = await createUser({ email: uniqueEmail("ai-owner") });
  const editor = await createUser({ email: uniqueEmail("ai-editor") });
  const viewer = await createUser({ email: uniqueEmail("ai-viewer") });
  const outsider = await createUser({ email: uniqueEmail("ai-out") });
  const ws = await createWorkspaceAs(owner, "IA A");
  const other = await createWorkspaceAs(outsider, "IA B");
  await addMember(ws.id, editor, "editor");
  await addMember(ws.id, viewer, "viewer");
  return { owner, editor, viewer, outsider, ws: ws.id, other: other.id };
}

beforeEach(async () => {
  await pool.query("delete from public.ai_requests");
  await pool.query(`update public.ai_settings set enabled = true, user_per_minute = 6, user_concurrent = 2, user_daily_requests = 30,
    workspace_daily_requests = 80, workspace_monthly_requests = 800, global_daily_requests = 900,
    global_daily_budget_micros = 2000000, global_tokens_per_minute = 6000, global_tokens_per_day = 180000, global_requests_per_minute = 1000,
    stale_after = interval '2 minutes' where id = 1`);
});

describe("IA — permissões e isolamento", () => {
  it("anon não executa as funções; viewer e quem é de fora recebem forbidden; editor e owner reservam", async () => {
    const s = await scenario();
    await expectPgError(asUser(null, (db) => db.query(`select public.ai_begin($1, 'caption', 'fast', 1, ${KEY})`, [s.ws])), DENIED);
    expect(await begin(s.viewer, s.ws)).toMatchObject({ ok: false, reason: "forbidden" });
    expect(await begin(s.outsider, s.ws)).toMatchObject({ ok: false, reason: "forbidden" });
    expect((await begin(s.editor, s.ws)).ok).toBe(true);
    expect((await begin(s.owner, s.ws)).ok).toBe(true);
  });

  it("entrada inválida é recusada (função, nível, custo estimado)", async () => {
    const s = await scenario();
    await expectPgError(asUser(s.owner, (db) => db.query(`select public.ai_begin($1, 'delete_all', 'fast', 1, ${KEY})`, [s.ws])), ["22023"]);
    await expectPgError(asUser(s.owner, (db) => db.query(`select public.ai_begin($1, 'caption', 'huge', 1, ${KEY})`, [s.ws])), ["22023"]);
    await expectPgError(asUser(s.owner, (db) => db.query(`select public.ai_begin($1, 'caption', 'fast', -5, ${KEY})`, [s.ws])), ["22023"]);
  });

  it("registro visível só para membros do workspace; hash do token não é legível; sem escrita direta", async () => {
    const s = await scenario();
    const r = await begin(s.editor, s.ws);
    const seen = (uid: string) =>
      asUser(uid, async (db) => (await db.query("select id, feature, status from public.ai_requests")).rows as { id: string }[]);
    expect((await seen(s.viewer)).map((x) => x.id)).toEqual([r.id]);
    expect(await seen(s.outsider)).toEqual([]);
    await expectPgError(asUser(s.editor, (db) => db.query("select finish_token_hash from public.ai_requests")), DENIED);
    await expectPgError(
      asUser(s.editor, (db) => db.query("insert into public.ai_requests (workspace_id, user_id, feature, tier, finish_token_hash) values ($1, $2, 'caption', 'fast', 'x')", [s.ws, s.editor])),
      DENIED,
    );
    await expectPgError(asUser(s.editor, (db) => db.query("update public.ai_requests set cost_micros = 0")), DENIED);
    await expectPgError(asUser(s.editor, (db) => db.query("delete from public.ai_requests")), DENIED);
    await expectPgError(asUser(s.owner, (db) => db.query("select * from public.ai_settings")), DENIED);
  });

  it("fechamento exige o mesmo usuário e o token secreto, e acontece uma vez só", async () => {
    const s = await scenario();
    const r = await begin(s.editor, s.ws);
    expect(await finish(s.editor, r.id!, "token-errado")).toBe("not_found");
    expect(await finish(s.owner, r.id!, r.token!)).toBe("not_found");
    expect(await finish(s.editor, r.id!, r.token!)).toBe("finished");
    expect(await finish(s.editor, r.id!, r.token!)).toBe("not_found");
    const { rows } = await pool.query("select status, input_tokens, output_tokens, cost_micros, model from public.ai_requests where id = $1", [r.id]);
    expect(rows[0]).toMatchObject({ status: "ok", input_tokens: 120, output_tokens: 80, model: "openai/gpt-oss-20b" });
    expect(Number(rows[0].cost_micros)).toBe(50);
  });

  it("preferências do workspace: admin grava, editor não; outro workspace não lê", async () => {
    const s = await scenario();
    await asUser(s.owner, (db) => db.query("insert into public.ai_workspace_settings (workspace_id, default_language, brand_voice) values ($1, 'es', 'Cercano')", [s.ws]), { commit: true });
    const upd = await asUser(s.editor, async (db) => (await db.query("update public.ai_workspace_settings set brand_voice = 'x' where workspace_id = $1", [s.ws])).rowCount);
    expect(upd).toBe(0);
    const outsiderRows = await asUser(s.outsider, async (db) => (await db.query("select * from public.ai_workspace_settings")).rows);
    expect(outsiderRows).toEqual([]);
    await expectPgError(
      asUser(s.owner, (db) => db.query("update public.ai_workspace_settings set brand_voice = repeat('a', 301) where workspace_id = $1", [s.ws])),
      ["23514"],
    );
  });
});

describe("IA — limites", () => {
  it("ritmo por minuto: conta também chamadas que falharam", async () => {
    const s = await scenario();
    await settings({ user_per_minute: 3, user_concurrent: 10 });
    for (let i = 0; i < 3; i++) {
      const r = await begin(s.editor, s.ws);
      await finish(s.editor, r.id!, r.token!, "error", 0);
    }
    expect(await begin(s.editor, s.ws)).toMatchObject({ ok: false, reason: "rate_limited" });
    expect((await begin(s.owner, s.ws)).ok).toBe(true); // outro usuário não é afetado
  });

  it("concorrência por usuário: a 3ª chamada aberta é recusada; libera ao fechar", async () => {
    const s = await scenario();
    const a = await begin(s.editor, s.ws);
    await begin(s.editor, s.ws);
    expect(await begin(s.editor, s.ws)).toMatchObject({ ok: false, reason: "busy" });
    await finish(s.editor, a.id!, a.token!);
    expect((await begin(s.editor, s.ws)).ok).toBe(true);
  });

  it("cota diária do usuário: erros do provedor não gastam a cota", async () => {
    const s = await scenario();
    await settings({ user_daily_requests: 2, user_per_minute: 50, user_concurrent: 10 });
    const e = await begin(s.editor, s.ws);
    await finish(s.editor, e.id!, e.token!, "error", 0);
    for (let i = 0; i < 2; i++) {
      const r = await begin(s.editor, s.ws);
      expect(r.ok).toBe(true);
      await finish(s.editor, r.id!, r.token!);
    }
    expect(await begin(s.editor, s.ws)).toMatchObject({ ok: false, reason: "user_daily_limit", limit: 2 });
  });

  it("limite mensal do workspace: o ajuste do workspace só reduz o global", async () => {
    const s = await scenario();
    await settings({ user_per_minute: 50, user_concurrent: 10 });
    await pool.query("insert into public.ai_workspace_settings (workspace_id, monthly_requests_cap) values ($1, 2)", [s.ws]);
    for (let i = 0; i < 2; i++) await begin(s.editor, s.ws).then((r) => finish(s.editor, r.id!, r.token!));
    expect(await begin(s.owner, s.ws)).toMatchObject({ ok: false, reason: "workspace_monthly_limit", limit: 2 });
    await pool.query("update public.ai_workspace_settings set monthly_requests_cap = 999999 where workspace_id = $1", [s.ws]);
    await settings({ workspace_monthly_requests: 3 });
    const r = await begin(s.owner, s.ws);
    expect(r.ok).toBe(true);
    await finish(s.owner, r.id!, r.token!);
    expect(await begin(s.owner, s.ws)).toMatchObject({ ok: false, reason: "workspace_monthly_limit", limit: 3 });
  });

  it("orçamento global diário: reservas em andamento contam pela estimativa", async () => {
    const s = await scenario();
    await settings({ global_daily_budget_micros: 1000, user_concurrent: 10 });
    const a = await begin(s.editor, s.ws, "plan", "smart", 600);
    expect(a.ok).toBe(true);
    expect(await begin(s.owner, s.ws, "plan", "smart", 600)).toMatchObject({ ok: false, reason: "budget_exhausted" });
    await finish(s.editor, a.id!, a.token!, "ok", 100); // custo real menor libera orçamento
    expect((await begin(s.owner, s.ws, "plan", "smart", 600)).ok).toBe(true);
  });

  it("IA desligada (global ou no workspace) recusa", async () => {
    const s = await scenario();
    await settings({ enabled: false });
    expect(await begin(s.owner, s.ws)).toMatchObject({ ok: false, reason: "disabled" });
    await settings({ enabled: true });
    await pool.query("insert into public.ai_workspace_settings (workspace_id, enabled) values ($1, false)", [s.ws]);
    expect(await begin(s.owner, s.ws)).toMatchObject({ ok: false, reason: "disabled" });
  });

  it("chamada abandonada vira timeout e é cobrada pela estimativa (não fica presa)", async () => {
    const s = await scenario();
    await settings({ user_concurrent: 1 });
    const a = await begin(s.editor, s.ws, "caption", "fast", 333);
    await pool.query("update public.ai_requests set created_at = now() - interval '5 minutes' where id = $1", [a.id]);
    expect((await begin(s.editor, s.ws)).ok).toBe(true);
    const { rows } = await pool.query("select status, error_code, cost_micros from public.ai_requests where id = $1", [a.id]);
    expect(rows[0]).toMatchObject({ status: "timeout", error_code: "stale" });
    expect(Number(rows[0].cost_micros)).toBe(333);
  });

  it("requisições simultâneas: 12 reservas em paralelo com cota diária 5 → exatamente 5 aceitas", async () => {
    const s = await scenario();
    await settings({ user_daily_requests: 5, user_per_minute: 100, user_concurrent: 20 });
    const results = await Promise.all(Array.from({ length: 12 }, () => begin(s.editor, s.ws)));
    expect(results.filter((r) => r.ok)).toHaveLength(5);
    expect(results.filter((r) => r.reason === "user_daily_limit")).toHaveLength(7);
    const { rows } = await pool.query("select count(*)::int as n from public.ai_requests where user_id = $1", [s.editor]);
    expect(rows[0].n).toBe(5);
  });

  it("resumo de uso: só membros; conta o dia do usuário e o mês do workspace", async () => {
    const s = await scenario();
    const r = await begin(s.editor, s.ws);
    await finish(s.editor, r.id!, r.token!);
    const sum = (uid: string) => asUser(uid, async (db) => (await db.query("select public.ai_usage_summary($1) as r", [s.ws])).rows[0].r);
    expect(await sum(s.editor)).toMatchObject({ ok: true, can_use: true, user_day_used: 1, user_day_limit: 30, workspace_month_used: 1 });
    expect(await sum(s.viewer)).toMatchObject({ ok: true, can_use: false, user_day_used: 0 });
    expect(await sum(s.outsider)).toMatchObject({ ok: false, reason: "forbidden" });
  });

  it("estatísticas de horário: só o próprio workspace; fuso inválido recusado", async () => {
    const s = await scenario();
    const stats = (uid: string, tz = "America/Sao_Paulo") =>
      asUser(uid, async (db) => (await db.query("select * from public.ai_posting_stats($1, $2)", [s.ws, tz])).rows);
    expect(await stats(s.outsider)).toEqual([]);
    expect(await stats(s.viewer)).toEqual([]);
    await expectPgError(stats(s.viewer, "Marte/Olympus"), ["22023"]);
  });
});

// Migration 38: capacidade do provedor somando TODOS os usuários e funções (tokens/min e tokens em 24 h).
const beginTok = (uid: string, ws: string, estTokens: number): Promise<Begin & { retry_after?: number }> =>
  asUser(uid, async (db) => (await db.query(`select public.ai_begin($1, 'caption', 'fast', 10, $2, ${KEY}) as r`, [ws, estTokens])).rows[0].r, { commit: true });

describe("IA — orçamento global de tokens (migration 38)", () => {
  it("tokens/min: chamadas em andamento contam pela estimativa, de pessoas e workspaces diferentes", async () => {
    const s = await scenario();
    await settings({ global_tokens_per_minute: 5000, user_concurrent: 10, user_per_minute: 60 });
    const a = await beginTok(s.editor, s.ws, 3000);
    expect(a.ok).toBe(true);
    const b = await beginTok(s.outsider, s.other, 3000); // outra pessoa, outro workspace
    expect(b).toMatchObject({ ok: false, reason: "provider_busy" });
    expect(b.retry_after).toBeGreaterThanOrEqual(3);
    expect(b.retry_after).toBeLessThanOrEqual(60);
    // Uso real menor que a estimativa libera capacidade (ai_finish grava 120+80 tokens).
    expect(await finish(s.editor, a.id!, a.token!)).toBe("finished");
    expect((await beginTok(s.outsider, s.other, 3000)).ok).toBe(true);
  });

  it("tokens/min: janela vazia sempre deixa passar (pedido maior que o limite não fica bloqueado para sempre)", async () => {
    const s = await scenario();
    await settings({ global_tokens_per_minute: 1000 });
    expect((await beginTok(s.owner, s.ws, 5000)).ok).toBe(true);
  });

  it("tokens/min (migration 39): uso encerrado vai sendo liberado aos poucos dentro do minuto, como no provedor", async () => {
    const s = await scenario();
    await settings({ global_tokens_per_minute: 5000, user_concurrent: 10, user_per_minute: 60 });
    const old = (tokens: number, secondsAgo: number) =>
      pool.query(
        `insert into public.ai_requests (workspace_id, user_id, feature, tier, status, input_tokens, output_tokens, finish_token_hash, created_at)
         values ($1, $2, 'caption', 'fast', 'ok', $3, 0, 'x', now() - make_interval(secs => $4))`,
        [s.other, s.outsider, tokens, secondsAgo],
      );
    await old(4000, 45); // pesa ~1000 agora (soma fixa de 60 s contaria 4000 e recusaria)
    expect((await beginTok(s.editor, s.ws, 3000)).ok).toBe(true);
    await old(4800, 1); // recém-encerrado: pesa quase inteiro
    const b = await beginTok(s.owner, s.ws, 1500);
    expect(b).toMatchObject({ ok: false, reason: "provider_busy" });
    expect(b.retry_after).toBeGreaterThanOrEqual(2);
    expect(b.retry_after).toBeLessThanOrEqual(60);
  });

  it("concorrência global: 12 reservas em paralelo de 4 pessoas em 2 workspaces → só cabem 5 no limite de tokens/min", async () => {
    const s = await scenario();
    await settings({ global_tokens_per_minute: 5000, user_per_minute: 100, user_concurrent: 20, user_daily_requests: 100 });
    const who: [string, string][] = [[s.owner, s.ws], [s.editor, s.ws], [s.outsider, s.other]];
    const extra = await createUser({ email: uniqueEmail("ai-extra") });
    await addMember(s.other, extra, "editor");
    who.push([extra, s.other]);
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => { const [u, w] = who[i % 4]!; return beginTok(u, w, 1000); }));
    expect(results.filter((r) => r.ok)).toHaveLength(5);
    expect(results.filter((r) => r.reason === "provider_busy")).toHaveLength(7);
    const { rows } = await pool.query("select count(*)::int as n, sum(est_tokens)::int as t from public.ai_requests");
    expect(rows[0]).toEqual({ n: 5, t: 5000 });
  });

  it("isolamento: cota diária esgotada no workspace A não afeta o workspace B; o limite global vale para os dois", async () => {
    const s = await scenario();
    await settings({ workspace_daily_requests: 2, user_per_minute: 100, user_concurrent: 20 });
    expect((await beginTok(s.owner, s.ws, 10)).ok).toBe(true);
    expect((await beginTok(s.editor, s.ws, 10)).ok).toBe(true);
    expect(await beginTok(s.owner, s.ws, 10)).toMatchObject({ ok: false, reason: "workspace_daily_limit" });
    expect((await beginTok(s.outsider, s.other, 10)).ok).toBe(true);
    await settings({ global_daily_requests: 3 });
    expect(await beginTok(s.outsider, s.other, 10)).toMatchObject({ ok: false, reason: "global_limit" });
    // Quem é de fora não reserva no workspace A, mesmo com capacidade sobrando.
    await settings({ global_daily_requests: 900, workspace_daily_requests: 80 });
    expect(await beginTok(s.outsider, s.ws, 10)).toMatchObject({ ok: false, reason: "forbidden" });
  });

  it("tokens em 24 h: uso de horas atrás conta; acima do limite → global_limit; zero desliga a regra", async () => {
    const s = await scenario();
    await settings({ global_tokens_per_day: 10000, user_concurrent: 10 });
    await pool.query(
      `insert into public.ai_requests (workspace_id, user_id, feature, tier, status, input_tokens, output_tokens, finish_token_hash, created_at)
       values ($1, $2, 'caption', 'fast', 'ok', 9000, 500, 'x', now() - interval '5 hours')`,
      [s.other, s.outsider],
    );
    expect(await beginTok(s.owner, s.ws, 1000)).toMatchObject({ ok: false, reason: "global_limit" });
    expect((await beginTok(s.owner, s.ws, 400)).ok).toBe(true);
    await settings({ global_tokens_per_day: 0 });
    expect((await beginTok(s.owner, s.ws, 5000)).ok).toBe(true);
  });

  it("estimativa inválida é recusada; limites do provedor ficam registrados no fechamento", async () => {
    const s = await scenario();
    await expectPgError(asUser(s.owner, (db) => db.query(`select public.ai_begin($1, 'caption', 'fast', 1, -1, ${KEY})`, [s.ws])), ["22023"]);
    await expectPgError(asUser(s.owner, (db) => db.query(`select public.ai_begin($1, 'caption', 'fast', 1, 999999, ${KEY})`, [s.ws])), ["22023"]);
    const r = await beginTok(s.owner, s.ws, 700);
    const out = await asUser(
      s.owner,
      async (db) =>
        (await db.query(`select public.ai_finish($1, $2, 'ok', 'm', 10, 5, 1, 100, null, 1000, 990, 8000, 7000, ${KEY}) as r`, [r.id, r.token])).rows[0].r,
      { commit: true },
    );
    expect(out).toBe("finished");
    const row = (await pool.query("select est_tokens, rl_limit_requests, rl_remaining_requests, rl_limit_tokens, rl_remaining_tokens from public.ai_requests where id = $1", [r.id])).rows[0];
    expect(row).toEqual({ est_tokens: 700, rl_limit_requests: 1000, rl_remaining_requests: 990, rl_limit_tokens: 8000, rl_remaining_tokens: 7000 });
    await expectPgError(
      asUser(s.owner, (db) => db.query(`select public.ai_finish($1, $2, 'ok', 'm', 1, 1, 1, 1, null, -1, null, null, null, ${KEY})`, [r.id, r.token])),
      ["22023"],
    );
  });
});

// Migration 40: pedidos por minuto ao provedor, por modelo (nível), somando todos.
const beginReq = (uid: string, ws: string, tier: "fast" | "smart", estRequests: number): Promise<Begin & { retry_after?: number }> =>
  asUser(uid, async (db) => (await db.query(`select public.ai_begin($1, 'agent', $2, 10, 100, $3, ${KEY}) as r`, [ws, tier, estRequests])).rows[0].r, { commit: true });

describe("IA — pedidos por minuto por modelo (migration 40)", () => {
  it("conta a estimativa em andamento e os pedidos reais no fechamento; modelos separados; todos os usuários", async () => {
    const s = await scenario();
    await settings({ global_requests_per_minute: 3, user_concurrent: 10, user_per_minute: 60 });
    const a = await beginReq(s.editor, s.ws, "fast", 2);
    expect(a.ok).toBe(true);
    const b = await beginReq(s.outsider, s.other, "fast", 2); // outra pessoa e outro workspace: 2 + 2 > 3
    expect(b).toMatchObject({ ok: false, reason: "provider_busy" });
    expect(b.retry_after).toBeGreaterThanOrEqual(2);
    expect(b.retry_after).toBeLessThanOrEqual(60);
    expect((await beginReq(s.outsider, s.other, "smart", 2)).ok).toBe(true); // o outro modelo tem contador próprio
    // Fechamento com 1 pedido real: 1 + 2 = 3 cabe.
    const fin = await asUser(s.editor, async (db) =>
      (await db.query(`select public.ai_finish($1, $2, 'ok', 'm', 10, 5, 1, 100, null, null, null, null, null, 1, ${KEY}) as r`, [a.id, a.token])).rows[0].r, { commit: true });
    expect(fin).toBe("finished");
    expect((await pool.query("select est_requests, requests from public.ai_requests where id = $1", [a.id])).rows[0]).toEqual({ est_requests: 2, requests: 1 });
    expect((await beginReq(s.outsider, s.other, "fast", 2)).ok).toBe(true);
  });

  it("janela vazia deixa passar; zero desliga; estimativa e contagem inválidas são recusadas", async () => {
    const s = await scenario();
    await settings({ global_requests_per_minute: 1, user_concurrent: 10 });
    expect((await beginReq(s.owner, s.ws, "fast", 3)).ok).toBe(true);
    expect(await beginReq(s.owner, s.ws, "fast", 1)).toMatchObject({ ok: false, reason: "provider_busy" });
    await settings({ global_requests_per_minute: 0 });
    expect((await beginReq(s.owner, s.ws, "fast", 1)).ok).toBe(true);
    await expectPgError(asUser(s.owner, (db) => db.query(`select public.ai_begin($1, 'agent', 'fast', 1, 1, 0, ${KEY})`, [s.ws])), ["22023"]);
    await expectPgError(asUser(s.owner, (db) => db.query(`select public.ai_begin($1, 'agent', 'fast', 1, 1, 21, ${KEY})`, [s.ws])), ["22023"]);
    const r = await beginReq(s.owner, s.ws, "fast", 1);
    await expectPgError(
      asUser(s.owner, (db) => db.query(`select public.ai_finish($1, $2, 'ok', 'm', 1, 1, 1, 1, null, null, null, null, null, 21, ${KEY})`, [r.id, r.token])),
      ["22023"],
    );
  });

  it("concorrência: 12 reservas simultâneas de 1 pedido com limite 8 → exatamente 8", async () => {
    const s = await scenario();
    await settings({ global_requests_per_minute: 8, user_concurrent: 20, user_per_minute: 100, user_daily_requests: 100 });
    const who: [string, string][] = [[s.owner, s.ws], [s.editor, s.ws], [s.outsider, s.other]];
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => { const [u, w] = who[i % 3]!; return beginReq(u, w, "fast", 1); }));
    expect(results.filter((r) => r.ok)).toHaveLength(8);
    expect(results.filter((r) => r.reason === "provider_busy")).toHaveLength(4);
  });

  it("versão anterior do app (sem os parâmetros novos) continua funcionando", async () => {
    const s = await scenario();
    const r = await begin(s.owner, s.ws);
    expect(r.ok).toBe(true);
    expect(await finish(s.owner, r.id!, r.token!)).toBe("finished");
    expect((await pool.query("select est_requests, requests from public.ai_requests where id = $1", [r.id])).rows[0]).toEqual({ est_requests: 1, requests: null });
  });
});
