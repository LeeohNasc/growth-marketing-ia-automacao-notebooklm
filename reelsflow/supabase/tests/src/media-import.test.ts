// Smart Import (migration 48): papéis, isolamento, duplicados, limites, andamento e cancelamento.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DENIED, addMember, asUser, createUser, createWorkspaceAs, expectPgError, pool, uniqueEmail } from "./helpers";

afterAll(async () => { await pool.end(); });

type Imp = { id: string; status: string; media_asset_id: string | null; duplicate: boolean; error_code: string | null; bytes_done: number };
const begin = (uid: string, ws: string, url: string, source = "direct"): Promise<Imp> =>
  asUser(uid, async (db) => (await db.query("select (public.begin_media_import($1, $2, $3)).*", [ws, source, url])).rows[0], { commit: true });
const report = (uid: string, id: string, status: string, extra: { done?: number; total?: number; media?: string | null; error?: string } = {}): Promise<string> =>
  asUser(uid, async (db) => (await db.query(
    "select public.report_media_import(p_id => $1, p_status => $2, p_bytes_done => $3, p_bytes_total => $4, p_media => $5, p_error => $6) as r",
    [id, status, extra.done ?? null, extra.total ?? null, extra.media ?? null, extra.error ?? null])).rows[0].r, { commit: true });
const cancel = (uid: string, id: string): Promise<string> => asUser(uid, async (db) => (await db.query("select public.cancel_media_import($1) as r", [id])).rows[0].r, { commit: true });
const row = async (id: string): Promise<Imp> => (await pool.query("select * from public.media_imports where id = $1", [id])).rows[0];
async function media(ws: string, owner: string): Promise<string> {
  const { rows } = await pool.query(
    `insert into public.media_assets (workspace_id, uploaded_by, name, original_filename, storage_path, mime_type, size_bytes, sha256, status)
     values ($1, $2, 'v', 'v.mp4', $3, 'video/mp4', 1000, $4, 'uploaded') returning id`, [ws, owner, `${ws}/${crypto.randomUUID()}/original.mp4`, "a".repeat(64)]);
  return rows[0].id;
}

let owner: string, editor: string, viewer: string, other: string, ws: string, wsB: string;
beforeAll(async () => {
  owner = await createUser({ email: uniqueEmail("imp-owner") });
  editor = await createUser({ email: uniqueEmail("imp-editor") });
  viewer = await createUser({ email: uniqueEmail("imp-viewer") });
  other = await createUser({ email: uniqueEmail("imp-other") });
  ws = (await createWorkspaceAs(owner, "Import A")).id;
  wsB = (await createWorkspaceAs(other, "Import B")).id;
  await addMember(ws, editor, "editor");
  await addMember(ws, viewer, "viewer");
});

