// Transcrição (migration 43): permissões, isolamento, cache, cotas em segundos, orçamento único e exclusão.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DENIED, KEY, addMember, asUser, createUser, createWorkspaceAs, expectPgError, pool, seedServerKey, uniqueEmail } from "./helpers";

beforeAll(seedServerKey);
afterAll(async () => {
  await pool.end();
});

type R = { ok: boolean; cached?: boolean; job_id?: string; token?: string; reason?: string; transcript_id?: string | null; billed_seconds?: number; est_cost_micros?: number };

const begin = (uid: string | null, ws: string, media: string, lang = "pt", secs = 30): Promise<R> =>
  asUser(uid, async (db) => (await db.query(`select public.transcribe_begin($1, $2, $3, $4, ${KEY}) as r`, [ws, media, lang, secs])).rows[0].r, { commit: true });
const SEG = JSON.stringify([{ s: 0, e: 2.5, t: "Olá" }, { s: 2.5, e: 5, t: "mundo" }]);
// transcribe_finish (migration 44): sessão do próprio usuário + chave do servidor; o dono do job é auth.uid().
const finish = (uid: string, job: string, token: string, status = "ok", segs: string | null = SEG): Promise<R> =>
  asUser(uid, async (db) => (await db.query(`select public.transcribe_finish($1, $2, $3, $4::jsonb, 5000, 800, null, ${KEY}) as r`, [job, token, status, segs])).rows[0].r, { commit: true });

async function settings(patch: Record<string, number | boolean | null>) {
  const cols = Object.keys(patch);
  await pool.query(`update public.transcribe_settings set ${cols.map((c, i) => `${c} = $${i + 1}`).join(", ")} where id = 1`, Object.values(patch));
}
let seq = 0;
async function media(ws: string, owner: string, opts: { hasAudio?: boolean | null; durationMs?: number; status?: string } = {}) {
  seq++;
  const { rows } = await pool.query(
    `insert into public.media_assets (workspace_id, uploaded_by, name, original_filename, storage_path, mime_type, size_bytes, sha256, status, duration_ms, has_audio)
     values ($1, $2, 'v', 'v.mp4', $3, 'video/mp4', 1000, $4, 'uploaded', $5, $6) returning id`,
    [ws, owner, `${ws}/t${seq}-${Date.now()}.mp4`, String(seq % 10).repeat(64), opts.durationMs ?? 60000, opts.hasAudio ?? true],
  );
  const id = rows[0].id as string;
  for (const st of opts.status ? [opts.status] : ["processing", "ready"]) await pool.query("update public.media_assets set status = $2 where id = $1", [id, st]);
  return id;
}
async function scenario() {
  const owner = await createUser({ email: uniqueEmail("tr-o") });
  const editor = await createUser({ email: uniqueEmail("tr-e") });
  const viewer = await createUser({ email: uniqueEmail("tr-v") });
  const outsider = await createUser({ email: uniqueEmail("tr-x") });
  const ws = (await createWorkspaceAs(owner, "TR A")).id;
  const other = (await createWorkspaceAs(outsider, "TR B")).id;
  await addMember(ws, editor, "editor");
  await addMember(ws, viewer, "viewer");
  return { owner, editor, viewer, outsider, ws, other, m: await media(ws, owner), mOther: await media(other, outsider) };
}

beforeEach(async () => {
  await pool.query("delete from public.studio_transcripts");
  await pool.query("delete from public.transcribe_jobs");
  await pool.query("delete from public.ai_requests");
  await pool.query("update public.ai_settings set enabled = true, global_daily_budget_micros = 2000000 where id = 1");
  await pool.query(`update public.transcribe_settings set enabled = true, max_request_seconds = 300, user_per_minute = 50, user_concurrent = 1,
    user_daily_seconds = 600, workspace_daily_seconds = 1200, workspace_monthly_seconds = 12000, global_requests_per_minute = 1000,
    global_daily_requests = 80, global_daily_seconds = 3600, price_micros_per_hour = 40000, min_billed_seconds = 10, stale_after = interval '10 minutes',
    total_seconds_cap = 600, total_seconds_used = 0 where id = 1`);
});

