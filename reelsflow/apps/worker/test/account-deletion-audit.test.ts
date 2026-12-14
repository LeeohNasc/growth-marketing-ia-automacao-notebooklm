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

  it("E. o que permanece após a exclusão (comportamento atual — itens 8 e 9 da auditoria)", async () => {
    const owner = await user("e");
    const member = await user("e2");
    const memberEmail = (await q("select email from auth.users where id = $1", [member]))[0].email as string;
    const ws = await workspace(owner, "Restos");
    const inv = (await q(
      "insert into public.workspace_invitations (workspace_id, email, role, token_hash, invited_by, accepted_at, accepted_by) values ($1,$2,'editor',$3,$4, now(), $5) returning id",
      [ws, memberEmail, uid().padEnd(64, "0"), owner, member],
    ))[0].id;
    await q("insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'editor')", [ws, member]);
    // registro de auditoria de uma ação feita pela pessoa (actor_id sem chave estrangeira, por desenho)
    await q("insert into public.audit_logs (workspace_id, actor_id, action, entity, entity_id) values ($1, $2, 'media.deleted', 'media_asset', 'x')", [ws, member]);
    await q("delete from auth.users where id = $1", [member]);

    expect(await q("select 1 from auth.users where id = $1", [member])).toHaveLength(0);
    expect(await q("select 1 from public.workspace_members where user_id = $1", [member])).toHaveLength(0);
    // #8: o convite aceito continua no workspace de terceiros com o e-mail; só o vínculo de autoria é anulado
    expect(await q("select email, accepted_by from public.workspace_invitations where id = $1", [inv])).toEqual([{ email: memberEmail, accepted_by: null }]);
    // #9: a auditoria mantém o identificador (pseudônimo), sem nome nem e-mail
    const audit = await q("select actor_id, diff::text as diff from public.audit_logs where workspace_id = $1 and actor_id = $2", [ws, member]);
    expect(audit).toHaveLength(1);
    expect(audit[0].diff).not.toContain(memberEmail);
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

// ---------------------------------------------------------------- migration 41: assinatura, repetição e registro
// syncedAgo: há quanto tempo o estado foi confirmado com a Stripe (webhook/releitura). Padrão: agora.
async function stripeSub(ws: string, status: string, cancelAtPeriodEnd = false, syncedAgo = "0 minutes", periodEnd = "20 days") {
  await q(
    `insert into public.subscriptions (workspace_id, provider, stripe_subscription_id, provider_status, cancel_at_period_end, provider_synced_at, current_period_end)
     values ($1, 'stripe', $2, $3, $4, now() - $5::interval, now() + $6::interval)
     on conflict (workspace_id) do update set provider = 'stripe', stripe_subscription_id = excluded.stripe_subscription_id,
       provider_status = excluded.provider_status, cancel_at_period_end = excluded.cancel_at_period_end,
       provider_synced_at = excluded.provider_synced_at, current_period_end = excluded.current_period_end`,
    [ws, `sub_test_${uid()}`, status, cancelAtPeriodEnd, syncedAgo, periodEnd],
  );
}
async function asAuth<T>(userId: string, sql: string): Promise<T[]> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    await c.query("set local role authenticated");
    const r = (await c.query(sql)).rows as T[];
    await c.query("commit");
    return r;
  } finally {
    c.release();
  }
}
async function subBlockersAs(userId: string) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    await c.query("set local role authenticated");
    const r = (await c.query("select workspace_name from public.account_deletion_subscription_blockers()")).rows;
    await c.query("commit");
    return r.map((x) => x.workspace_name as string);
  } finally {
    c.release();
  }
}
const ref = async (id: string) =>
  (await q("select encode(sha256(convert_to($1::text, 'UTF8')), 'hex') as h", [id]))[0].h as string;
const deletionLog = async (id: string) =>
  q("select memberships, workspaces_removed from app.account_deletions where user_ref = $1", [await ref(id)]);

