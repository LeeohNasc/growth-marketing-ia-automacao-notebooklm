import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createUser, createWorkspaceAs, expectPgError, pool, type Db } from "./helpers";

/**
 * Mig 69 (satisfação) e 70 (governança do CEO Dashboard V3).
 * Ações administrativas só com: administrador único + aal2 + segundo fator recente (sensíveis) + justificativa +
 * confirmação, sempre registradas. Clientes isolados; nada privado exposto.
 */
const tag = Math.random().toString(36).slice(2, 8);
const SECRET_TOKEN = `tok_${tag}_naoexibir`;
let admin: string, client: string, other: string, rater2: string, rater3: string;
let wsA: string, wsB: string, accA: string, accA2: string;

const hex24 = () => Array.from({ length: 24 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
const now = () => Math.floor(Date.now() / 1000);
/** Executa como ÚNICO administrador ativo, numa transação desfeita, com o segundo fator verificado há `mfaAgeSec` s. */
async function asSoleAdmin<T>(fn: (db: Db) => Promise<T>, opts: { aal?: "aal1" | "aal2"; mfaAgeSec?: number | null } = {}): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("update app.platform_admins set revoked_at = now() where revoked_at is null");
    await c.query("insert into app.platform_admins (user_id, granted_by) values ($1, 'teste') on conflict (user_id) do update set revoked_at = null", [admin]);
    const amr = opts.mfaAgeSec === null ? [{ method: "password", timestamp: now() }] : [{ method: "totp", timestamp: now() - (opts.mfaAgeSec ?? 60) }, { method: "password", timestamp: now() - 3600 }];
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: admin, role: "authenticated", aal: opts.aal ?? "aal2", amr })]);
    await c.query("set local role authenticated");
    return await fn(c);
  } finally {
    await c.query("rollback").catch(() => undefined);
    c.release();
  }
}
const sp = async (db: Db, sql: string, args: unknown[] = []) => {
  await db.query("savepoint s");
  try {
    const r = await db.query(sql, args);
    await db.query("release savepoint s");
    return r;
  } catch (e) {
    await db.query("rollback to savepoint s");
    throw e;
  }
};
/** Lê o estado como superusuário (o administrador, como cliente autenticado, não enxerga dados dos clientes — RLS). */
const peek = async (db: Db, sql: string, args: unknown[] = []) => {
  await db.query("reset role");
  const r = await db.query(sql, args);
  await db.query("set local role authenticated");
  return r;
};
const rate = (uid: string, ws: string | null, stars: number, extra: Record<string, string | null> = {}, commit = true) =>
  asUser(
    uid,
    (db) =>
      db.query(
        `insert into public.product_ratings (workspace_id, stars, category, liked, improve, problem, wish, source)
         values ($1, $2, $3, $4, $5, $6, $7, 'manual') returning *`,
        [ws, stars, extra.category ?? null, extra.liked ?? null, extra.improve ?? null, extra.problem ?? null, extra.wish ?? null],
      ),
    { commit },
  );

beforeAll(async () => {
  admin = await createUser({ email: `v3adm-${tag}@example.com` });
  client = await createUser({ email: `v3cli-${tag}@example.com` });
  other = await createUser({ email: `v3oth-${tag}@example.com` });
  rater2 = await createUser({ email: `v3r2-${tag}@example.com` });
  rater3 = await createUser({ email: `v3r3-${tag}@example.com` });
  wsA = (await createWorkspaceAs(client, "V3 Cliente A")).id;
  wsB = (await createWorkspaceAs(other, "V3 Cliente B")).id;
  await pool.query("set session_replication_role = replica");
  try {
    accA = (await pool.query(
      `insert into public.social_accounts (workspace_id, platform, external_account_id, display_name, status, provider, provider_profile_id, settings)
       values ($1, 'instagram', $2, 'A1', 'active', 'zernio', 'bbbbbbbbbbbbbbbbbbbbbbbb', jsonb_build_object('access_token', $3::text)) returning id`,
      [wsA, hex24(), SECRET_TOKEN],
    )).rows[0].id;
    accA2 = (await pool.query(
      `insert into public.social_accounts (workspace_id, platform, external_account_id, display_name, status, provider, provider_profile_id, paused)
       values ($1, 'tiktok', $2, 'A2', 'active', 'zernio', 'bbbbbbbbbbbbbbbbbbbbbbbb', true) returning id`,
      [wsA, hex24()],
    )).rows[0].id;
  } finally {
    await pool.query("set session_replication_role = origin");
  }
});

