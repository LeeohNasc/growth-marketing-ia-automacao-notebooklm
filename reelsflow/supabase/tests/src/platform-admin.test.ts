import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, createUser, createWorkspaceAs, pool } from "./helpers";

/**
 * Mig 65 — painel de supervisão da plataforma (somente leitura).
 * Autorização só no banco; agregados sem segredos; nenhuma escrita em dados de clientes.
 */
const tag = Math.random().toString(36).slice(2, 8);
const SECRET_EXT = `EXTSECRET${tag}`;
const SECRET_PATH = `caminho-secreto-${tag}`;
const SECRET_CAPTION = `legenda-privada-${tag}`;
const SECRET_TOKEN = `tok_${tag}_naoexibir`;
let admin: string, client: string, revoked: string, unconfirmedAdmin: string, banned: string;
let wsA: string, wsB: string;

const overview = (uid: string | null) => asUser(uid, async (db) => (await db.query("select public.platform_admin_overview() o")).rows[0].o);
const denied = async (uid: string | null) => {
  const e = (await overview(uid).catch((x: unknown) => x)) as { code?: string; message?: string };
  return e && (e.code === "42501" || /permission denied/.test(String(e.message)));
};

beforeAll(async () => {
  admin = await createUser({ email: `adm-${tag}@example.com` });
  client = await createUser({ email: `cli-${tag}@example.com` });
  revoked = await createUser({ email: `rev-${tag}@example.com` });
  unconfirmedAdmin = await createUser({ email: `unc-${tag}@example.com`, confirmed: false });
  banned = await createUser({ email: `ban-${tag}@example.com` });
  wsA = (await createWorkspaceAs(client, "Cliente A")).id;
  const other = await createUser({ email: `cli2-${tag}@example.com` });
  wsB = (await createWorkspaceAs(other, "Cliente B")).id;
  await pool.query(
    `insert into app.platform_admins (user_id, granted_by, revoked_at) values ($1, 'teste', null), ($2, 'teste', now()), ($3, 'teste', null), ($4, 'teste', null)`,
    [admin, revoked, unconfirmedAdmin, banned],
  );
  await pool.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [banned]);
  // Dados com marcadores "secretos" que NUNCA podem aparecer no painel.
  await pool.query("set session_replication_role = replica");
  try {
    await pool.query(
      `insert into public.social_accounts (workspace_id, platform, external_account_id, display_name, status, settings)
       values ($1, 'instagram', $2, 'Conta A', 'active', jsonb_build_object('access_token', $3::text))`,
      [wsA, SECRET_EXT, SECRET_TOKEN],
    );
    await pool.query(
      `insert into public.media_assets (workspace_id, name, original_filename, storage_path, mime_type, size_bytes, sha256, status)
       values ($1, 'v', 'v.mp4', $2, 'video/mp4', 1000, repeat('a', 64), 'ready'), ($3, 'v', 'v.mp4', $4, 'video/mp4', 500, repeat('b', 64), 'ready')`,
      [wsA, `${wsA}/${SECRET_PATH}/original.mp4`, wsB, `${wsB}/x/original.mp4`],
    );
    await pool.query(
      `insert into public.publication_jobs (workspace_id, social_account_id, media_asset_id, local_date, local_time, timezone, scheduled_at, next_attempt_at, status, caption_override)
       select $1, a.id, m.id, current_date, '09:00', 'America/Sao_Paulo', now() - interval '1 hour', now() - interval '1 hour', 'queued', $2
         from public.social_accounts a, public.media_assets m where a.workspace_id = $1 and m.workspace_id = $1 limit 1`,
      [wsA, SECRET_CAPTION],
    );
  } finally {
    await pool.query("set session_replication_role = origin");
  }
});
afterAll(async () => {
  await pool.end();
});

describe("painel da plataforma — autorização no banco", () => {
  it("anônimo, cliente comum (até owner), revogado, e-mail não confirmado e banido: recusados com a mesma resposta", async () => {
    expect(await denied(null)).toBe(true);
    expect(await denied(client)).toBe(true);
    expect(await denied(revoked)).toBe(true);
    expect(await denied(unconfirmedAdmin)).toBe(true);
    expect(await denied(banned)).toBe(true);
  });

  it("cliente não lê, não grava e não descobre administradores; não se autoconcede", async () => {
    for (const sql of [
      "select * from app.platform_admins",
      "select * from app.platform_admin_access_log",
      "select app.is_platform_admin()",
      `insert into app.platform_admins (user_id, granted_by) values ('${client}', 'eu')`,
    ]) {
      const e = await asUser(client, (db) => db.query(sql)).catch((x: unknown) => x as { code?: string });
      expect((e as { code?: string }).code).toBe("42501");
    }
    expect(await denied(client)).toBe(true);
  });

  it("administrador ativo recebe os agregados e o acesso fica registrado", async () => {
    const before = (await pool.query("select count(*)::int c from app.platform_admin_access_log where user_id = $1", [admin])).rows[0].c;
    const o = await overview(admin);
    for (const k of ["clients", "subscriptions", "accounts", "storage", "publications", "media_jobs", "worker", "integrations", "costs", "security", "alerts"]) {
      expect(o).toHaveProperty(k);
    }
    expect(o.clients.workspaces).toBeGreaterThanOrEqual(2);
    expect(o.storage.bytes).toBeGreaterThanOrEqual(1500);
    expect(o.publications.overdue).toBeGreaterThanOrEqual(1);
    // a sessão é desfeita pelo asUser; o registro é verificado numa chamada confirmada
    await asUser(admin, (db) => db.query("select public.platform_admin_overview()"), { commit: true });
    const after = (await pool.query("select count(*)::int c from app.platform_admin_access_log where user_id = $1", [admin])).rows[0].c;
    expect(after).toBe(before + 1);
  });
});

