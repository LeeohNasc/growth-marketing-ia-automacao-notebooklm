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