describe("migration 48 · media_imports", () => {
  it("viewer e outro workspace não criam; URL e origem validadas", async () => {
    await expectPgError(begin(viewer, ws, "https://x.com/a.mp4"), DENIED);
    await expectPgError(begin(other, ws, "https://x.com/a.mp4"), DENIED);
    await expectPgError(begin(owner, ws, "http://x.com/a.mp4"), ["22023"]);
    await expectPgError(begin(owner, ws, "https://x.com/a.mp4", "youtube"), ["22023"]);
  });

  it("fluxo completo, mesmo link em andamento devolve o mesmo pedido, depois reaproveita o vídeo", async () => {
    const a = await begin(editor, ws, "https://cdn.exemplo.com/a.mp4");
    expect(a.status).toBe("queued");
    const again = await begin(owner, ws, "https://cdn.exemplo.com/a.mp4");
    expect(again.id).toBe(a.id);
    expect(await report(editor, a.id, "downloading", { done: 500, total: 1000 })).toBe("downloading");
    // só quem criou informa andamento
    await expectPgError(report(owner, a.id, "downloading", { done: 1 }), DENIED);
    // vídeo de outro workspace não pode ser ligado
    const foreign = await media(wsB, other);
    await expectPgError(report(editor, a.id, "done", { media: foreign }), DENIED);
    const m = await media(ws, editor);
    // aviso sem bytes não zera o andamento
    expect(await report(editor, a.id, "saving", { media: m })).toBe("saving");
    expect(await row(a.id)).toMatchObject({ bytes_done: "500", bytes_total: "1000" });
    expect(await report(editor, a.id, "done", { media: m })).toBe("done");
    expect(await report(editor, a.id, "failed", { error: "x" })).toBe("done"); // final não muda
    const reuse = await begin(editor, ws, "https://cdn.exemplo.com/a.mp4");
    expect(reuse.id).toBe(a.id);
    expect(reuse.media_asset_id).toBe(m);
    // vídeo foi para a lixeira → novo pedido
    await pool.query("update public.media_assets set deleted_at = now() where id = $1", [m]);
    const fresh = await begin(editor, ws, "https://cdn.exemplo.com/a.mp4");
    expect(fresh.id).not.toBe(a.id);
    expect(await cancel(editor, fresh.id)).toBe("cancelled");
  });

  it("isolamento de leitura (RLS) e cancelamento", async () => {
    const a = await begin(owner, ws, "https://cdn.exemplo.com/b.mp4");
    const seen = (uid: string) => asUser(uid, async (db) => (await db.query("select count(*)::int n from public.media_imports where id = $1", [a.id])).rows[0].n);
    expect(await seen(viewer)).toBe(1);
    expect(await seen(other)).toBe(0);
    await expectPgError(cancel(other, a.id), DENIED);
    await expectPgError(cancel(viewer, a.id), DENIED);
    expect(await cancel(owner, a.id)).toBe("cancelled");
    // o downloader vê o cancelamento e não consegue reabrir
    expect(await report(owner, a.id, "downloading", { done: 10 })).toBe("cancelled");
    expect((await row(a.id)).status).toBe("cancelled");
    // escrita direta negada
    await expectPgError(asUser(owner, (db) => db.query("update public.media_imports set status = 'done' where id = $1", [a.id])), DENIED);
  });

  it("no máximo 2 em andamento; parada há mais de 3 min vira falha 'interrupted'", async () => {
    const x = await begin(owner, ws, "https://cdn.exemplo.com/c1.mp4");
    await begin(owner, ws, "https://cdn.exemplo.com/c2.mp4");
    await expect(begin(owner, ws, "https://cdn.exemplo.com/c3.mp4")).rejects.toMatchObject({ code: "P0001", message: expect.stringMatching(/too many active/) });
    await pool.query("update public.media_imports set updated_at = now() - interval '4 minutes' where id = $1", [x.id]);
    const c3 = await begin(owner, ws, "https://cdn.exemplo.com/c3.mp4");
    expect(c3.status).toBe("queued");
    expect((await row(x.id))).toMatchObject({ status: "failed", error_code: "interrupted" });
    await pool.query("update public.media_imports set status = 'cancelled' where workspace_id = $1 and status = 'queued'", [ws]);
  });

  it("limite diário de 20 por workspace", async () => {
    const wsC = (await createWorkspaceAs(other, "Import C")).id;
    await pool.query(
      `insert into public.media_imports (workspace_id, created_by, source, url, url_sha, status)
       select $1, $2, 'direct', 'https://x.com/' || g, lpad(to_hex(g), 64, '0'), 'failed' from generate_series(1, 20) g`, [wsC, other]);
    await expect(begin(other, wsC, "https://x.com/novo.mp4")).rejects.toMatchObject({ code: "P0001", message: expect.stringMatching(/daily/) });
  });
});