describe("satisfação (mig 69)", () => {
  it("cliente avalia; não repete em 20 h; outro usuário não vê; não edita nem apaga; texto vazio vira nulo", async () => {
    const r = (await rate(client, wsA, 5, { category: "editor", liked: "  ótimo editor  ", improve: "   " })).rows[0];
    expect(r.liked).toBe("ótimo editor");
    expect(r.improve).toBeNull();
    await expectPgError(rate(client, wsA, 4, {}, false), "54000");
    const seen = await asUser(other, async (db) => (await db.query("select count(*)::int n from public.product_ratings where id = $1", [r.id])).rows[0].n);
    expect(seen).toBe(0);
    await expectPgError(asUser(client, (db) => db.query("update public.product_ratings set stars = 1 where id = $1", [r.id])), "42501");
    await expectPgError(asUser(client, (db) => db.query("delete from public.product_ratings where id = $1", [r.id])), "42501");
    await expectPgError(asUser(null, (db) => db.query("insert into public.product_ratings (stars) values (5)")), "42501");
  });

  it("não avalia em nome de workspace alheio; categoria inválida e estrelas fora de 1–5 recusadas", async () => {
    await expectPgError(rate(rater2, wsA, 3, {}, false), "42501");
    await expectPgError(rate(rater2, null, 3, { category: "hack" }, false), "23514");
    await expectPgError(rate(rater2, null, 6, {}, false), "23514");
  });

  it("NPS separado: 0–10, um a cada 30 dias", async () => {
    await asUser(client, (db) => db.query("insert into public.nps_responses (workspace_id, score, comment) values ($1, 9, 'recomendo')", [wsA]), { commit: true });
    await expectPgError(asUser(client, (db) => db.query("insert into public.nps_responses (score) values (10)")), "54000");
    await expectPgError(asUser(rater2, (db) => db.query("insert into public.nps_responses (score) values (11)")), "23514");
  });

  it("convite ocasional: só após uso real; 'depois' e 'não quero' adiam; nunca para quem já avaliou recentemente", async () => {
    const u = await createUser({ email: `v3p-${tag}@example.com` });
    const ws = (await createWorkspaceAs(u, "V3 Prompt")).id;
    const due = () => asUser(u, async (db) => (await db.query("select public.feedback_prompt_due() d")).rows[0].d as string | null);
    expect(await due()).toBeNull(); // conta nova
    await pool.query("update auth.users set created_at = now() - interval '5 days' where id = $1", [u]);
    expect(await due()).toBeNull(); // sem uso real
    await pool.query("set session_replication_role = replica");
    try {
      await pool.query(
        `with a as (insert into public.social_accounts (workspace_id, platform, external_account_id, display_name, status) values ($1, 'mock', $2, 'p', 'active') returning id)
         insert into public.publication_jobs (workspace_id, social_account_id, local_date, local_time, timezone, scheduled_at, next_attempt_at, status)
         select $1, a.id, current_date, '09:00', 'America/Sao_Paulo', now(), now(), 'published' from a`,
        [ws, `p-${tag}`],
      );
    } finally {
      await pool.query("set session_replication_role = origin");
    }
    expect(await due()).toBe("rating");
    await asUser(u, (db) => db.query("select public.feedback_prompt_mark('rating', 'snooze')"), { commit: true });
    expect(await due()).toBeNull();
    await pool.query("update public.feedback_prompt_state set snoozed_until = now() - interval '1 minute', last_prompted_at = now() - interval '15 days' where user_id = $1", [u]);
    expect(await due()).toBe("rating");
    await rate(u, ws, 4);
    expect(await due()).toBeNull(); // avaliou há pouco e conta tem < 14 dias para NPS
    await pool.query("update auth.users set created_at = now() - interval '20 days' where id = $1", [u]);
    expect(await due()).toBe("nps");
    await expectPgError(asUser(u, (db) => db.query("select public.feedback_prompt_mark('rating', 'x')")), "22023");
    await expectPgError(asUser(u, (db) => db.query("select * from public.feedback_prompt_state")), "42501");
  });
});