describe("painel da plataforma — sem segredos e somente leitura", () => {
  it("nunca devolve tokens, e-mails, IDs externos, caminhos de arquivo nem legendas", async () => {
    const s = JSON.stringify(await overview(admin));
    for (const secret of [SECRET_EXT, SECRET_PATH, SECRET_CAPTION, SECRET_TOKEN, `cli-${tag}@example.com`, `adm-${tag}@example.com`, wsA, wsB, client, admin]) {
      expect(s).not.toContain(secret);
    }
    expect(s).not.toMatch(/access_token|refresh_token|password|secret|storage_path|external_account_id/i);
  });

  it("não altera nada de clientes (contagem e assinatura das tabelas idênticas antes e depois)", async () => {
    const snap = async () =>
      (
        await pool.query(`select
          (select md5(string_agg(id::text || status || updated_at::text, ',' order by id)) from public.publication_jobs) j,
          (select md5(string_agg(id::text || status || updated_at::text, ',' order by id)) from public.social_accounts) a,
          (select md5(string_agg(id::text || status || updated_at::text, ',' order by id)) from public.media_assets) m,
          (select md5(string_agg(workspace_id::text || status || updated_at::text, ',' order by workspace_id)) from public.subscriptions) s,
          (select count(*) from public.ops_alerts) al, (select count(*) from public.notifications) n`)
      ).rows[0];
    const before = await snap();
    await asUser(admin, (db) => db.query("select public.platform_admin_overview()"), { commit: true });
    expect(await snap()).toEqual(before);
  });

  it("workspaces de demonstração não entram nas métricas reais", async () => {
    const o1 = await overview(admin);
    await pool.query("update public.workspaces set is_demo = true where id = $1", [wsB]);
    try {
      const o2 = await overview(admin);
      expect(o2.clients.workspaces).toBe(o1.clients.workspaces - 1);
      expect(o2.clients.demo_workspaces).toBe(o1.clients.demo_workspaces + 1);
      expect(o2.storage.bytes).toBe(o1.storage.bytes - 500);
    } finally {
      await pool.query("update public.workspaces set is_demo = false where id = $1", [wsB]);
    }
  });

  it("atrasadas seguem a elegibilidade do worker: conta pausada vira 'aguardando o cliente', não pane", async () => {
    const o1 = await overview(admin);
    await pool.query("set session_replication_role = replica");
    let acc = "";
    try {
      acc = (
        await pool.query(
          `insert into public.social_accounts (workspace_id, platform, external_account_id, display_name, status, paused)
           values ($1, 'tiktok', $2, 'Pausada', 'active', true) returning id`,
          [wsB, `pausada-${tag}`],
        )
      ).rows[0].id;
      await pool.query(
        `insert into public.publication_jobs (workspace_id, social_account_id, media_asset_id, local_date, local_time, timezone, scheduled_at, next_attempt_at, status, updated_at)
         select $1, $2, m.id, current_date, '09:00', 'America/Sao_Paulo', now() - interval '3 days', now() - interval '3 days', s::public.job_status, now() - interval '2 hours'
           from public.media_assets m, unnest(array['failed_retryable', 'publishing']) s where m.workspace_id = $1 limit 2`,
        [wsB, acc],
      );
      const o2 = await overview(admin);
      expect(o2.publications.overdue).toBe(o1.publications.overdue);
      expect(o2.publications.waiting_client.conta_pausada ?? 0).toBe((o1.publications.waiting_client.conta_pausada ?? 0) + 1);
      expect(o2.publications.stuck_in_flight).toBe(o1.publications.stuck_in_flight + 1);
    } finally {
      await pool.query("delete from public.publication_jobs where social_account_id = $1", [acc]);
      await pool.query("delete from public.social_accounts where id = $1", [acc]);
      await pool.query("set session_replication_role = origin");
    }
  });

  it("função executável só por autenticados; anon sem permissão de execução", async () => {
    const { rows } = await pool.query(
      `select has_function_privilege('anon', 'public.platform_admin_overview()', 'execute') anon,
              has_function_privilege('authenticated', 'public.platform_admin_overview()', 'execute') auth`,
    );
    expect(rows[0]).toEqual({ anon: false, auth: true });
  });
});
