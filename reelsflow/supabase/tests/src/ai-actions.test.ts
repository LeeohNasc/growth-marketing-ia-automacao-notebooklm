// Zellon Assistant (migration 37): ações preparadas pela IA só executam com confirmação vinculada do próprio usuário.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DENIED, KEY, addMember, asUser, createUser, createWorkspaceAs, expectPgError, pool, seedServerKey, uniqueEmail } from "./helpers";

beforeAll(seedServerKey);
afterAll(async () => {
  await pool.end();
});

type Prep = { ok: boolean; id?: string; hash?: string; reason?: string; level?: string };
type Claim = { ok: boolean; reason?: string; replay?: boolean; status?: string; kind?: string; params?: Record<string, unknown>; result?: unknown };

const prepare = (uid: string, ws: string, kind: string, level: string, params: object = { a: 1 }): Promise<Prep> =>
  asUser(
    uid,
    async (db) =>
      (await db.query("select public.ai_action_prepare($1, $2, $3, $4::jsonb, $5::jsonb) as r", [ws, kind, level, JSON.stringify(params), JSON.stringify({ title: "t" })])).rows[0].r,
    { commit: true },
  );
const claim = (uid: string, id: string, hash: string, confirm: string | null = null): Promise<Claim> =>
  asUser(uid, async (db) => (await db.query("select public.ai_action_claim($1, $2, $3) as r", [id, hash, confirm])).rows[0].r, { commit: true });
const finish = (uid: string, id: string, ok = true) =>
  asUser(uid, async (db) => (await db.query("select public.ai_action_finish($1, $2, $3::jsonb) as r", [id, ok, JSON.stringify({ message: "feito" })])).rows[0].r as string, {
    commit: true,
  });

async function scenario() {
  const owner = await createUser({ email: uniqueEmail("act-owner") });
  const admin = await createUser({ email: uniqueEmail("act-admin") });
  const editor = await createUser({ email: uniqueEmail("act-editor") });
  const viewer = await createUser({ email: uniqueEmail("act-viewer") });
  const outsider = await createUser({ email: uniqueEmail("act-out") });
  const ws = await createWorkspaceAs(owner, "Ações A");
  await createWorkspaceAs(outsider, "Ações B");
  await addMember(ws.id, admin, "admin");
  await addMember(ws.id, editor, "editor");
  await addMember(ws.id, viewer, "viewer");
  return { owner, admin, editor, viewer, outsider, ws: ws.id };
}