describe("CEO Dashboard V3 (mig 70)", () => {
  it("leitura v3: recusada a anônimo, cliente e administrador sem aal2", async () => {
    const isDenied = (e: unknown) => (e as { code?: string })?.code === "42501";
    expect(isDenied(await asUser(client, (db) => db.query("select public.platform_admin_v3(30)")).catch((x: unknown) => x))).toBe(true);
    expect(isDenied(await asUser(null, (db) => db.query("select public.platform_admin_v3(30)")).catch((x: unknown) => x))).toBe(true);
    expect(isDenied(await asSoleAdmin((db) => db.query("select public.platform_admin_v3(30)"), { aal: "aal1" }).catch((x: unknown) => x))).toBe(true);
  });

  it("indicadores de satisfação e NPS iguais ao cálculo direto; filtros por nota e categoria", async () => {
    await rate(rater2, null, 2, { category: "editor", problem: "travou na exportação" });
    await rate(rater3, null, 4, { category: "agendamento", wish: "agendar no LinkedIn" });
    await asUser(rater2, (db) => db.query("insert into public.nps_responses (score) values (3)"), { commit: true });
    const v = await asSoleAdmin(async (db) => (await db.query("select public.platform_admin_v3(30) v")).rows[0].v);
    const d = (await pool.query(
      `select count(*)::int n, round(avg(stars), 2)::float a, count(*) filter (where stars >= 4)::int sat
         from public.product_ratings r left join public.workspaces w on w.id = r.workspace_id
        where (w.id is null or not w.is_demo) and r.created_at >= now() - interval '30 days'`,
    )).rows[0];
    expect(v.satisfaction.n).toBe(d.n);
    expect(Number(v.satisfaction.avg)).toBe(d.a);
    expect(v.satisfaction.satisfied).toBe(d.sat);
    const nps = (await pool.query(
      `select count(*)::int n, round((count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) * 100.0 / count(*))::int s from public.nps_responses where created_at >= now() - interval '30 days'`,
    )).rows[0];
    expect(v.satisfaction.nps.n).toBe(nps.n);
    expect(Number(v.satisfaction.nps.score)).toBe(nps.s);
    const f = await asSoleAdmin(async (db) => (await db.query("select public.platform_admin_v3(30, 'editor', 2) v")).rows[0].v);
    expect(f.satisfaction.recent.every((x: { stars: number; category: string }) => x.stars === 2 && x.category === "editor")).toBe(true);
    expect(f.satisfaction.filters).toEqual({ category: "editor", stars: 2 });
  });

  it("sem segredos nem e-mails; sandbox não conta como pagante", async () => {
    const v = await asSoleAdmin(async (db) => (await db.query("select public.platform_admin_v3(30) v")).rows[0].v);
    const s = JSON.stringify(v);
    expect(s).not.toContain(SECRET_TOKEN);
    expect(s).not.toMatch(/@example\.com/);
    expect(s).not.toContain("storage_path");
    expect(v.finance.paying).toBe(0);
  });

  it("pausa de emergência exige segundo fator recente, confirmação e justificativa", async () => {
    const j = "conta com comportamento abusivo detectado";
    await expectPgError(asSoleAdmin((db) => db.query("select public.admin_hold_create('workspace', $1, null, $2, 'PAUSAR')", [wsA, j]), { mfaAgeSec: 3600 }), "28000");
    await expectPgError(asSoleAdmin((db) => db.query("select public.admin_hold_create('workspace', $1, null, $2, 'PAUSAR')", [wsA, j]), { mfaAgeSec: null }), "28000");
    await expectPgError(asSoleAdmin((db) => db.query("select public.admin_hold_create('workspace', $1, null, $2, 'sim')", [wsA, j])), "22023");
    await expectPgError(asSoleAdmin((db) => db.query("select public.admin_hold_create('workspace', $1, null, 'curta', 'PAUSAR')", [wsA])), "22023");
    await expectPgError(asUser(client, (db) => db.query("select public.admin_hold_create('workspace', $1, null, $2, 'PAUSAR')", [wsA, j])), "42501");
  });

  it("pausa de workspace: cliente não retira; retomada restaura e tudo fica registrado", async () => {
    await asSoleAdmin(async (db) => {
      const j = "incidente de publicação em massa sob investigação";
      const id = (await db.query("select public.admin_hold_create('workspace', $1, null, $2, 'PAUSAR') id", [wsA, j])).rows[0].id;
      const w = (await peek(db, "select queue_paused, admin_hold_at from public.workspaces where id = $1", [wsA])).rows[0];
      expect(w.queue_paused).toBe(true);
      expect(w.admin_hold_at).not.toBeNull();
      // cliente (owner) tenta retirar a pausa
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: client, role: "authenticated" })]);
      await db.query("select set_config('zellon.admin_op', '', true)");
      await expectPgError(sp(db, "update public.workspaces set queue_paused = false where id = $1", [wsA]), "42501");
      await expectPgError(sp(db, "update public.workspaces set admin_hold_at = null where id = $1", [wsA]), "42501");
      await db.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: admin, role: "authenticated", aal: "aal2", amr: [{ method: "totp", timestamp: now() - 30 }] }),
      ]);
      await expectPgError(sp(db, "select public.admin_hold_create('workspace', $1, null, $2, 'PAUSAR')", [wsA, j]), "23505"); // uma ativa por alvo
      await db.query("select public.admin_hold_release($1, 'investigação concluída sem abuso', 'RETOMAR')", [id]);
      const w2 = (await peek(db, "select queue_paused, admin_hold_at from public.workspaces where id = $1", [wsA])).rows[0];
      expect(w2).toEqual({ queue_paused: false, admin_hold_at: null });
      await db.query("reset role");
      const rows = (await db.query("select action, target_type, justification, before, after from app.admin_actions order by id desc limit 2")).rows as {
        action: string;
        justification: string;
        before: { paused_before?: boolean };
      }[];
      expect(rows.map((r) => r.action)).toEqual(["hold.release", "hold.create"]);
      expect(rows[1]!.justification).toBe(j);
      expect(rows[1]!.before.paused_before).toBe(false);
    });
  });

  it("pausa por integração pausa só as contas ativas e a retomada devolve só essas; pausa do cliente é preservada", async () => {
    await asSoleAdmin(async (db) => {
      const j = "instabilidade grave na integração Zernio";
      const acc = (await db.query("select public.admin_hold_create('account', $1, null, 'conta envolvida em abuso comprovado', 'PAUSAR') id", [accA])).rows[0].id;
      const prov = (await db.query("select public.admin_hold_create('provider', null, 'zernio', $1, 'PAUSAR') id", [j])).rows[0].id;
      const st = async () => (await peek(db, "select id, paused, admin_hold_at is not null held from public.social_accounts where id in ($1, $2)", [accA, accA2])).rows;
      // A1 já estava pausada pela pausa de conta, então a pausa da integração não a "pegou"; A2 estava pausada pelo cliente.
      expect((await st()).every((r: { paused: boolean }) => r.paused)).toBe(true);
      await db.query("select public.admin_hold_release($1, 'integração estabilizada e validada', 'RETOMAR')", [prov]);
      const s1 = await st();
      expect(s1.find((r: { id: string }) => r.id === accA).paused).toBe(true); // ainda coberta pela pausa da conta
      expect(s1.find((r: { id: string }) => r.id === accA2)).toMatchObject({ paused: true, held: false }); // pausa do cliente preservada
      await db.query("select public.admin_hold_release($1, 'abuso tratado e conta liberada', 'RETOMAR')", [acc]);
      expect((await st()).find((r: { id: string }) => r.id === accA)).toMatchObject({ paused: false, held: false });
    });
  });

  it("triagem muda só a classificação, nunca o texto do cliente; limites de alerta e custos fixos auditados", async () => {
    const r = (await pool.query("select id, md5(concat_ws('|', stars, liked, improve, problem, wish)) h from public.product_ratings where user_id = $1", [rater2])).rows[0];
    await asSoleAdmin(async (db) => {
      await db.query("select public.admin_triage_set('rating', $1, 'planejada', 'alta', 'entra no próximo ciclo')", [r.id]);
      await expectPgError(sp(db, "select public.admin_triage_set('rating', $1, 'inventado', 'alta', null)", [r.id]), "23514");
      await expectPgError(sp(db, "select public.admin_set_alert_levels('{90,85,95}', 'ordem errada')"), "22023");
      await db.query("select public.admin_set_alert_levels('{60,80,95}', 'ajuste inicial dos alertas')");
      const c = (await db.query("select public.admin_fixed_cost_add('vercel', 'Plano Hobby', 100, 'usd', false, 'estimativa', 'registro inicial') id")).rows[0].id;
      await db.query("select public.admin_fixed_cost_end($1, 'plano encerrado')", [c]);
      const v = (await db.query("select public.platform_admin_v3(30) v")).rows[0].v;
      expect(v.settings.alert_levels).toEqual([60, 80, 95]);
      expect(v.finance.fixed_costs.find((x: { id: string }) => x.id === c)).toBeUndefined();
      expect(v.satisfaction.recent.find((x: { id: string }) => x.id === r.id)).toMatchObject({ status: "planejada", priority: "alta" });
      await db.query("reset role");
      const acts = (await db.query("select action from app.admin_actions order by id desc limit 4")).rows.map((x: { action: string }) => x.action);
      expect(acts).toEqual(["cost.end", "cost.add", "settings.alert_levels", "feedback.triage"]);
      const h = (await db.query("select md5(concat_ws('|', stars, liked, improve, problem, wish)) h from public.product_ratings where id = $1", [r.id])).rows[0].h;
      expect(h).toBe(r.h);
    });
  });

  it("cliente não lê nem executa nada administrativo", async () => {
    for (const t of ["app.admin_actions", "app.admin_holds", "app.feedback_triage", "app.admin_fixed_costs", "app.admin_settings"]) {
      await expectPgError(asUser(client, (db) => db.query(`select * from ${t}`)), "42501");
    }
    await expectPgError(asUser(client, (db) => db.query("select public.admin_triage_set('rating', gen_random_uuid(), 'resolvido', 'baixa', null)")), "42501");
    await expectPgError(asUser(client, (db) => db.query("select public.admin_set_alert_levels('{1,2,3}', 'tentativa')")), "42501");
    await expectPgError(asUser(client, (db) => db.query("update public.social_accounts set admin_hold_at = now() where id = $1", [accA])), "42501");
    const { rows } = await pool.query(
      `select bool_or(has_function_privilege('anon', p.oid, 'execute')) anon from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname in ('admin_hold_create', 'admin_hold_release', 'admin_triage_set', 'admin_set_alert_levels',
              'admin_fixed_cost_add', 'admin_fixed_cost_end', 'platform_admin_v3', 'feedback_prompt_due', 'feedback_prompt_mark')`,
    );
    expect(rows[0].anon).toBe(false);
  });
});