describe("exclusão de conta — assinatura, repetição e registro (migrations 41–42)", () => {
  it("G. sem assinatura (ou só simulada): exclusão liberada e registro sem dados pessoais", async () => {
    const u = await user("g");
    const email = (await q("select email from auth.users where id = $1", [u]))[0].email as string;
    const ws = await workspace(u, "SemPlano");
    await q("update public.subscriptions set status = 'active' where workspace_id = $1", [ws]);
    expect(await subBlockersAs(u)).toEqual([]);
    await q("delete from auth.users where id = $1", [u]);
    expect(await q("select 1 from public.workspaces where id = $1", [ws])).toHaveLength(0);
    expect(await deletionLog(u)).toEqual([{ memberships: 1, workspaces_removed: 1 }]);
    const row = (await q("select row_to_json(d)::text as t from app.account_deletions d where user_ref = $1", [await ref(u)]))[0].t as string;
    expect(row).not.toContain(email);
    expect(row).not.toContain(u);
  });

  it("H. assinatura Stripe ativa: bloqueia sem apagar nada; após cancelar na Stripe, a nova tentativa conclui", async () => {
    const u = await user("h");
    const ws = await workspace(u, "Pago");
    const m = await media(ws, u);
    await stripeSub(ws, "active");
    expect(await subBlockersAs(u)).toEqual(["Pago"]);
    // falha intermediária: o banco recusa e desfaz tudo (perfil, vínculo, workspace, mídia e registro ficam)
    await expect(q("delete from auth.users where id = $1", [u])).rejects.toThrow(/active subscription/);
    expect(await q("select 1 from auth.users where id = $1", [u])).toHaveLength(1);
    expect(await q("select 1 from public.profiles where id = $1", [u])).toHaveLength(1);
    expect(await q("select 1 from public.workspace_members where user_id = $1", [u])).toHaveLength(1);
    expect(await q("select 1 from public.media_assets where id = $1", [m])).toHaveLength(1);
    expect(await q("select 1 from public.subscriptions where workspace_id = $1", [ws])).toHaveLength(1);
    expect(await deletionLog(u)).toEqual([]);
    // trial e inadimplência também contam como vigentes
    for (const st of ["trialing", "past_due", "unpaid"]) {
      await stripeSub(ws, st);
      await expect(q("delete from auth.users where id = $1", [u])).rejects.toThrow(/active subscription/);
    }
    // o titular cancela (fim do período) → nova tentativa conclui
    await stripeSub(ws, "active", true);
    expect(await subBlockersAs(u)).toEqual([]);
    await q("delete from auth.users where id = $1", [u]);
    expect(await q("select 1 from public.workspaces where id = $1", [ws])).toHaveLength(0);
    expect(await q("select prefix from public.storage_gc where prefix = $1", [`${ws}/`])).toHaveLength(1);
    expect(await deletionLog(u)).toEqual([{ memberships: 1, workspaces_removed: 1 }]);
    // repetir é inofensivo: nada a apagar, nenhum registro duplicado
    expect((await pool.query("delete from auth.users where id = $1", [u])).rowCount).toBe(0);
    expect(await deletionLog(u)).toHaveLength(1);
  });

  it("I. assinatura já encerrada na Stripe: não bloqueia", async () => {
    const u = await user("i");
    const ws = await workspace(u, "Encerrado");
    await stripeSub(ws, "canceled");
    expect(await subBlockersAs(u)).toEqual([]);
    await q("delete from auth.users where id = $1", [u]);
    expect(await q("select 1 from public.workspaces where id = $1", [ws])).toHaveLength(0);
  });

  it("J. membro de workspace compartilhado com assinatura ativa: sai sem bloquear e o workspace e a assinatura continuam", async () => {
    const owner = await user("j");
    const member = await user("j2");
    const ws = await workspace(owner, "Agencia");
    await q("insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'editor')", [ws, member]);
    await stripeSub(ws, "active");
    const m = await media(ws, member);
    expect(await subBlockersAs(member)).toEqual([]);
    expect(await blockersAs(member)).toEqual([]);
    await q("delete from auth.users where id = $1", [member]);
    expect(await q("select provider_status from public.subscriptions where workspace_id = $1", [ws])).toEqual([{ provider_status: "active" }]);
    expect(await q("select 1 from public.media_assets where id = $1", [m])).toHaveLength(1);
    expect(await deletionLog(member)).toEqual([{ memberships: 1, workspaces_removed: 0 }]);
  });

  it("K. excluir o workspace ou sair dele como único membro também é recusado com assinatura ativa", async () => {
    const u = await user("k");
    const ws = await workspace(u, "Direto");
    await stripeSub(ws, "active");
    await expect(q("delete from public.workspaces where id = $1", [ws])).rejects.toThrow(/active subscription/);
    await expect(q("delete from public.workspace_members where workspace_id = $1 and user_id = $2", [ws, u])).rejects.toThrow(/active subscription/);
    expect(await q("select 1 from public.workspaces where id = $1", [ws])).toHaveLength(1);
  });

  it("M. em cancelamento MAS com pagamento pendente (past_due/unpaid) ou incomplete: bloqueia — a Stripe ainda cobra", async () => {
    const u = await user("m");
    const ws = await workspace(u, "Pendente");
    for (const [st, cancel] of [["past_due", true], ["unpaid", true], ["incomplete", false], ["incomplete", true]] as const) {
      await stripeSub(ws, st, cancel);
      expect(await asAuth<{ reason: string }>(u, "select reason from public.account_deletion_subscription_blockers()")).toEqual([{ reason: "active_subscription" }]);
      await expect(q("delete from auth.users where id = $1", [u])).rejects.toThrow(/active subscription/);
    }
    expect(await q("select 1 from auth.users where id = $1", [u])).toHaveLength(1);
  });

  it("N. em cancelamento sem confirmação recente com a Stripe (possível reativação não recebida): bloqueia como não confirmada", async () => {
    const u = await user("n");
    const ws = await workspace(u, "Antigo");
    await stripeSub(ws, "active", true, "2 hours");
    expect(await asAuth<{ reason: string }>(u, "select reason from public.account_deletion_subscription_blockers()")).toEqual([{ reason: "subscription_unconfirmed" }]);
    await expect(q("delete from auth.users where id = $1", [u])).rejects.toThrow(/not confirmed/);
    expect(await q("select 1 from auth.users where id = $1", [u])).toHaveLength(1);
    // releitura na Stripe (simulada pelo webhook) confirma o cancelamento → liberado
    await q("update public.subscriptions set provider_synced_at = now() where workspace_id = $1", [ws]);
    expect(await asAuth(u, "select * from public.account_deletion_subscription_blockers()")).toEqual([]);
  });

  it("O. em cancelamento confirmado: acesso pago continua até o fim do período, é informado antes e fica registrado para conciliação", async () => {
    const u = await user("o");
    const ws = await workspace(u, "Vigente");
    await stripeSub(ws, "active", true, "1 minute", "12 days");
    // o plano pago continua valendo (status ativo) até a Stripe encerrar no fim do período
    expect((await q("select provider_status, cancel_at_period_end from public.subscriptions where workspace_id = $1", [ws]))[0]).toEqual({ provider_status: "active", cancel_at_period_end: true });
    const paid = await asAuth<{ workspace_name: string; future: boolean }>(u, "select workspace_name, paid_until > now() + interval '11 days' as future from public.account_deletion_paid_periods()");
    expect(paid).toEqual([{ workspace_name: "Vigente", future: true }]);
    const subId = (await q("select stripe_subscription_id from public.subscriptions where workspace_id = $1", [ws]))[0].stripe_subscription_id;
    await q("delete from auth.users where id = $1", [u]);
    const log = (await q("select scheduled_cancellations from app.account_deletions where user_ref = $1", [await ref(u)]))[0].scheduled_cancellations;
    expect(log).toHaveLength(1);
    expect(log[0].stripe_subscription_id).toBe(subId);
  });

  it("P. período já terminado ou trial em cancelamento: sem período pago a perder", async () => {
    const u = await user("p");
    const ws = await workspace(u, "Fim");
    await stripeSub(ws, "trialing", true, "0 minutes", "-1 day");
    expect(await asAuth(u, "select * from public.account_deletion_subscription_blockers()")).toEqual([]);
    expect(await asAuth(u, "select * from public.account_deletion_paid_periods()")).toEqual([]);
  });

  it("L. permissões: anônimo não chama a verificação; usuário não lê o registro de exclusões", async () => {
    const u = await user("l");
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role anon");
      await expect(c.query("select * from public.account_deletion_subscription_blockers()")).rejects.toThrow(/permission denied/);
      await c.query("rollback");
      await c.query("begin");
      await c.query("set local role anon");
      await expect(c.query("select * from public.account_deletion_paid_periods()")).rejects.toThrow(/permission denied/);
      await c.query("rollback");
      await c.query("begin");
      await c.query("select set_config('request.jwt.claim.sub', $1, true)", [u]);
      await c.query("set local role authenticated");
      await expect(c.query("select * from app.account_deletions")).rejects.toThrow(/permission denied/);
      await c.query("rollback");
    } finally {
      c.release();
    }
  });
});