describe("migration 49 · motor de importação longa (lease, estado, pausa, hash)", () => {
  let wsD: string;
  const q1 = async (uid: string, sql: string, args: unknown[]) => asUser(uid, async (db) => (await db.query(sql, args)).rows, { commit: true });
  const claim = async (uid: string, id: string) => (await q1(uid, "select * from public.claim_media_import($1, 60)", [id]))[0] as { token: string; status: string; engine: unknown } | undefined;
  const save = async (uid: string, id: string, token: string, engine: unknown, done: number, total: number, release = false) =>
    (await q1(uid, "select public.save_media_import($1, $2, $3, $4, $5, $6, 60) as r", [id, token, engine === null ? null : JSON.stringify(engine), done, total, release]))[0].r as string;
  beforeAll(async () => {
    wsD = (await createWorkspaceAs(owner, "Import D")).id;
    await addMember(wsD, editor, "editor");
    await addMember(wsD, viewer, "viewer");
  });

  it("lease exclusivo: segundo claim vazio, token errado 'lost', liberação permite novo claim", async () => {
    const a = await begin(editor, wsD, "https://cdn.exemplo.com/l1.mp4");
    await expectPgError(claim(owner, a.id), DENIED); // só quem criou executa
    await expectPgError(claim(viewer, a.id), DENIED);
    const c = await claim(editor, a.id);
    expect(c).toMatchObject({ status: "downloading", engine: null });
    expect(await claim(editor, a.id)).toBeUndefined(); // ocupado
    expect(await save(editor, a.id, crypto.randomUUID(), { tus: "x" }, 1, 10)).toBe("lost");
    expect(await save(editor, a.id, c!.token, { tus: "x", offset: 5 }, 5, 10)).toBe("downloading");
    await expectPgError(save(editor, a.id, c!.token, { tus: "x" }, 11, 10), ["22023"]); // progresso > total
    await expectPgError(save(editor, a.id, c!.token, { big: "z".repeat(17000) }, 5, 10), ["22023"]); // estado > 16 KB
    expect(await save(editor, a.id, c!.token, null, 6, 10, true)).toBe("downloading");
    const r = await row(a.id);
    expect(r).toMatchObject({ status: "downloading", bytes_done: "6", bytes_total: "10" });
    const c2 = await claim(editor, a.id);
    expect(c2?.engine).toMatchObject({ tus: "x", offset: 5 }); // estado retomado
    expect(c2!.token).not.toBe(c!.token);
    expect(await save(editor, a.id, c!.token, null, 7, 10)).toBe("lost"); // execução antiga não escreve mais
    expect(await cancel(editor, a.id)).toBe("cancelled");
    expect(await claim(editor, a.id)).toBeUndefined();
    expect(await save(editor, a.id, c2!.token, null, 8, 10)).toBe("cancelled");
  });

  it("estado do motor e token não são legíveis pelo cliente (nem por membros)", async () => {
    const a = await begin(editor, wsD, "https://cdn.exemplo.com/l2.mp4");
    for (const uid of [editor, viewer]) {
      await expectPgError(asUser(uid, (db) => db.query("select engine from public.media_imports where id = $1", [a.id])), DENIED);
      await expectPgError(asUser(uid, (db) => db.query("select lease_token from public.media_imports where id = $1", [a.id])), DENIED);
      const ok = await asUser(uid, async (db) => (await db.query("select status, bytes_done, lease_until from public.media_imports where id = $1", [a.id])).rows);
      expect(ok).toHaveLength(1);
    }
    const b = await begin(editor, wsD, "https://cdn.exemplo.com/l2.mp4");
    expect(b).toMatchObject({ id: a.id });
    expect((b as unknown as { engine: unknown }).engine ?? null).toBeNull();
    expect(await cancel(editor, a.id)).toBe("cancelled");
  });

  it("interrompida com estado TUS → 'paused' (retomável); sem estado → falha; pausada > 23 h → falha", async () => {
    const a = await begin(editor, wsD, "https://cdn.exemplo.com/p1.mp4");
    const b = await begin(editor, wsD, "https://cdn.exemplo.com/p2.mp4");
    const c = await claim(editor, a.id);
    await save(editor, a.id, c!.token, { tus: "https://s/u/1", offset: 6 }, 6, 100, true);
    await pool.query("update public.media_imports set updated_at = now() - interval '4 minutes' where id = any($1)", [[a.id, b.id]]);
    const n = await begin(editor, wsD, "https://cdn.exemplo.com/p3.mp4"); // dispara a expiração
    expect(await row(a.id)).toMatchObject({ status: "paused", bytes_done: "6" });
    expect(await row(b.id)).toMatchObject({ status: "failed", error_code: "interrupted" });
    // pausada conta como ativa: o mesmo link devolve o mesmo pedido
    expect((await begin(editor, wsD, "https://cdn.exemplo.com/p1.mp4")).id).toBe(a.id);
    const c2 = await claim(editor, a.id);
    expect(c2).toMatchObject({ status: "downloading" });
    expect(c2?.engine).toMatchObject({ offset: 6 });
    await save(editor, a.id, c2!.token, null, 6, 100, true);
    await pool.query("update public.media_imports set status = 'paused', created_at = now() - interval '24 hours' where id = $1", [a.id]);
    await cancel(editor, n.id);
    await begin(editor, wsD, "https://cdn.exemplo.com/p4.mp4").then((x) => cancel(editor, x.id));
    expect(await row(a.id)).toMatchObject({ status: "failed", error_code: "interrupted" });
  });

  it("hash final: grava sha real; conteúdo igual devolve a mídia existente; cancelar limpa a mídia em envio", async () => {
    const sha = "b".repeat(64);
    const existing = await media(wsD, editor);
    await pool.query("update public.media_assets set sha256 = $2 where id = $1", [existing, sha]);
    const begun = async () => (await q1(editor, "select * from public.begin_media_upload($1, $2::jsonb)", [wsD, JSON.stringify([{ name: "x.mp4", mime: "video/mp4", size: 1000, sha256: "c".repeat(64) }])]))[0] as { media_id: string };
    const a = await begin(editor, wsD, "https://cdn.exemplo.com/h1.mp4");
    const c = await claim(editor, a.id);
    const m1 = (await begun()).media_id;
    await expectPgError(q1(editor, "select public.finish_media_import_hash($1, $2, $3, $4)", [a.id, crypto.randomUUID(), m1, sha]), DENIED);
    await expectPgError(q1(editor, "select public.finish_media_import_hash($1, $2, $3, 'xyz')", [a.id, c!.token, m1]), ["22023"]);
    const dup = (await q1(editor, "select public.finish_media_import_hash($1, $2, $3, $4) as r", [a.id, c!.token, m1, sha]))[0].r;
    expect(dup).toBe(existing);
    const sha2 = "d".repeat(64);
    const m2 = (await begun()).media_id;
    const none = (await q1(editor, "select public.finish_media_import_hash($1, $2, $3, $4) as r", [a.id, c!.token, m2, sha2]))[0].r;
    expect(none).toBeNull();
    expect((await pool.query("select sha256 from public.media_assets where id = $1", [m2])).rows[0].sha256).toBe(sha2);
    // mídia de outro workspace não pode ser alterada
    const foreign = await media(wsB, other);
    await expectPgError(q1(editor, "select public.finish_media_import_hash($1, $2, $3, $4)", [a.id, c!.token, foreign, sha2]), DENIED);
    // cancelar com a mídia ainda em envio a descarta
    await save(editor, a.id, c!.token, { tus: "https://s/u/2", media: m2 }, 10, 1000);
    expect(await cancel(editor, a.id)).toBe("cancelled");
    // a mídia em envio é descartada (linha removida ou fora de 'uploading') e o lease é limpo
    const left = (await pool.query("select status::text s from public.media_assets where id = $1", [m2])).rows;
    expect(left.every((x) => x.s !== "uploading")).toBe(true);
    expect((await pool.query("select lease_token from public.media_imports where id = $1", [a.id])).rows[0].lease_token).toBeNull();
  });
});
