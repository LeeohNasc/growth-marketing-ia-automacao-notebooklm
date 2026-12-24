import { afterAll, describe, expect, it } from "vitest";
import { DENIED, asUser, createUser, createWorkspaceAs, expectPgError, pool, uniqueEmail, type Db } from "./helpers";

// Migration 52: mercados/preços por moeda (Brazil first, global ready) e beta fechada.
afterAll(async () => {
  await pool.end();
});

/** Transação como superusuário, sempre desfeita (nada vaza para outros arquivos de teste). */
async function tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    return await fn(c);
  } finally {
    await c.query("rollback").catch(() => undefined);
    c.release();
  }
}
const as = async (db: Db, uid: string) => {
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [uid]);
  await db.query("set local role authenticated");
};
const back = (db: Db) => db.query("reset role");
const insertPrice = (db: Db, v: string, interval: string, currency: string, amount: number, id: string, market: string) =>
  db.query(
    "insert into public.billing_prices (plan_version_id, billing_interval, currency, unit_amount, stripe_price_id, market) values ($1,$2,$3,$4,$5,$6)",
    [v, interval, currency, amount, id, market],
  );

describe("mercados e preços", () => {
  it("br ativo em BRL, intl planejado em USD; preços existentes viram 'br'", async () => {
    const m = (await pool.query("select code, currency, default_locale, status from public.billing_markets order by code")).rows;
    expect(m).toEqual([
      { code: "br", currency: "brl", default_locale: "pt-BR", status: "active" },
      { code: "intl", currency: "usd", default_locale: "en", status: "planned" },
    ]);
    expect((await pool.query("select count(*)::int n from public.billing_prices where market is null")).rows[0].n).toBe(0);
  });

  it("mesma versão de plano com BRL e USD ao mesmo tempo; moeda tem que bater com o mercado; preço imutável", async () => {
    await tx(async (db) => {
      // Mig 55: o Brasil contrata pelo Asaas. Aqui se testa a lógica multimercado da Stripe (expansão futura): só nesta transação.
      await db.query("update public.billing_markets set payment_provider = 'stripe' where code = 'br'");
      const v = (await db.query("select id from public.billing_plan_versions where plan = 'pro' and version = 3")).rows[0].id;
      await insertPrice(db, v, "month", "brl", 9990, "price_t52brM", "br");
      await insertPrice(db, v, "year", "brl", 89910, "price_t52brY", "br");
      await insertPrice(db, v, "month", "usd", 2000, "price_t52usM", "intl");
      await insertPrice(db, v, "year", "usd", 18000, "price_t52usY", "intl");
      await db.query("savepoint s");
      expect(await expectPgError(insertPrice(db, v, "month", "usd", 2000, "price_t52bad", "br"), "22023")).toBeTruthy();
      await db.query("rollback to savepoint s");
      expect(await expectPgError(insertPrice(db, v, "month", "brl", 9990, "price_t52dup", "br"), "23505")).toBeTruthy();
      await db.query("rollback to savepoint s");
      expect(await expectPgError(db.query("update public.billing_prices set market = 'intl' where stripe_price_id = 'price_t52brM'"), "55000")).toBeTruthy();
      await db.query("rollback to savepoint s");
      // anual = 25% de desconto sobre 12 mensalidades, nos dois mercados
      const r = (await db.query("select market, max(unit_amount) filter (where billing_interval='month') m, max(unit_amount) filter (where billing_interval='year') y from public.billing_prices where stripe_price_id like 'price_t52%' group by market order by market")).rows;
      for (const x of r) expect(Number(x.y)).toBe(Math.round(Number(x.m) * 12 * 0.75));
    });
  });

  it("checkout resolve o preço do mercado do workspace; mercado planejado não vende; entitlements iguais em qualquer moeda", async () => {
    const o = await createUser({ email: uniqueEmail("mk1") });
    const ws = (await createWorkspaceAs(o, "Mercado 1")).id;
    await tx(async (db) => {
      const v = (await db.query("select id from public.billing_plan_versions where plan = 'pro' and version = 3")).rows[0].id;
      // ativa a versão SÓ dentro desta transação de teste (rollback no fim)
      await db.query("update public.billing_plan_versions set status = 'retired', retired_at = now() where plan = 'pro' and status = 'active'");
      await db.query("update public.billing_plan_versions set status = 'active', activated_at = now() where id = $1", [v]);
      await db.query("update public.billing_markets set payment_provider = 'stripe' where code = 'br'"); // mig 55: só nesta transação
      await insertPrice(db, v, "month", "brl", 9990, "price_t52brM2", "br");
      await insertPrice(db, v, "month", "usd", 2000, "price_t52usM2", "intl");
      const br = (await db.query("select public.billing_begin_checkout($1, $2, 'pro', 'month', false) r", [ws, o])).rows[0].r;
      expect(br).toMatchObject({ action: "create", price_id: "price_t52brM2", amount: 9990, currency: "brl", market: "br" });
      await db.query("update public.billing_checkout_sessions set status = 'failed' where workspace_id = $1", [ws]);
      await db.query("update public.subscriptions set market = 'intl' where workspace_id = $1", [ws]);
      await db.query("savepoint s");
      expect(await expectPgError(db.query("select public.billing_begin_checkout($1, $2, 'pro', 'month', false)", [ws, o]), "22023")).toBeTruthy();
      await db.query("rollback to savepoint s");
      await db.query("update public.billing_markets set status = 'active' where code = 'intl'");
      const us = (await db.query("select public.billing_begin_checkout($1, $2, 'pro', 'month', false) r", [ws, o])).rows[0].r;
      expect(us).toMatchObject({ price_id: "price_t52usM2", amount: 2000, currency: "usd", market: "intl" });
      // as duas moedas apontam para a MESMA versão de plano → mesmos limites e recursos
      const lk = (await db.query("select count(distinct (public.billing_price_lookup(stripe_price_id)->>'plan_version_id'))::int n from public.billing_prices where stripe_price_id in ('price_t52brM2','price_t52usM2')")).rows[0].n;
      expect(lk).toBe(1);
    });
  });

  it("não troca de mercado com assinatura vigente; navegador não altera mercados", async () => {
    const o = await createUser({ email: uniqueEmail("mk2") });
    const ws = (await createWorkspaceAs(o, "Mercado 2")).id;
    await tx(async (db) => {
      await db.query("update public.subscriptions set stripe_subscription_id = 'sub_t52', provider_status = 'active' where workspace_id = $1", [ws]);
      expect(await expectPgError(db.query("update public.subscriptions set market = 'intl' where workspace_id = $1", [ws]), "55000")).toBeTruthy();
    });
    await asUser(o, async (db) => {
      await db.query("update public.billing_markets set status = 'active' where code = 'intl'");
      await db.query("update public.subscriptions set market = 'intl' where workspace_id = $1", [ws]);
    }).catch(() => undefined);
    expect((await pool.query("select status from public.billing_markets where code = 'intl'")).rows[0].status).toBe("planned");
    expect((await pool.query("select market from public.subscriptions where workspace_id = $1", [ws])).rows[0].market).toBe("br");
  });

  it("versão pro v3 é rascunho com 50 GB, 300 min e 300 créditos", async () => {
    const r = (await pool.query("select status, limits from public.billing_plan_versions where plan = 'pro' and version = 3")).rows[0];
    expect(r.status).toBe("draft");
    expect(r.limits).toMatchObject({ storage_bytes: 53687091200, video_processing_minutes_month: 300, ai_credits_month: 300 });
  });
});