describe("Transcrição — permissões e isolamento", () => {
  it("desligada por padrão na migration", async () => {
    const { rows } = await pool.query("select column_default from information_schema.columns where table_name = 'transcribe_settings' and column_name = 'enabled'");
    expect(rows[0].column_default).toBe("false");
  });

  it("anon não executa; viewer e quem é de fora recebem forbidden; mídia de outro workspace é indisponível", async () => {
    const s = await scenario();
    await expectPgError(asUser(null, (db) => db.query(`select public.transcribe_begin($1, $2, 'pt', 10, ${KEY})`, [s.ws, s.m])), DENIED);
    expect(await begin(s.viewer, s.ws, s.m)).toMatchObject({ ok: false, reason: "forbidden" });
    expect(await begin(s.outsider, s.ws, s.m)).toMatchObject({ ok: false, reason: "forbidden" });
    expect(await begin(s.editor, s.ws, s.mOther)).toMatchObject({ ok: false, reason: "media_unavailable" });
    expect((await begin(s.editor, s.ws, s.m)).ok).toBe(true);
  });

  it("entrada inválida, mídia sem áudio, não pronta, duração maior que a mídia e pedido acima do máximo", async () => {
    const s = await scenario();
    await expectPgError(begin(s.editor, s.ws, s.m, "de"), ["22023"]);
    await expectPgError(begin(s.editor, s.ws, s.m, "pt", 0), ["22023"]);
    await expectPgError(begin(s.editor, s.ws, s.m, "pt", 61.5), ["22023"]); // mídia tem 60 s
    expect(await begin(s.editor, s.ws, await media(s.ws, s.owner, { hasAudio: false }))).toMatchObject({ ok: false, reason: "no_audio" });
    expect(await begin(s.editor, s.ws, await media(s.ws, s.owner, { status: "processing" }))).toMatchObject({ ok: false, reason: "media_unavailable" });
    await settings({ max_request_seconds: 20 });
    expect(await begin(s.editor, s.ws, s.m, "pt", 30)).toMatchObject({ ok: false, reason: "too_long" });
  });

  it("desligada (global, IA ou workspace) não reserva", async () => {
    const s = await scenario();
    await settings({ enabled: false });
    expect(await begin(s.editor, s.ws, s.m)).toMatchObject({ ok: false, reason: "disabled" });
    await settings({ enabled: true });
    await pool.query("insert into public.ai_workspace_settings (workspace_id, enabled) values ($1, false)", [s.ws]);
    expect(await begin(s.editor, s.ws, s.m)).toMatchObject({ ok: false, reason: "disabled" });
  });

  it("sem escrita direta; transcrição visível só para membros; hash do token ilegível", async () => {
    const s = await scenario();
    const r = await begin(s.editor, s.ws, s.m);
    const f = await finish(s.editor, r.job_id!, r.token!);
    expect(f.ok).toBe(true);
    const see = (uid: string) => asUser(uid, async (db) => (await db.query("select id, segments from public.studio_transcripts")).rows);
    expect((await see(s.viewer)).length).toBe(1);
    expect(await see(s.outsider)).toEqual([]);
    await expectPgError(asUser(s.owner, (db) => db.query("insert into public.studio_transcripts (workspace_id, media_id, media_sha256, language, model, engine_version, duration_ms, segments) values ($1, $2, $3, 'pt', 'x', 1, 1, '[]')", [s.ws, s.m, "a".repeat(64)])), DENIED);
    await expectPgError(asUser(s.owner, (db) => db.query("update public.studio_transcripts set segments = '[]'")), DENIED);
    await expectPgError(asUser(s.owner, (db) => db.query("delete from public.studio_transcripts")), DENIED);
    await expectPgError(asUser(s.editor, (db) => db.query("select finish_token_hash from public.transcribe_jobs")), DENIED);
    await expectPgError(asUser(s.owner, (db) => db.query("select * from public.transcribe_settings")), DENIED);
    // pedidos: o próprio usuário e o admin veem; viewer não vê o do editor
    const jobs = (uid: string) => asUser(uid, async (db) => (await db.query("select id from public.transcribe_jobs")).rowCount);
    expect(await jobs(s.editor)).toBe(1);
    expect(await jobs(s.owner)).toBe(1);
    expect(await jobs(s.viewer)).toBe(0);
  });

  it("fechamento exige o mesmo usuário e o token, uma vez só", async () => {
    const s = await scenario();
    const r = await begin(s.editor, s.ws, s.m);
    expect(await finish(s.editor, r.job_id!, "errado")).toMatchObject({ ok: false, reason: "invalid_job" });
    expect(await finish(s.owner, r.job_id!, r.token!)).toMatchObject({ ok: false, reason: "invalid_job" });
    expect((await finish(s.editor, r.job_id!, r.token!)).ok).toBe(true);
    expect(await finish(s.editor, r.job_id!, r.token!)).toMatchObject({ ok: false, reason: "invalid_job" });
  });

  it("usuário não grava no cache chamando a RPC: fechamento exige a chave do servidor e o dono do job (migration 44)", async () => {
    const s = await scenario();
    const r = await begin(s.editor, s.ws, s.m);
    // sem a chave (o que um usuário tem pela API REST): recusado
    await expectPgError(
      asUser(s.editor, (db) => db.query("select public.transcribe_finish($1, $2, 'ok', $3::jsonb, 5000, 800, null)", [r.job_id, r.token, SEG])),
      DENIED,
    );
    await expectPgError(
      asUser(s.editor, (db) => db.query("select public.transcribe_finish($1, $2, 'ok', $3::jsonb, 5000, 800, null, p_server_key => 'chave-errada-chave-errada-chave-errada')", [r.job_id, r.token, SEG])),
      DENIED,
    );
    await expectPgError(asUser(null, (db) => db.query(`select public.transcribe_finish($1, $2, 'ok', $3::jsonb, 5000, 800, null, ${KEY})`, [r.job_id, r.token, SEG])), DENIED);
    // com a chave, mas outro membro tentando fechar o job do editor: o dono é auth.uid(), não um parâmetro
    expect((await finish(s.owner, r.job_id!, r.token!)).ok).toBe(false);
    expect(Number((await pool.query("select count(*) from public.studio_transcripts")).rows[0].count)).toBe(0);
    const priv = await pool.query(
      `select n.nspname, p.proname, r.rolname, has_function_privilege(r.rolname, p.oid, 'execute') as can
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         cross join (values ('anon'), ('authenticated'), ('service_role')) r(rolname)
        where p.proname in ('transcribe_begin', 'transcribe_finish') order by 1, 2, 3`,
    );
    // app.* (lógica interna): ninguém executa direto; public.* (wrappers com chave): só authenticated
    expect(priv.rows.map((x) => `${x.nspname}.${x.proname}:${x.rolname}=${x.can}`)).toEqual([
      "app.transcribe_begin:anon=false", "app.transcribe_begin:authenticated=false", "app.transcribe_begin:service_role=false",
      "app.transcribe_finish:anon=false", "app.transcribe_finish:authenticated=false", "app.transcribe_finish:service_role=false",
      "public.transcribe_begin:anon=false", "public.transcribe_begin:authenticated=true", "public.transcribe_begin:service_role=false",
      "public.transcribe_finish:anon=false", "public.transcribe_finish:authenticated=true", "public.transcribe_finish:service_role=false",
    ]);
  });
});

