// Migration 50 · importação por provedor externo (Apify): chave do servidor, papéis, isolamento, orçamento
// por workspace e global, idempotência por vídeo, estado monotônico, ligação com a importação de mídia.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DENIED, TEST_SERVER_KEY, addMember, asUser, createUser, createWorkspaceAs, expectPgError, pool, seedServerKey, uniqueEmail } from "./helpers";

afterAll(async () => { await pool.end(); });

type P = { id: string; status: string; max_cost_usd: string; cost_usd: string; run_id: string | null; media_asset_id: string | null; error_code: string | null; file_url?: string | null };
const K = TEST_SERVER_KEY;
const call = <T>(uid: string, sql: string, args: unknown[]): Promise<T[]> => asUser(uid, async (db) => (await db.query(sql, args)).rows as T[], { commit: true });
const begin = async (uid: string, ws: string, vid: string, max = 1, key: string | null = K) =>
  (await call<P>(uid, "select (public.provider_import_begin($1, 'youtube', $2, $3, $4, $5)).*", [ws, vid, `https://www.youtube.com/watch?v=${vid}`, max, key]))[0]!;
const setRun = async (uid: string, id: string, run: string) => (await call<{ r: string }>(uid, "select public.provider_import_set_run($1, $2, $3) r", [id, run, K]))[0]!.r;
let VID = "";
const sync = async (uid: string, run: string, st: string, cost: number | null, file: string | null, err: string | null = null, key = K, v: string | null = null) =>
  (await call<{ r: string }>(uid, "select public.provider_import_sync($1, $2, $3, $4, $5, $6, $7) r", [run, st, cost, file, err, v ?? VID, key]))[0]!.r;
const row = async (id: string): Promise<P> => (await pool.query("select * from public.provider_imports where id = $1", [id])).rows[0];
const budget = (ws: string, usd: number) => pool.query(
  "insert into app.provider_workspace_budgets (workspace_id, monthly_usd) values ($1, $2) on conflict (workspace_id) do update set monthly_usd = excluded.monthly_usd", [ws, usd]);
const vid = () => Math.random().toString(36).slice(2, 13).padEnd(11, "x");
const run = () => `R${Math.random().toString(36).slice(2, 14)}`;

let owner: string, editor: string, viewer: string, other: string, ws: string, wsB: string;
beforeAll(async () => {
  await seedServerKey();
  await pool.query("update app.provider_settings set global_monthly_usd = 1000");
  owner = await createUser({ email: uniqueEmail("prov-owner") });
  editor = await createUser({ email: uniqueEmail("prov-editor") });
  viewer = await createUser({ email: uniqueEmail("prov-viewer") });
  other = await createUser({ email: uniqueEmail("prov-other") });
  ws = (await createWorkspaceAs(owner, "Prov A")).id;
  wsB = (await createWorkspaceAs(other, "Prov B")).id;
  await addMember(ws, editor, "editor");
  await addMember(ws, viewer, "viewer");
  await budget(ws, 10);
  await budget(wsB, 10);
});