describe("beta fechada", () => {
  it("desligado por padrão: cadastro livre (não quebra o que existe)", async () => {
    expect((await pool.query("select invite_only from app.beta_settings")).rows[0].invite_only).toBe(false);
    await tx(async (db) => {
      await db.query("insert into auth.users (email) values ($1)", [uniqueEmail("bt0")]);
    });
  });

  it("ligado: sem convite o banco recusa; com convite (beta ou de equipe) entra e o convite é marcado", async () => {
    const owner = await createUser({ email: uniqueEmail("btown") });
    const ws = (await createWorkspaceAs(owner, "Beta Equipe")).id;
    await tx(async (db) => {
      await db.query("update app.beta_settings set invite_only = true");
      const sem = uniqueEmail("bt1"), com = uniqueEmail("bt2"), equipe = uniqueEmail("bt3"), revogado = uniqueEmail("bt4");
      await db.query("insert into public.beta_invites (email) values ($1)", [com]);
      await db.query("insert into public.beta_invites (email, revoked_at) values ($1, now())", [revogado]);
      await db.query("update public.subscriptions set limits = '{\"seats\": 5}' where workspace_id = $1", [ws]); // Starter tem 1 assento
      await db.query("insert into public.workspace_invitations (workspace_id, email, role, token_hash) values ($1, $2, 'editor', $3)", [ws, equipe, "h" + Date.now()]);
      expect((await db.query("select public.beta_signup_allowed($1) a, public.beta_signup_allowed($2) b", [sem, com.toUpperCase()])).rows[0]).toEqual({ a: false, b: true });
      await db.query("savepoint s");
      expect(await expectPgError(db.query("insert into auth.users (email) values ($1)", [sem]), "42501")).toBeTruthy();
      await db.query("rollback to savepoint s");
      expect(await expectPgError(db.query("insert into auth.users (email) values ($1)", [revogado]), "42501")).toBeTruthy();
      await db.query("rollback to savepoint s");
      await db.query("insert into auth.users (email) values ($1), ($2)", [com, equipe]);
      expect((await db.query("select accepted_at is not null a from public.beta_invites where email = $1", [com])).rows[0].a).toBe(true);
    });
  });

  it("convites e checagem de convite são só do servidor", async () => {
    const u = await createUser({ email: uniqueEmail("bt5") });
    await asUser(u, async (db) => {
      await expectPgError(db.query("select * from public.beta_invites"), DENIED);
    });
    await asUser(u, async (db) => {
      await expectPgError(db.query("select public.beta_signup_allowed('x@y.z')"), DENIED);
    });
    await asUser(null, async (db) => {
      await expectPgError(db.query("insert into public.beta_invites (email) values ('a@b.cd')"), DENIED);
    });
  });

  it("feedback: envia e vê só o próprio; não muda status; erros: só insere; limite por hora", async () => {
    const a = await createUser({ email: uniqueEmail("fb1") });
    const b = await createUser({ email: uniqueEmail("fb2") });
    const wsA = (await createWorkspaceAs(a, "Feedback A")).id;
    const wsB = (await createWorkspaceAs(b, "Feedback B")).id;
    await tx(async (db) => {
      await as(db, a);
      await db.query("insert into public.feedback (workspace_id, kind, message, page) values ($1, 'bug', 'botão não responde', '/w/x/library')", [wsA]);
      await db.query("savepoint s");
      await expectPgError(db.query("insert into public.feedback (workspace_id, kind, message) values ($1, 'bug', 'workspace alheio')", [wsB]), DENIED);
      await db.query("rollback to savepoint s");
      await expectPgError(db.query("insert into public.feedback (kind, message, status) values ('bug', 'status forjado', 'resolvido')"), DENIED);
      await db.query("rollback to savepoint s");
      await expectPgError(db.query("update public.feedback set status = 'resolvido'"), DENIED);
      await db.query("rollback to savepoint s");
      await db.query("insert into public.client_errors (workspace_id, message, url) values ($1, 'TypeError: x', '/w/x')", [wsA]);
      await expectPgError(db.query("select * from public.client_errors"), DENIED);
      await db.query("rollback to savepoint s");
      await back(db);
      await as(db, b);
      expect((await db.query("select count(*)::int n from public.feedback")).rows[0].n).toBe(0);
      await back(db);
      await as(db, a);
      expect((await db.query("select count(*)::int n from public.feedback")).rows[0].n).toBe(1);
      for (let i = 0; i < 19; i++) await db.query("insert into public.feedback (kind, message) values ('ideia', 'ideia ' || $1)", [i]);
      expect(await expectPgError(db.query("insert into public.feedback (kind, message) values ('ideia', 'a mais')"), "54000")).toBeTruthy();
    });
  });

  it("recurso experimental: concedido pelo servidor soma ao plano; membro lê, não concede", async () => {
    const o = await createUser({ email: uniqueEmail("xp1") });
    const ws = (await createWorkspaceAs(o, "Experimental")).id;
    await tx(async (db) => {
      expect((await db.query("select app.has_feature($1, 'exp_bulk_export') f", [ws])).rows[0].f).toBe(false);
      await db.query("insert into public.workspace_beta_features (workspace_id, feature) values ($1, 'exp_bulk_export'), ($1, 'ai_clips')", [ws]);
      expect((await db.query("select app.has_feature($1, 'exp_bulk_export') a, app.has_feature($1, 'ai_clips') b", [ws])).rows[0]).toEqual({ a: true, b: true });
      await db.query("savepoint s");
      expect(await expectPgError(db.query("insert into public.workspace_beta_features (workspace_id, feature) values ($1, 'qualquer')", [ws]), "23514")).toBeTruthy();
      await db.query("rollback to savepoint s");
      await as(db, o);
      expect((await db.query("select count(*)::int n from public.workspace_beta_features")).rows[0].n).toBe(2);
      await expectPgError(db.query("insert into public.workspace_beta_features (workspace_id, feature) values ($1, 'exp_outro')", [ws]), DENIED);
    });
  });

  it("métricas: só servidor, sem dados pessoais; ativação exige vídeo + publicação", async () => {
    const o = await createUser({ email: uniqueEmail("mt1") });
    const ws = (await createWorkspaceAs(o, "Métricas")).id;
    const row = (await pool.query("select * from public.beta_metrics() where workspace_id = $1", [ws])).rows[0];
    expect(row).toMatchObject({ market: "br", members: "1", storage_bytes: "0", activated: false });
    expect(Object.keys(row).some((k) => /email|name/.test(k))).toBe(false);
    await asUser(o, async (db) => {
      await expectPgError(db.query("select * from public.beta_metrics()"), DENIED);
    });
  });
});
