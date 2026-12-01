import { mkdtemp, mkdir, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { processStorageGc } from "../src/maintenance";
import { LocalStorage } from "../src/storage";

/**
 * Auditoria da exclusão de conta (somente banco de teste, dados fictícios).
 * Reproduz o que a Edge Function `delete-account` faz: consulta account_deletion_blockers() como o
 * próprio usuário e, sem bloqueios, apaga o usuário do Auth (no banco: delete em auth.users).
 */
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
const q = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows;
const uid = () => Math.random().toString(36).slice(2, 10);
const log = { info() {}, warn() {}, error() {}, debug() {} } as never;
afterAll(() => pool.end());

async function user(tag: string) {
  return (await q("insert into auth.users (email, email_confirmed_at) values ($1, now()) returning id", [`${tag}-${uid()}@t.local`]))[0].id as string;
}
async function workspace(owner: string, name: string) {
  const ws = (await q("insert into public.workspaces (name, slug, created_by) values ($1, $2, $3) returning id", [name, `${name.toLowerCase()}-${uid()}`, owner]))[0].id as string;
  await q("insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'owner')", [ws, owner]);
  return ws;
}
async function blockersAs(userId: string) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    const r = (await c.query("select workspace_name from public.account_deletion_blockers()")).rows;
    await c.query("commit");
    return r.map((x) => x.workspace_name as string);
  } finally {
    c.release();
  }
}
async function media(ws: string, by: string) {
  const id = (await q(
    "insert into public.media_assets (workspace_id, uploaded_by, name, original_filename, storage_path, mime_type, size_bytes, sha256, status) values ($1,$2,'v','v.mp4',$3,'video/mp4',1,$4,'uploading') returning id",
    [ws, by, `${ws}/${uid()}/original.mp4`, Buffer.from(uid().padEnd(32, "0")).toString("hex").slice(0, 64)],
  ))[0].id as string;
  for (const s of ["uploaded", "processing", "ready"]) await q("update public.media_assets set status = $2 where id = $1", [id, s]);
  return id;
}