describe("migration 50 · provider_imports", () => {
  it("sem chave do servidor, viewer ou outro workspace: negado; entrada validada", async () => {
    await expectPgError(begin(editor, ws, vid(), 1, null), DENIED);
    await expectPgError(begin(editor, ws, vid(), 1, "x".repeat(40)), DENIED);
    await expectPgError(begin(viewer, ws, vid()), DENIED);
    await expectPgError(begin(other, ws, vid()), DENIED);
    await expectPgError(call(editor, "select public.provider_import_begin($1, 'youtube', 'curto', 'https://x', 1, $2)", [ws, K]), ["22023"]);
    await expectPgError(call(editor, "select public.provider_import_begin($1, 'vimeo', $2, 'https://x', 1, $3)", [ws, vid(), K]), ["22023"]);
    // escrita direta e leitura do link do arquivo negadas
    await expectPgError(asUser(editor, (db) => db.query("insert into public.provider_imports (workspace_id, source, video_id, source_url, max_cost_usd) values ($1, 'youtube', 'abcdefghijk', 'https://x', 1)", [ws])), DENIED);
    await expectPgError(asUser(editor, (db) => db.query("select file_url from public.provider_imports")), DENIED);
  });

  it("orçamento: sem teto aprovado não roda; teto por workspace e global limitam o custo máximo da execução", async () => {
    const wsZ = (await createWorkspaceAs(owner, "Prov Z")).id; // sem teto aprovado → 0
    await expect(begin(owner, wsZ, vid())).rejects.toMatchObject({ message: expect.stringMatching(/budget/) });
    await budget(wsZ, 0.5);
    const a = await begin(owner, wsZ, vid(), 2);
    expect(Number(a.max_cost_usd)).toBe(0.5); // limitado ao que resta no mês do workspace
    await expect(begin(owner, wsZ, vid())).rejects.toMatchObject({ message: expect.stringMatching(/budget/) }); // reservado
    await call(owner, "select public.provider_import_cancel($1)", [a.id]);
    // cancelado antes de rodar: custo 0, teto liberado
    expect(Number((await begin(owner, wsZ, vid(), 0.3)).max_cost_usd)).toBe(0.3);
    await pool.query("update app.provider_settings set global_monthly_usd = 0");
    await expect(begin(owner, ws, vid())).rejects.toMatchObject({ message: expect.stringMatching(/budget/) }); // teto global
    await pool.query("update app.provider_settings set global_monthly_usd = 1000");
  });

  it("idempotência: mesmo vídeo em andamento devolve o mesmo pedido; máx. 2 ativos", async () => {
    const v = vid();
    const a = await begin(editor, ws, v);
    expect((await begin(owner, ws, v)).id).toBe(a.id);
    const b = await begin(editor, ws, vid());
    await expect(begin(editor, ws, vid())).rejects.toMatchObject({ message: expect.stringMatching(/too many active/) });
    for (const x of [a, b]) await call(editor, "select public.provider_import_cancel($1)", [x.id]);
  });

  it("vídeo errado devolvido pelo provedor → falha 'wrong_video' (nada é importado)", async () => {
    const p = await begin(editor, ws, vid());
    const r = run();
    await setRun(editor, p.id, r);
    expect(await sync(editor, r, "succeeded", 0.1, "https://f/x.mp4", null, K, "outroVideo1")).toBe("failed");
    expect(await row(p.id)).toMatchObject({ status: "failed", error_code: "wrong_video", file_url: null });
    // sem sessão (webhook): a chave autoriza; sem chave, negado
    const anon = (key: string) => asUser(null, async (db) => (await db.query("select public.provider_import_sync($1, 'running', 0, null, null, null, $2) r", [r, key])).rows[0].r);
    expect(await anon(K)).toBe("failed");
    await expectPgError(anon("z".repeat(40)), DENIED);
  });

  it("fluxo: execução → sucesso (relido do provedor) → transferência → concluído com a mídia da importação ligada", async () => {
    VID = vid();
    const p = await begin(editor, ws, VID);
    const r = run();
    await expectPgError(setRun(owner, p.id, r), DENIED); // só quem pediu
    expect(await setRun(editor, p.id, r)).toBe("running");
    expect(await sync(viewer, r, "running", 0.01, null)).toBe("running"); // a chave é o que autoriza a sincronização
    await expectPgError(sync(editor, r, "succeeded", 0.1, "https://f/x.mp4", null, "y".repeat(40)), DENIED);
    await expectPgError(sync(editor, r, "succeeded", 0.1, "http://f/x.mp4"), ["22023"]);
    expect(await sync(editor, r, "succeeded", 0.12, "https://api.apify.com/v2/key-value-stores/a/records/b")).toBe("succeeded");
    expect(await sync(editor, r, "failed", 0.05, null, "late")).toBe("succeeded"); // monotônico; custo nunca diminui
    expect(Number((await row(p.id)).cost_usd)).toBe(0.12);
    expect(await sync(editor, "Rdesconhecido", "running", 0, null)).toBe("unknown");
    const file = (await call<{ f: string }>(editor, "select public.provider_import_file($1, $2) f", [p.id, K]))[0]!.f;
    expect(file).toMatch(/^https:\/\/api\.apify\.com/);
    await expectPgError(call(owner, "select public.provider_import_file($1, $2)", [p.id, K]), DENIED);
    // importação de mídia de outro usuário/workspace não pode ser ligada
    const foreign = (await call<{ id: string }>(other, "select (public.begin_media_import($1, 'direct', 'https://x.com/f.mp4')).id", [wsB]))[0]!.id;
    await expectPgError(call(editor, "select public.provider_import_link($1, $2, $3)", [p.id, foreign, K]), DENIED);
    const mi = (await call<{ id: string }>(editor, "select (public.begin_media_import($1, 'direct', $2)).id", [ws, file]))[0]!.id;
    expect((await call<{ r: string }>(editor, "select public.provider_import_link($1, $2, $3) r", [p.id, mi, K]))[0]!.r).toBe("importing");
    expect((await call<{ r: string }>(editor, "select public.provider_import_finish($1, $2) r", [p.id, K]))[0]!.r).toBe("importing");
    const m = (await pool.query(
      `insert into public.media_assets (workspace_id, uploaded_by, name, original_filename, storage_path, mime_type, size_bytes, sha256, status)
       values ($1, $2, 'v', 'v.mp4', $3, 'video/mp4', 1000, $4, 'uploaded') returning id`, [ws, editor, `${ws}/${crypto.randomUUID()}/original.mp4`, "e".repeat(64)])).rows[0].id;
    await pool.query("update public.media_imports set status = 'done', media_asset_id = $2 where id = $1", [mi, m]);
    expect((await call<{ r: string }>(editor, "select public.provider_import_finish($1, $2) r", [p.id, K]))[0]!.r).toBe("done");
    const done = (await pool.query("select status, media_asset_id, file_url from public.provider_imports where id = $1", [p.id])).rows[0];
    expect(done).toMatchObject({ status: "done", media_asset_id: m, file_url: null }); // link do provedor apagado
    // pedir o mesmo vídeo de novo reaproveita (sem nova execução, sem custo)
    expect((await begin(editor, ws, VID)).id).toBe(p.id);
  });

  it("isolamento e cancelamento: outro workspace não vê nem cancela; cancelar devolve o run para abortar", async () => {
    VID = vid();
    const p = await begin(editor, ws, VID);
    const r = run();
    await setRun(editor, p.id, r);
    const seen = (uid: string) => asUser(uid, async (db) => (await db.query("select count(*)::int n from public.provider_imports where id = $1", [p.id])).rows[0].n);
    expect(await seen(viewer)).toBe(1);
    expect(await seen(other)).toBe(0);
    await expectPgError(call(other, "select public.provider_import_cancel($1)", [p.id]), DENIED);
    await expectPgError(call(viewer, "select public.provider_import_cancel($1)", [p.id]), DENIED);
    expect((await call<{ r: string }>(owner, "select public.provider_import_cancel($1) r", [p.id]))[0]!.r).toBe(r);
    expect((await call<{ r: string | null }>(owner, "select public.provider_import_cancel($1) r", [p.id]))[0]!.r).toBeNull(); // já cancelado
    expect(await sync(editor, r, "succeeded", 0.2, "https://f/x.mp4")).toBe("cancelled"); // não reabre, mas registra o custo
    expect(Number((await row(p.id)).cost_usd)).toBe(0.2);
    const audit = (await pool.query("select action from public.audit_logs where entity_id = $1 order by created_at", [p.id])).rows.map((x) => x.action);
    expect(audit).toEqual(expect.arrayContaining(["provider.import_started", "provider.import_cancelled"]));
  });

  it("execução sem retorno vira falha 'timeout' (não reserva orçamento para sempre)", async () => {
    const p = await begin(editor, ws, vid());
    await pool.query("update public.provider_imports set updated_at = now() - interval '16 minutes' where id = $1", [p.id]);
    const q = await begin(editor, ws, vid());
    expect(await row(p.id)).toMatchObject({ status: "failed", error_code: "timeout" });
    await call(editor, "select public.provider_import_cancel($1)", [q.id]);
  });
});