describe("Transcrição — cache", () => {
  it("mesma mídia/versão/idioma devolve o cache sem novo pedido; outro idioma e nova versão do arquivo pedem de novo", async () => {
    const s = await scenario();
    const r = await begin(s.editor, s.ws, s.m);
    const f = await finish(s.editor, r.job_id!, r.token!);
    expect(await begin(s.owner, s.ws, s.m)).toEqual({ ok: true, cached: true, transcript_id: f.transcript_id });
    expect((await begin(s.owner, s.ws, s.m, "en")).cached).toBe(false);
    await pool.query("update public.transcribe_jobs set status = 'ok'"); // libera a concorrência do owner
    await pool.query("update public.media_assets set sha256 = $2 where id = $1", [s.m, "f".repeat(64)]);
    expect((await begin(s.editor, s.ws, s.m)).cached).toBe(false);
    expect(Number((await pool.query("select count(*) from public.transcribe_jobs")).rows[0].count)).toBe(3);
  });

  it("falha do provedor não grava transcrição, mas registra custo (o áudio foi enviado)", async () => {
    const s = await scenario();
    const r = await begin(s.editor, s.ws, s.m, "pt", 30);
    expect(await finish(s.editor, r.job_id!, r.token!, "error", null)).toMatchObject({ ok: true, transcript_id: null });
    expect(Number((await pool.query("select count(*) from public.studio_transcripts")).rows[0].count)).toBe(0);
    const { rows } = await pool.query("select status, cost_micros from public.transcribe_jobs where id = $1", [r.job_id]);
    expect(rows[0].status).toBe("error");
    expect(Number(rows[0].cost_micros)).toBe(334); // 30 s × US$0,04/h = 333,3 micros → 334
  });
});