describe("Assistente — preparar ações", () => {
  it("anon é negado; viewer e quem é de fora recebem forbidden; editor prepara nível B", async () => {
    const s = await scenario();
    await expectPgError(asUser(null, (db) => db.query("select public.ai_action_prepare($1, 'update_captions', 'B', '{}', '{}')", [s.ws])), DENIED);
    expect(await prepare(s.viewer, s.ws, "update_captions", "B")).toMatchObject({ ok: false, reason: "forbidden" });
    expect(await prepare(s.outsider, s.ws, "update_captions", "B")).toMatchObject({ ok: false, reason: "forbidden" });
    const p = await prepare(s.editor, s.ws, "update_captions", "B");
    expect(p.ok).toBe(true);
    expect(p.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("nível mínimo é imposto pelo banco: tipo sensível não aceita nível B; tipo desconhecido é recusado", async () => {
    const s = await scenario();
    await expectPgError(asUser(s.owner, (db) => db.query("select public.ai_action_prepare($1, 'cancel_jobs', 'B', '{}', '{}')", [s.ws])), ["22023"]);
    await expectPgError(asUser(s.owner, (db) => db.query("select public.ai_action_prepare($1, 'drop_database', 'C', '{}', '{}')", [s.ws])), ["22023"]);
    // tipo B pode ser elevado a C (ex.: reagendar algo já agendado)
    expect((await prepare(s.admin, s.ws, "reschedule", "C")).ok).toBe(true);
  });

  it("nível C exige admin já na preparação", async () => {
    const s = await scenario();
    expect(await prepare(s.editor, s.ws, "schedule_campaign", "C")).toMatchObject({ ok: false, reason: "forbidden" });
    expect((await prepare(s.admin, s.ws, "schedule_campaign", "C")).ok).toBe(true);
  });

  it("no máximo 10 ações pendentes por usuário", async () => {
    const s = await scenario();
    for (let i = 0; i < 10; i++) expect((await prepare(s.editor, s.ws, "update_captions", "B", { i })).ok).toBe(true);
    expect(await prepare(s.editor, s.ws, "update_captions", "B")).toMatchObject({ ok: false, reason: "too_many_pending" });
  });
});

describe("Assistente — confirmar e executar", () => {
  it("confirmação vinculada: outro usuário não encontra; hash errado é recusado; dono confirma e recebe os parâmetros gravados", async () => {
    const s = await scenario();
    const p = await prepare(s.editor, s.ws, "update_captions", "B", { updates: [{ job: "x", caption: "nova" }] });
    expect(await claim(s.owner, p.id!, p.hash!)).toMatchObject({ ok: false, reason: "not_found" });
    expect(await claim(s.editor, p.id!, "0".repeat(64))).toMatchObject({ ok: false, reason: "mismatch" });
    const c = await claim(s.editor, p.id!, p.hash!);
    expect(c).toMatchObject({ ok: true, replay: false, kind: "update_captions" });
    expect(c.params).toEqual({ updates: [{ job: "x", caption: "nova" }] });
  });

  it("idempotência: em execução recusa segunda confirmação; depois de concluída devolve o mesmo resultado sem reexecutar", async () => {
    const s = await scenario();
    const p = await prepare(s.editor, s.ws, "update_captions", "B");
    expect((await claim(s.editor, p.id!, p.hash!)).ok).toBe(true);
    expect(await claim(s.editor, p.id!, p.hash!)).toMatchObject({ ok: false, reason: "in_progress" });
    expect(await finish(s.editor, p.id!)).toBe("finished");
    expect(await finish(s.editor, p.id!)).toBe("not_found");
    expect(await claim(s.editor, p.id!, p.hash!)).toMatchObject({ ok: true, replay: true, status: "done", result: { message: "feito" } });
  });

  it("nível C: exige o texto CONFIRMAR e papel admin no momento da confirmação", async () => {
    const s = await scenario();
    const p = await prepare(s.admin, s.ws, "cancel_jobs", "C");
    expect(await claim(s.admin, p.id!, p.hash!)).toMatchObject({ ok: false, reason: "confirmation_required" });
    expect(await claim(s.admin, p.id!, p.hash!, "confirmar")).toMatchObject({ ok: false, reason: "confirmation_required" });
    // rebaixado a editor depois de preparar: não executa
    await pool.query("update public.workspace_members set role = 'editor' where workspace_id = $1 and user_id = $2", [s.ws, s.admin]);
    expect(await claim(s.admin, p.id!, p.hash!, "CONFIRMAR")).toMatchObject({ ok: false, reason: "forbidden" });
    await pool.query("update public.workspace_members set role = 'admin' where workspace_id = $1 and user_id = $2", [s.ws, s.admin]);
    expect(await claim(s.admin, p.id!, p.hash!, "CONFIRMAR")).toMatchObject({ ok: true, kind: "cancel_jobs" });
  });

  it("expirada e cancelada não executam", async () => {
    const s = await scenario();
    const a = await prepare(s.editor, s.ws, "update_captions", "B");
    await pool.query("update public.ai_actions set expires_at = now() - interval '1 second' where id = $1", [a.id]);
    expect(await claim(s.editor, a.id!, a.hash!)).toMatchObject({ ok: false, reason: "expired" });
    const b = await prepare(s.editor, s.ws, "update_captions", "B");
    expect(await asUser(s.editor, async (db) => (await db.query("select public.ai_action_cancel($1) as r", [b.id])).rows[0].r, { commit: true })).toBe("cancelled");
    expect(await claim(s.editor, b.id!, b.hash!)).toMatchObject({ ok: false, reason: "cancelled" });
  });

  it("membro removido do workspace não confirma", async () => {
    const s = await scenario();
    const p = await prepare(s.editor, s.ws, "update_captions", "B");
    await pool.query("delete from public.workspace_members where workspace_id = $1 and user_id = $2", [s.ws, s.editor]);
    expect(await claim(s.editor, p.id!, p.hash!)).toMatchObject({ ok: false, reason: "forbidden" });
  });

  it("confirmações simultâneas da mesma ação: só uma executa", async () => {
    const s = await scenario();
    const p = await prepare(s.editor, s.ws, "update_captions", "B");
    const rs = await Promise.all(Array.from({ length: 6 }, () => claim(s.editor, p.id!, p.hash!)));
    expect(rs.filter((r) => r.ok && r.replay === false)).toHaveLength(1);
    expect(rs.filter((r) => r.reason === "in_progress")).toHaveLength(5);
  });
});

describe("Assistente — visibilidade, auditoria e registro de uso", () => {
  it("cada um vê só as próprias ações; sem escrita direta; auditoria registrada", async () => {
    const s = await scenario();
    const p = await prepare(s.editor, s.ws, "update_captions", "B");
    const mine = (uid: string) => asUser(uid, async (db) => (await db.query("select id from public.ai_actions")).rows.map((r) => r.id as string));
    expect(await mine(s.editor)).toContain(p.id);
    expect(await mine(s.owner)).not.toContain(p.id);
    expect(await mine(s.outsider)).not.toContain(p.id);
    await expectPgError(asUser(s.editor, (db) => db.query("update public.ai_actions set status = 'done' where id = $1", [p.id])), DENIED);
    await expectPgError(
      asUser(s.editor, (db) => db.query("insert into public.ai_actions (workspace_id, user_id, kind, level, params, params_hash, summary) values ($1, $2, 'update_captions', 'B', '{}', 'x', '{}')", [s.ws, s.editor])),
      DENIED,
    );
    const { rows } = await pool.query("select action from public.audit_logs where entity = 'ai_action' and entity_id = $1", [p.id]);
    expect(rows.map((r) => r.action)).toContain("ai.action.prepared");
  });

  it("ai_begin aceita a função 'agent' do assistente; limpeza geral só para service_role", async () => {
    const s = await scenario();
    const r = await asUser(s.editor, async (db) => (await db.query(`select public.ai_begin($1, 'agent', 'fast', 100, ${KEY}) as r`, [s.ws])).rows[0].r, { commit: true });
    expect(r.ok).toBe(true);
    // Leitor pode consultar pelo assistente ('agent'), mas não usar as demais funções de IA.
    const rv = await asUser(s.viewer, async (db) => (await db.query(`select public.ai_begin($1, 'agent', 'fast', 100, ${KEY}) as r`, [s.ws])).rows[0].r, { commit: true });
    expect(rv.ok).toBe(true);
    const rc = await asUser(s.viewer, async (db) => (await db.query(`select public.ai_begin($1, 'caption', 'fast', 100, ${KEY}) as r`, [s.ws])).rows[0].r);
    expect(rc).toMatchObject({ ok: false, reason: "forbidden" });
    const ro = await asUser(s.outsider, async (db) => (await db.query(`select public.ai_begin($1, 'agent', 'fast', 100, ${KEY}) as r`, [s.ws])).rows[0].r);
    expect(ro).toMatchObject({ ok: false, reason: "forbidden" });
    await expectPgError(asUser(s.editor, (db) => db.query("select app.ai_purge()")), DENIED);
    await pool.query("delete from public.ai_requests");
  });
});