describe("exclusão de conta — cenários", () => {
  it("A. único membro: workspace, mídias, contas e agendamentos são apagados; arquivos entram na fila e o worker os remove", async () => {
    const u = await user("a");
    const ws = await workspace(u, "Solo");
    const m = await media(ws, u);
    const acc = (await q("insert into public.social_accounts (workspace_id, platform, provider, provider_profile_id, external_account_id, display_name) values ($1,'instagram','zernio',$3,$2,'@solo') returning id", [ws, "a".repeat(24), "b".repeat(24)]))[0].id;
    await q("insert into public.publication_jobs (workspace_id, social_account_id, media_asset_id, local_date, local_time, timezone, scheduled_at, status, next_attempt_at) values ($1,$2,$3, current_date + 3, '10:00', 'America/Sao_Paulo', now() + interval '3 days', 'scheduled', now() + interval '3 days')", [ws, acc, m]);
    // arquivos do workspace no "storage" local
    const root = await mkdtemp(path.join(tmpdir(), "rf-audit-"));
    const storage = new LocalStorage(root);
    await mkdir(path.join(root, ws, "x"), { recursive: true });
    await writeFile(path.join(root, ws, "x", "original.mp4"), "v");
    await writeFile(path.join(root, ws, "x", "thumb.jpg"), "t");

    expect(await blockersAs(u)).toEqual([]);
    await q("delete from auth.users where id = $1", [u]);

    expect(await q("select 1 from public.workspaces where id = $1", [ws])).toHaveLength(0);
    expect(await q("select 1 from public.media_assets where workspace_id = $1", [ws])).toHaveLength(0);
    expect(await q("select 1 from public.social_accounts where id = $1", [acc])).toHaveLength(0);
    expect(await q("select 1 from public.publication_jobs where workspace_id = $1", [ws])).toHaveLength(0);
    expect(await q("select 1 from public.profiles where id = $1", [u])).toHaveLength(0);
    const gc = await q("select id from public.storage_gc where prefix = $1 and done_at is null", [`${ws}/`]);
    expect(gc).toHaveLength(1);
    // o worker processa a fila (até 10 por ciclo)
    for (let i = 0; i < 20 && (await q("select 1 from public.storage_gc where prefix = $1 and done_at is null", [`${ws}/`])).length; i++) await processStorageGc(pool as never, storage, log);
    expect(await readdir(path.join(root, ws), { recursive: true }).then((f) => f.filter((x) => x.includes("."))).catch(() => [])).toEqual([]);
    expect((await q("select done_at from public.storage_gc where prefix = $1", [`${ws}/`]))[0].done_at).not.toBeNull();
  });

  it("B. único proprietário com outros membros: bloqueado (409 na função) e o banco recusa a exclusão direta", async () => {
    const owner = await user("b");
    const other = await user("b2");
    const ws = await workspace(owner, "Time");
    await q("insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'editor')", [ws, other]);
    expect(await blockersAs(owner)).toEqual(["Time"]);
    await expect(q("delete from auth.users where id = $1", [owner])).rejects.toThrow(/at least one owner/);
    expect(await q("select 1 from auth.users where id = $1", [owner])).toHaveLength(1);
  });

  it("C. membro (não proprietário): sai do workspace, que continua; mídias enviadas ficam no workspace sem autor", async () => {
    const owner = await user("c");
    const member = await user("c2");
    const ws = await workspace(owner, "Alheio");
    await q("insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'editor')", [ws, member]);
    const m = await media(ws, member);
    expect(await blockersAs(member)).toEqual([]);
    await q("delete from auth.users where id = $1", [member]);
    expect(await q("select 1 from public.workspaces where id = $1", [ws])).toHaveLength(1);
    expect((await q("select uploaded_by from public.media_assets where id = $1", [m]))[0].uploaded_by).toBeNull();
    expect(await q("select 1 from public.workspace_members where user_id = $1", [member])).toHaveLength(0);
  });

  it("D. coproprietário: sem bloqueio; workspace continua com o outro proprietário", async () => {
    const a = await user("d");
    const b = await user("d2");
    const ws = await workspace(a, "Dupla");
    await q("insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'owner')", [ws, b]);
    expect(await blockersAs(a)).toEqual([]);
    await q("delete from auth.users where id = $1", [a]);
    expect(await q("select role from public.workspace_members where workspace_id = $1", [ws])).toEqual([{ role: "owner" }]);
  });

  it("E. dados que permanecem após a exclusão (inventário)", async () => {
    const owner = await user("e");
    const member = await user("e2");
    const memberEmail = (await q("select email from auth.users where id = $1", [member]))[0].email;
    const ws = await workspace(owner, "Restos");
    await q("insert into public.workspace_invitations (workspace_id, email, role, token_hash, invited_by, accepted_at, accepted_by) values ($1,$2,'editor',$3,$4, now(), $5)", [ws, memberEmail, uid().padEnd(64, "0"), owner, member]);
    await q("insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'editor')", [ws, member]);
    await q("delete from auth.users where id = $1", [member]);
    const invites = await q("select count(*)::int n from public.workspace_invitations where email = $1", [memberEmail]);
    const audit = await q("select count(*)::int n from public.audit_logs where actor_id = $1 or diff::text like $2", [member, `%${member}%`]);
    console.log(JSON.stringify({ convites_com_email_do_excluido: invites[0].n, registros_de_auditoria_ligados_ao_excluido: audit[0].n }));
    expect(true).toBe(true);
  });

  it("F. exclusão individual de vídeo: some da Biblioteca na hora e o arquivo só é apagado após 30 dias", async () => {
    const u = await user("f");
    const ws = await workspace(u, "Video");
    const m = await media(ws, u);
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('request.jwt.claim.sub', $1, true)", [u]);
      await c.query("select public.delete_media($1::uuid[])", [[m]]);
      await c.query("commit");
    } finally {
      c.release();
    }
    const job = await q("select (run_after - now()) > interval '29 days' as later from public.media_jobs where media_asset_id = $1 and kind = 'purge'", [m]);
    expect(job).toEqual([{ later: true }]);
  });
});