describe("Transcrição — limites e custo", () => {
  it("mínimo cobrado de 10 s e custo estimado", async () => {
    const s = await scenario();
    expect(await begin(s.editor, s.ws, s.m, "pt", 3)).toMatchObject({ ok: true, billed_seconds: 10, est_cost_micros: 112 });
  });

  it("concorrência por usuário e pedidos presos expiram", async () => {
    const s = await scenario();
    const a = await begin(s.editor, s.ws, s.m);
    expect(await begin(s.editor, s.ws, s.m, "en")).toMatchObject({ ok: false, reason: "busy" });
    await pool.query("update public.transcribe_jobs set created_at = now() - interval '11 minutes' where id = $1", [a.job_id]);
    expect((await begin(s.editor, s.ws, s.m, "en")).ok).toBe(true);
    expect((await pool.query("select status from public.transcribe_jobs where id = $1", [a.job_id])).rows[0].status).toBe("timeout");
  });

  it("segundos por usuário/dia: erros não gastam; outro usuário não é afetado", async () => {
    const s = await scenario();
    await settings({ user_daily_seconds: 60, user_concurrent: 10 });
    const e = await begin(s.editor, s.ws, s.m, "pt", 50);
    await finish(s.editor, e.job_id!, e.token!, "error", null);
    const a = await begin(s.editor, s.ws, s.m, "pt", 50);
    expect(a.ok).toBe(true);
    expect(await begin(s.editor, s.ws, s.m, "en", 20)).toMatchObject({ ok: false, reason: "user_daily_limit" });
    expect((await begin(s.owner, s.ws, s.m, "en", 20)).ok).toBe(true);
  });

  it("segundos por workspace/dia, com teto do workspace menor que o global; outro workspace não é afetado", async () => {
    const s = await scenario();
    await settings({ user_concurrent: 10 });
    await pool.query("insert into public.ai_workspace_settings (workspace_id, transcribe_daily_seconds_cap) values ($1, 40)", [s.ws]);
    expect((await begin(s.editor, s.ws, s.m, "pt", 30)).ok).toBe(true);
    expect(await begin(s.owner, s.ws, s.m, "en", 20)).toMatchObject({ ok: false, reason: "workspace_daily_limit", limit: 40 });
    expect((await begin(s.outsider, s.other, s.mOther, "pt", 30)).ok).toBe(true);
  });

  it("limite global de segundos e de pedidos por dia", async () => {
    const s = await scenario();
    await settings({ user_concurrent: 10, global_daily_seconds: 50 });
    expect((await begin(s.editor, s.ws, s.m, "pt", 40)).ok).toBe(true);
    expect(await begin(s.outsider, s.other, s.mOther, "pt", 20)).toMatchObject({ ok: false, reason: "global_limit" });
    await settings({ global_daily_seconds: 3600, global_daily_requests: 1 });
    expect(await begin(s.outsider, s.other, s.mOther, "pt", 20)).toMatchObject({ ok: false, reason: "global_limit" });
  });

  it("teto ACUMULADO do ambiente (600 s padrão): soma todos os usuários/workspaces/dias, não devolve em erro nem ao apagar dados", async () => {
    const { rows } = await pool.query("select column_default from information_schema.columns where table_name = 'transcribe_settings' and column_name = 'total_seconds_cap'");
    expect(rows[0].column_default).toBe("600");
    const s = await scenario();
    await settings({ user_concurrent: 10, total_seconds_cap: 100 });
    const e = await begin(s.editor, s.ws, s.m, "pt", 40);
    await finish(s.editor, e.job_id!, e.token!, "error", null); // erro: o provedor pode ter cobrado — não devolve
    const a = await begin(s.outsider, s.other, s.mOther, "pt", 40);
    await finish(s.outsider, a.job_id!, a.token!);
    expect(await begin(s.owner, s.ws, s.m, "en", 30)).toMatchObject({ ok: false, reason: "total_limit", limit: 100, used: 80 });
    expect(await begin(s.outsider, s.other, s.mOther, "pt", 30)).toMatchObject({ ok: true, cached: true }); // cache: grátis
    await pool.query("delete from public.workspaces where id = $1", [s.other]); // apagar dados não libera cota
    expect(Number((await pool.query("select total_seconds_used from public.transcribe_settings")).rows[0].total_seconds_used)).toBe(80);
    expect((await begin(s.owner, s.ws, s.m, "en", 20)).ok).toBe(true); // 80 + 20 = 100 (no limite)
    expect(await begin(s.owner, s.ws, s.m, "es", 3)).toMatchObject({ ok: false, reason: "total_limit" }); // mínimo cobrado 10 s
    await settings({ total_seconds_cap: null });
    expect((await begin(s.owner, s.ws, s.m, "es", 3)).ok).toBe(true);
    const u = await asUser(s.owner, async (db) => (await db.query("select public.transcribe_usage($1) as r", [s.ws])).rows[0].r);
    expect(u).toMatchObject({ total_seconds_cap: null, total_seconds_used: 110 });
  });

  it("teto acumulado sob concorrência: pedidos simultâneos não ultrapassam", async () => {
    const users = await Promise.all(Array.from({ length: 6 }, (_, i) => createUser({ email: uniqueEmail(`tr-c${i}`) })));
    const wss = await Promise.all(users.map((u, i) => createWorkspaceAs(u, `TR C${i}`)));
    const ms = await Promise.all(users.map((u, i) => media(wss[i]!.id, u)));
    await settings({ total_seconds_cap: 100 });
    const rs = await Promise.all(users.map((u, i) => begin(u, wss[i]!.id, ms[i]!, "pt", 30)));
    expect(rs.filter((r) => r.ok).length).toBe(3);
    expect(rs.filter((r) => r.reason === "total_limit").length).toBe(3);
    expect(Number((await pool.query("select total_seconds_used from public.transcribe_settings")).rows[0].total_seconds_used)).toBe(90);
  });

  it("orçamento diário único da IA: chamadas de texto + transcrições", async () => {
    const s = await scenario();
    await pool.query("update public.ai_settings set global_daily_budget_micros = 500 where id = 1");
    await pool.query(
      "insert into public.ai_requests (workspace_id, user_id, feature, tier, status, cost_micros, finish_token_hash) values ($1, $2, 'caption', 'fast', 'ok', 300, 'x')",
      [s.ws, s.owner],
    );
    expect(await begin(s.editor, s.ws, s.m, "pt", 30)).toMatchObject({ ok: false, reason: "budget_exhausted" }); // 300 + 334 > 500
    expect((await begin(s.editor, s.ws, s.m, "pt", 10)).ok).toBe(true); // 300 + 112
  });
});

describe("Transcrição — exclusão", () => {
  it("mídia na lixeira apaga a transcrição; exclusão definitiva da mídia e do workspace cascateiam", async () => {
    const s = await scenario();
    const count = async () => Number((await pool.query("select count(*) from public.studio_transcripts")).rows[0].count);
    let r = await begin(s.editor, s.ws, s.m);
    await finish(s.editor, r.job_id!, r.token!);
    expect(await count()).toBe(1);
    await pool.query("update public.media_assets set deleted_at = now() where id = $1", [s.m]);
    expect(await count()).toBe(0);
    const m2 = await media(s.ws, s.owner);
    r = await begin(s.editor, s.ws, m2);
    await finish(s.editor, r.job_id!, r.token!);
    await pool.query("delete from public.media_assets where id = $1", [m2]);
    expect(await count()).toBe(0);
    expect((await pool.query("select media_id from public.transcribe_jobs where id = $1", [r.job_id])).rows[0].media_id).toBeNull();
    const m3 = await media(s.ws, s.owner);
    r = await begin(s.editor, s.ws, m3);
    await finish(s.editor, r.job_id!, r.token!);
    await pool.query("delete from public.workspaces where id = $1", [s.ws]);
    expect(await count()).toBe(0);
    expect(Number((await pool.query("select count(*) from public.transcribe_jobs where workspace_id = $1", [s.ws])).rows[0].count)).toBe(0);
  });

  it("transcrição de mídia na lixeira não é servida pelo cache nem gravada", async () => {
    const s = await scenario();
    const r = await begin(s.editor, s.ws, s.m);
    await pool.query("update public.media_assets set deleted_at = now() where id = $1", [s.m]);
    expect(await finish(s.editor, r.job_id!, r.token!)).toMatchObject({ ok: false, reason: "media_unavailable" });
    expect(await begin(s.editor, s.ws, s.m)).toMatchObject({ ok: false, reason: "media_unavailable" });
  });
});

describe("Transcrição — idioma detectado automaticamente (mig 60)", () => {
  const setLang = (uid: string, job: string, lang: string, key = KEY): Promise<boolean> =>
    asUser(uid, async (db) => (await db.query(`select public.transcribe_set_detected_language($1, $2, ${key}) as r`, [job, lang])).rows[0].r, { commit: true });

  it("'auto' é aceito, gera cache próprio (separado do 'pt') e reaproveita sem nova cobrança", async () => {
    const s = await scenario();
    const r = await begin(s.editor, s.ws, s.m, "auto");
    expect(r.ok).toBe(true);
    expect((await finish(s.editor, r.job_id!, r.token!)).ok).toBe(true);
    expect(await begin(s.editor, s.ws, s.m, "auto")).toMatchObject({ ok: true, cached: true });
    expect((await begin(s.editor, s.ws, s.m, "pt")).cached).toBeFalsy(); // outro cache
    await expectPgError(begin(s.editor, s.ws, s.m, "ko"), ["22023"]); // só pt/en/es/auto
  });

  it("idioma detectado: só com a chave do servidor, só no job do próprio usuário, só uma vez e só em 'auto'", async () => {
    const s = await scenario();
    const r = await begin(s.editor, s.ws, s.m, "auto");
    await finish(s.editor, r.job_id!, r.token!);
    await expectPgError(setLang(s.editor, r.job_id!, "ko", "null"), DENIED);
    await expectPgError(setLang(s.editor, r.job_id!, "ko; drop"), ["22023"]);
    expect(await setLang(s.owner, r.job_id!, "ko")).toBe(false); // job de outra pessoa
    expect(await setLang(s.editor, r.job_id!, "ko")).toBe(true);
    expect(await setLang(s.editor, r.job_id!, "ja")).toBe(false); // não sobrescreve
    const { rows } = await pool.query("select detected_language from public.studio_transcripts where job_id = $1", [r.job_id]);
    expect(rows[0].detected_language).toBe("ko");
    const p = await begin(s.editor, s.ws, s.m, "pt");
    await finish(s.editor, p.job_id!, p.token!);
    expect(await setLang(s.editor, p.job_id!, "pt")).toBe(false); // cache com idioma escolhido não recebe detecção
    await expectPgError(asUser(null, (db) => db.query(`select public.transcribe_set_detected_language($1, 'ko', ${KEY})`, [r.job_id])), DENIED);
  });
});
