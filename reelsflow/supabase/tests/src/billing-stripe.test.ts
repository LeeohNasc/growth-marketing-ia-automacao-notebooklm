import Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  handleStripeEvent,
  reconcileSubscriptions,
  startCheckout,
  type PriceLike,
  type StripeEventLike,
  type StripeGateway,
  type SubscriptionLike,
} from "../../../apps/web/lib/billing/core";
import { pgStyleBillingDb, type Rpc } from "../../../apps/web/lib/billing/db";
import { listInvoices, portalUrl, setRenewal, type InvoiceLike, type ManageGateway } from "../../../apps/web/lib/billing/manage";
import { verifyStripeEvent } from "../../../apps/web/lib/billing/verify";
import { DENIED, addMember, asUser, createUser, createWorkspaceAs, expectPgError, pool, uniqueEmail } from "./helpers";

/**
 * Cobrança: SQL real (funções billing_*, limites, RLS) + núcleo do app (checkout/webhook) com uma
 * Stripe FALSA em memória. Não fala com a Stripe de verdade (isso é o teste em sandbox).
 */
afterAll(async () => {
  // Mig 55: o mercado 'br' contrata pelo Asaas; esta suíte testa a Stripe (assinantes antigos / expansão futura).
  await pool.query("update public.billing_markets set payment_provider = 'asaas' where code = 'br'").catch(() => undefined);
  await pool.end();
});

// --- banco como service_role (igual ao servidor) -----------------------------
const rpc: Rpc = async (fn, args) => {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role service_role");
    const keys = Object.keys(args);
    const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as r`;
    const { rows } = await client.query(sql, keys.map((k) => args[k]));
    await client.query("commit");
    return rows[0]?.r ?? null;
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
};
const db = pgStyleBillingDb(rpc);

// --- Stripe falsa ------------------------------------------------------------
// Valores FICTÍCIOS só para teste (os preços comerciais não estão definidos). Planos de teste próprios
// (tbusiness/tpro/tpremium) para não alterar os planos reais usados por outras suítes.
const rec = (interval: "month" | "year") => ({ interval, interval_count: 1 });
const PRICES: Record<string, PriceLike> = {
  price_tbusinessM: { id: "price_tbusinessM", active: true, currency: "brl", unit_amount: 1111, type: "recurring", livemode: false, recurring: rec("month") },
  price_tbusinessY: { id: "price_tbusinessY", active: true, currency: "brl", unit_amount: 11110, type: "recurring", livemode: false, recurring: rec("year") },
  price_tproM: { id: "price_tproM", active: true, currency: "brl", unit_amount: 2222, type: "recurring", livemode: false, recurring: rec("month") },
  price_tpremiumM: { id: "price_tpremiumM", active: true, currency: "brl", unit_amount: 3333, type: "recurring", livemode: false, recurring: rec("month") },
  price_wrongamount: { id: "price_wrongamount", active: true, currency: "brl", unit_amount: 100, type: "recurring", livemode: false, recurring: rec("month") },
};
const LIMITS: Record<string, Record<string, number>> = {
  tbusiness: { seats: 3, social_accounts: 4, accounts_per_platform: 4 },
  tpro: { seats: 6, social_accounts: 8, accounts_per_platform: 8 },
  tpremium: { seats: 15, social_accounts: 25, accounts_per_platform: 25 },
};
type Plan = "tbusiness" | "tpro" | "tpremium";
const PRICE_OF: Record<Plan, string> = { tbusiness: "price_tbusinessM", tpro: "price_tproM", tpremium: "price_tpremiumM" };

beforeAll(async () => {
  await pool.query("update public.billing_markets set payment_provider = 'stripe' where code = 'br'");
  let tier = 21;
  for (const [plan, lim] of Object.entries(LIMITS)) {
    await pool.query("insert into public.billing_plans (code, name, tier, purchasable) values ($1, $1, $2, true) on conflict do nothing", [plan, tier++]);
    const v = (await pool.query("insert into public.billing_plan_versions (plan, version, limits) values ($1, 1, $2) on conflict (plan, version) do update set note = null returning id", [plan, JSON.stringify(lim)])).rows[0].id;
    await pool.query("select public.billing_activate_plan_version($1)", [v]);
    for (const p of Object.values(PRICES).filter((x) => x.id.startsWith(`price_${plan}`))) {
      await pool.query(
        "insert into public.billing_prices (plan_version_id, billing_interval, currency, unit_amount, stripe_price_id) values ($1, $2, $3, $4, $5) on conflict (stripe_price_id) do nothing",
        [v, p.recurring!.interval, p.currency, p.unit_amount, p.id],
      );
    }
  }
});

let globalSeq = 0; // IDs únicos entre instâncias (como na Stripe real)
class FakeStripe implements StripeGateway {
  customers = 0;
  sessions: { id: string; url: string; customer: string; price: string; key: string; workspaceId: string }[] = [];
  subs = new Map<string, SubscriptionLike>();
  canceled: string[] = [];
  private idem = new Map<string, unknown>();
  failNextRetrieve = false;

  async retrievePrice(id: string) {
    const p = PRICES[id];
    if (!p) throw new Error("no such price");
    return p;
  }
  async retrieveSubscription(id: string) {
    if (this.failNextRetrieve) {
      this.failNextRetrieve = false;
      throw new Error("Stripe indisponível (simulado)");
    }
    const s = this.subs.get(id);
    if (!s) throw new Error("no such subscription");
    return structuredClone(s);
  }
  async cancelSubscription(id: string) {
    this.canceled.push(id);
    const s = this.subs.get(id);
    if (s) s.status = "canceled";
  }
  async createCustomer(_a: { workspaceId: string }, key: string) {
    if (this.idem.has(key)) return this.idem.get(key) as string;
    this.customers += 1;
    const id = `cus_${++globalSeq}`;
    this.idem.set(key, id);
    return id;
  }
  failNextSession = false;
  async createCheckoutSession(a: Parameters<StripeGateway["createCheckoutSession"]>[0], key: string) {
    if (this.failNextSession) {
      this.failNextSession = false;
      throw new Error("Stripe indisponível (simulado)");
    }
    if (this.idem.has(key)) return this.idem.get(key) as { id: string; url: string; expires_at: number };
    const id = `cs_test_${++globalSeq}`;
    const s = { id, url: `https://checkout.stripe.test/${id}`, expires_at: a.expiresAt };
    this.sessions.push({ id, url: s.url, customer: a.customer, price: a.price, key, workspaceId: a.workspaceId });
    this.idem.set(key, s);
    return s;
  }
  async expireCheckoutSession() {}

  /** Simula o cliente concluindo o checkout: cria a assinatura com o status dado. */
  subscribe(session: { customer: string; price: string; workspaceId: string }, status = "active", over: Partial<SubscriptionLike> = {}) {
    const id = `sub_${++globalSeq}`;
    this.subs.set(id, {
      id,
      status,
      customer: session.customer,
      metadata: { workspace_id: session.workspaceId },
      cancel_at_period_end: false,
      items: { data: [{ price: structuredClone(PRICES[session.price]!), current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400 }] },
      ...over,
    });
    return id;
  }
}

let evSeq = 0;
const event = (type: string, object: Record<string, unknown>, id = `evt_${Date.now()}_${++evSeq}`): StripeEventLike => ({
  id,
  type,
  created: Math.floor(Date.now() / 1000),
  livemode: false,
  data: { object },
});

const sub = async (ws: string) =>
  (
    await pool.query(
      "select plan, status, provider_status, stripe_customer_id, stripe_subscription_id, cancel_at_period_end, current_period_end from public.subscriptions where workspace_id = $1",
      [ws],
    )
  ).rows[0];
const limits = async (ws: string) => (await pool.query("select app.workspace_limits($1) as l", [ws])).rows[0].l;
const SITE = "http://127.0.0.1:3100";

async function newWs(name: string) {
  const owner = await createUser({ email: uniqueEmail("bill") });
  const w = await createWorkspaceAs(owner, name);
  return { owner, ws: w.id, slug: w.slug };
}

/** Do clique ao checkout: startCheckout + cliente conclui o pagamento na Stripe falsa. */
const checkout = (stripe: FakeStripe, a: { owner: string; ws: string; slug: string }, plan: string, interval: "month" | "year" = "month", userId = a.owner) =>
  startCheckout({ stripe, db, livemode: false }, { userId, workspaceId: a.ws, slug: a.slug, plan, interval, siteUrl: SITE });
async function buy(stripe: FakeStripe, a: { owner: string; ws: string; slug: string }, plan: Plan, status = "active", interval: "month" | "year" = "month") {
  const out = await checkout(stripe, a, plan, interval);
  expect(out.kind).toBe("redirect");
  const session = stripe.sessions.find((s) => out.kind === "redirect" && s.url === out.url)!;
  const subId = stripe.subscribe(session, status);
  return { session, subId };
}
const deliver = (stripe: FakeStripe, e: StripeEventLike) => handleStripeEvent({ stripe, db, livemode: false }, e);

// =============================================================================
describe("permissões do navegador", () => {
  it("navegador não executa funções de cobrança nem lê identificadores da Stripe", async () => {
    const { owner, ws } = await newWs("Sem acesso");
    await expectPgError(asUser(owner, (d) => d.query("select public.billing_begin_checkout($1, $2, 'tbusiness', 'month')", [ws, owner])), DENIED);
    await expectPgError(
      asUser(owner, (d) => d.query("select public.billing_apply_subscription($1,'c','s','p','active',null,false,now())", [ws])),
      DENIED,
    );
    await expectPgError(asUser(owner, (d) => d.query("select public.billing_price_lookup('price_tproM')")), DENIED);
    await expectPgError(asUser(owner, (d) => d.query("select stripe_customer_id from public.subscriptions")), DENIED);
    await expectPgError(asUser(owner, (d) => d.query("update public.subscriptions set plan = 'tbusiness' where workspace_id = $1", [ws])), DENIED);
    await expectPgError(asUser(owner, (d) => d.query("select * from public.billing_events")), DENIED);
    await expectPgError(asUser(owner, (d) => d.query("select * from public.billing_checkout_sessions")), DENIED);
    const own = await asUser(owner, (d) => d.query("select plan, status, provider_status from public.subscriptions where workspace_id = $1", [ws]));
    expect(own.rows[0]).toEqual({ plan: "starter", status: "active", provider_status: null });
  });
});

// =============================================================================
describe("checkout", () => {
  it("só owner/admin iniciam; editor, leitor e usuário de outro workspace não", async () => {
    const stripe = new FakeStripe();
    const a = await newWs("Permissões");
    const editor = await createUser({ email: uniqueEmail("ed") });
    const viewer = await createUser({ email: uniqueEmail("vw") });
    const admin = await createUser({ email: uniqueEmail("adm") });
    const outsider = (await newWs("Outro")).owner;
    await pool.query("update public.subscriptions set limits = '{\"seats\": 10}' where workspace_id = $1", [a.ws]);
    await addMember(a.ws, editor, "editor");
    await addMember(a.ws, viewer, "viewer");
    await addMember(a.ws, admin, "admin");
    for (const u of [editor, viewer, outsider]) {
      await expect(checkout(stripe, a, "tbusiness", "month", u)).rejects.toMatchObject({ code: "forbidden" });
    }
    expect(stripe.customers).toBe(0);
    expect((await checkout(stripe, a, "tbusiness", "month", admin)).kind).toBe("redirect");
  });

  it("plano inválido, não vendável, sem preço no intervalo ou com preço divergente na Stripe: nada é aberto", async () => {
    const stripe = new FakeStripe();
    const a = await newWs("Preço");
    await expect(checkout(stripe, a, "inexistente")).rejects.toMatchObject({ code: "plan_unavailable" });
    await expect(checkout(stripe, a, "starter")).rejects.toMatchObject({ code: "plan_unavailable" });
    await expect(checkout(stripe, a, "agency")).rejects.toMatchObject({ code: "plan_unavailable" });
    await expect(checkout(stripe, a, "business")).rejects.toMatchObject({ code: "plan_unavailable" }); // rascunho, sem preço
    await expect(checkout(stripe, a, "tpro", "year")).rejects.toMatchObject({ code: "plan_unavailable" });
    await expect(checkout(stripe, a, "TBUSINESS'; drop table x;--")).rejects.toMatchObject({ code: "plan_unavailable" });
    // catálogo diz 1111; a Stripe passa a dizer outro valor → não abre
    PRICES.price_tbusinessM!.unit_amount = 999;
    await expect(checkout(stripe, a, "tbusiness")).rejects.toMatchObject({ code: "price_misconfigured" });
    PRICES.price_tbusinessM!.unit_amount = 1111;
    PRICES.price_tbusinessM!.livemode = true;
    await expect(checkout(stripe, a, "tbusiness")).rejects.toMatchObject({ code: "price_misconfigured" });
    PRICES.price_tbusinessM!.livemode = false;
    expect(stripe.sessions).toHaveLength(0);
  });

  it("falha da Stripe ao abrir: erro claro, sessão marcada como falha, nova tentativa funciona", async () => {
    const stripe = new FakeStripe();
    const a = await newWs("Stripe fora");
    stripe.failNextSession = true;
    await expect(checkout(stripe, a, "tbusiness")).rejects.toMatchObject({ code: "provider" });
    const rows = (await pool.query("select status from public.billing_checkout_sessions where workspace_id = $1", [a.ws])).rows;
    expect(rows).toEqual([{ status: "failed" }]);
    expect((await checkout(stripe, a, "tbusiness")).kind).toBe("redirect");
  });

  it("anual: usa o preço anual do catálogo", async () => {
    const stripe = new FakeStripe();
    const a = await newWs("Anual");
    await checkout(stripe, a, "tbusiness", "year");
    expect(stripe.sessions[0]!.price).toBe("price_tbusinessY");
  });

  it("clique repetido / reenvio: mesma sessão; concorrente: nunca duas sessões", async () => {
    const stripe = new FakeStripe();
    const a = await newWs("Duplo clique");
    const go = () => checkout(stripe, a, "tbusiness");
    const first = await go();
    const again = await go();
    expect(again).toEqual(first);
    const parallel = await Promise.allSettled([go(), go(), go()]);
    for (const r of parallel) {
      if (r.status === "fulfilled") expect(r.value).toEqual(first);
      else expect(String(r.reason)).toMatch(/em andamento|in progress/);
    }
    expect(stripe.sessions).toHaveLength(1);
    expect(stripe.customers).toBe(1);
    const s = stripe.sessions[0]!;
    expect(s.price).toBe("price_tbusinessM");
    expect((await sub(a.ws)).stripe_customer_id).toBe(s.customer);
  });

  it("trocar de plano com checkout aberto encerra o anterior e abre o novo", async () => {
    const stripe = new FakeStripe();
    const a = await newWs("Troca");
    await checkout(stripe, a, "tpro");
    await checkout(stripe, a, "tpremium");
    expect(stripe.sessions.map((s) => s.price)).toEqual(["price_tproM", "price_tpremiumM"]);
    const open = (await pool.query("select stripe_price_id from public.billing_checkout_sessions where workspace_id = $1 and status = 'open'", [a.ws])).rows;
    expect(open).toEqual([{ stripe_price_id: "price_tpremiumM" }]);
  });
});

// =============================================================================
describe("webhook: ativação somente pelo servidor", () => {
  const stripe = new FakeStripe();

  for (const [plan, accounts, seats] of [["tbusiness", 4, 3], ["tpro", 8, 6], ["tpremium", 25, 15]] as const) {
    it(`${plan}: pago → plano ativo só no workspace da compra; os demais intactos`, async () => {
      const a = await newWs(`Compra ${plan}`);
      const b = await newWs(`Vizinho ${plan}`);
      const { session, subId } = await buy(stripe, a, plan);
      // Antes do webhook nada muda (visitar a URL de sucesso não altera o plano).
      expect((await sub(a.ws)).plan).toBe("starter");
      const r = await deliver(stripe, event("checkout.session.completed", { id: session.id, subscription: subId, payment_status: "paid" }));
      expect(r.http).toBe(200);
      expect(await sub(a.ws)).toMatchObject({ plan, status: "active", provider_status: "active", stripe_subscription_id: subId });
      // versão do preço contratado fica presa à assinatura
      const pv = (await pool.query("select v.plan from public.subscriptions s join public.billing_plan_versions v on v.id = s.plan_version_id where s.workspace_id = $1", [a.ws])).rows[0];
      expect(pv.plan).toBe(plan);
      expect(await limits(a.ws)).toMatchObject({ social_accounts: accounts, seats });
      expect((await sub(b.ws)).plan).toBe("starter");
      expect(await limits(b.ws)).toEqual({ seats: 1, accounts_per_platform: 1, videos: 200, storage_bytes: 10737418240 });
      const st = (await pool.query("select status from public.billing_checkout_sessions where stripe_session_id = $1", [session.id])).rows[0];
      expect(st.status).toBe("completed");
    });
  }

  it("pagamento pendente (incomplete) e checkout expirado/cancelado não liberam", async () => {
    const a = await newWs("Pendente");
    const { session, subId } = await buy(stripe, a, "tbusiness", "incomplete");
    await deliver(stripe, event("checkout.session.completed", { id: session.id, subscription: subId, payment_status: "unpaid" }));
    expect(await sub(a.ws)).toMatchObject({ plan: "starter", provider_status: "incomplete" });
    // expira sem pagar
    stripe.subs.get(subId)!.status = "incomplete_expired";
    await deliver(stripe, event("customer.subscription.updated", { id: subId }));
    expect((await sub(a.ws)).plan).toBe("starter");

    const c = await newWs("Cancelou");
    const out = await checkout(stripe, c, "tpro");
    const s = stripe.sessions.find((x) => out.kind === "redirect" && x.url === out.url)!;
    await deliver(stripe, event("checkout.session.expired", { id: s.id }));
    expect((await sub(c.ws)).plan).toBe("starter");
    // depois de cancelar, pode tentar de novo (nova sessão)
    const retry = await checkout(stripe, c, "tpro");
    expect(retry.kind === "redirect" && retry.url).not.toBe(s.url);
  });

  it("pagamento pendente que depois é confirmado libera (async_payment_succeeded)", async () => {
    const a = await newWs("Boleto");
    const { session, subId } = await buy(stripe, a, "tpro", "incomplete");
    await deliver(stripe, event("checkout.session.completed", { id: session.id, subscription: subId, payment_status: "unpaid" }));
    expect((await sub(a.ws)).plan).toBe("starter");
    stripe.subs.get(subId)!.status = "active";
    await deliver(stripe, event("checkout.session.async_payment_succeeded", { id: session.id, subscription: subId }));
    expect((await sub(a.ws)).plan).toBe("tpro");
  });

  it("evento repetido é ignorado; não duplica nem muda limites", async () => {
    const a = await newWs("Repetido");
    const { session, subId } = await buy(stripe, a, "tbusiness");
    const e = event("invoice.paid", { id: "in_1", parent: { type: "subscription_details", subscription_details: { subscription: subId } } });
    expect((await deliver(stripe, e)).result).toMatch(/applied/);
    const before = await sub(a.ws);
    expect((await deliver(stripe, e)).result).toBe("duplicate");
    expect((await deliver(stripe, e)).result).toBe("duplicate");
    expect(await sub(a.ws)).toEqual(before);
    const n = (await pool.query("select attempts, status from public.billing_events where event_id = $1", [e.id])).rows[0];
    expect(n).toEqual({ attempts: 1, status: "processed" });
    expect(session).toBeTruthy();
  });

  it("fora de ordem, renovação, falha, carência e cancelamento", async () => {
    const a = await newWs("Ciclo");
    const { subId } = await buy(stripe, a, "tbusiness");
    const s = stripe.subs.get(subId)!;
    // 1) "updated" chega ANTES do checkout.session.completed: o estado relido já é o atual
    await deliver(stripe, event("customer.subscription.updated", { id: subId }));
    expect((await sub(a.ws)).plan).toBe("tbusiness");
    // 2) renovação paga: novo fim de período
    s.items.data[0]!.current_period_end = Math.floor(Date.now() / 1000) + 60 * 86400;
    await deliver(stripe, event("invoice.paid", { id: "in_r", parent: { subscription_details: { subscription: subId } } }));
    const renewed = await sub(a.ws);
    expect(new Date(renewed.current_period_end).getTime()).toBeGreaterThan(Date.now() + 50 * 86400_000);
    // 3) falha de pagamento: past_due mantém o plano (carência), dados intactos
    await pool.query("insert into public.social_accounts (workspace_id, platform, external_account_id, display_name) values ($1,'instagram','keep','x')", [a.ws]);
    s.status = "past_due";
    await deliver(stripe, event("invoice.payment_failed", { id: "in_f", parent: { subscription_details: { subscription: subId } } }));
    expect(await sub(a.ws)).toMatchObject({ plan: "tbusiness", status: "past_due", provider_status: "past_due" });
    // 4) evento ANTIGO chega atrasado (fatura paga de antes): relê → continua past_due (não "ressuscita")
    await deliver(stripe, event("invoice.paid", { id: "in_old", parent: { subscription_details: { subscription: subId } } }));
    expect((await sub(a.ws)).status).toBe("past_due");
    // 5) cancelamento ao fim do período sinalizado
    s.status = "active";
    s.cancel_at_period_end = true;
    await deliver(stripe, event("customer.subscription.updated", { id: subId }));
    expect(await sub(a.ws)).toMatchObject({ plan: "tbusiness", cancel_at_period_end: true });
    // 6) cancelada: volta ao Starter; conteúdo e contas permanecem
    s.status = "canceled";
    await deliver(stripe, event("customer.subscription.deleted", { id: subId }));
    expect(await sub(a.ws)).toMatchObject({ plan: "starter", status: "active", provider_status: "canceled" });
    expect((await pool.query("select count(*)::int n from public.social_accounts where workspace_id = $1", [a.ws])).rows[0].n).toBe(1);
    // 7) um "updated" atrasado de quando estava ativa não reativa: o estado relido é canceled
    await deliver(stripe, event("customer.subscription.updated", { id: subId }));
    expect((await sub(a.ws)).plan).toBe("starter");
  });

  it("o MESMO evento entregue 5 vezes ao mesmo tempo: processado uma vez, plano aplicado uma vez", async () => {
    const a = await newWs("Simultâneo");
    const { subId } = await buy(stripe, a, "tbusiness");
    const e = event("customer.subscription.created", { id: subId });
    const outs = await Promise.all(Array.from({ length: 5 }, () => deliver(stripe, e)));
    const ok = outs.filter((o) => o.http === 200 && o.result !== "duplicate");
    expect(ok).toHaveLength(1);
    expect(outs.every((o) => o.http === 200 || o.http === 409)).toBe(true); // 409 = em andamento: a Stripe reenvia
    expect((await pool.query("select attempts, status from public.billing_events where event_id = $1", [e.id])).rows[0]).toEqual({ attempts: 1, status: "processed" });
    const audits = (await pool.query("select count(*)::int n from public.audit_logs where workspace_id = $1 and action = 'billing.plan_changed'", [a.ws])).rows[0].n;
    expect(audits).toBe(1);
    expect((await sub(a.ws)).plan).toBe("tbusiness");
  });

  it("eventos DIFERENTES da mesma assinatura ao mesmo tempo: estado final consistente", async () => {
    const a = await newWs("Corrida");
    const { subId } = await buy(stripe, a, "tpro");
    const evs = ["customer.subscription.created", "invoice.paid", "customer.subscription.updated", "checkout.session.completed"].map((t) =>
      event(t, t.startsWith("invoice") ? { id: "in_c", parent: { subscription_details: { subscription: subId } } } : t.startsWith("checkout") ? { id: "cs_x", subscription: subId } : { id: subId }),
    );
    const outs = await Promise.all(evs.map((e) => deliver(stripe, e)));
    expect(outs.every((o) => o.http === 200)).toBe(true);
    expect(await sub(a.ws)).toMatchObject({ plan: "tpro", provider_status: "active", stripe_subscription_id: subId });
  });

  it("falha temporária: 500 para a Stripe reenviar; o reenvio conclui", async () => {
    const a = await newWs("Retry");
    const { subId } = await buy(stripe, a, "tpro");
    const e = event("customer.subscription.created", { id: subId });
    stripe.failNextRetrieve = true;
    expect((await deliver(stripe, e)).http).toBe(500);
    expect((await sub(a.ws)).plan).toBe("starter");
    expect((await deliver(stripe, e)).http).toBe(200);
    expect((await sub(a.ws)).plan).toBe("tpro");
    const row = (await pool.query("select attempts, status from public.billing_events where event_id = $1", [e.id])).rows[0];
    expect(row).toEqual({ attempts: 2, status: "processed" });
  });

  it("segunda assinatura paga no mesmo workspace é cancelada; a vigente permanece", async () => {
    const a = await newWs("Duas abas");
    const { subId } = await buy(stripe, a, "tbusiness");
    await deliver(stripe, event("customer.subscription.created", { id: subId }));
    // assinatura extra criada para o mesmo cliente (ex.: checkout antigo em outra aba)
    const customer = (await sub(a.ws)).stripe_customer_id;
    const extra = stripe.subscribe({ customer, price: "price_tpremiumM", workspaceId: a.ws }, "active");
    const r = await deliver(stripe, event("customer.subscription.created", { id: extra }));
    expect(r.result).toMatch(/duplicada/);
    expect(stripe.canceled).toContain(extra);
    expect(await sub(a.ws)).toMatchObject({ plan: "tbusiness", stripe_subscription_id: subId });
    // com assinatura vigente, novo checkout vira "gerenciar"
    const again = await checkout(stripe, a, "tpremium");
    expect(again).toEqual({ kind: "manage" });
  });

  it("preço fora do catálogo, cliente desconhecido ou metadados de outro workspace: nada liberado", async () => {
    const a = await newWs("Fraude");
    const b = await newWs("Alvo");
    const { session } = await buy(stripe, a, "tpro");
    // preço trocado para um que não está na configuração
    const bad = stripe.subscribe({ customer: session.customer, price: "price_wrongamount", workspaceId: a.ws });
    expect((await deliver(stripe, event("customer.subscription.created", { id: bad }))).result).toMatch(/fora do catálogo/);
    // metadados apontando o workspace B (o vínculo vale pelo CLIENTE gravado no servidor)
    const meta = stripe.subscribe({ customer: session.customer, price: "price_tpremiumM", workspaceId: b.ws });
    expect((await deliver(stripe, event("customer.subscription.created", { id: meta }))).result).toMatch(/outro workspace/);
    // cliente que nenhum workspace criou
    const orphan = stripe.subscribe({ customer: "cus_desconhecido", price: "price_tpremiumM", workspaceId: b.ws });
    expect((await deliver(stripe, event("customer.subscription.created", { id: orphan }))).result).toMatch(/não vinculado/);
    expect((await sub(a.ws)).plan).toBe("starter");
    expect((await sub(b.ws)).plan).toBe("starter");
  });

  it("evento de produção (livemode) é recusado nesta versão", async () => {
    const a = await newWs("Live");
    const { subId } = await buy(stripe, a, "tpro");
    const e = { ...event("customer.subscription.created", { id: subId }), livemode: true };
    expect((await deliver(stripe, e)).result).toMatch(/produção recusado/);
    expect((await pool.query("select status from public.billing_events where event_id = $1", [e.id])).rows[0].status).toBe("ignored");
    expect((await sub(a.ws)).plan).toBe("starter");
  });

  it("compra que não se concluiu não rebaixa workspace com plano manual/legado", async () => {
    const a = await newWs("Legado");
    await pool.query("update public.subscriptions set plan = 'agency' where workspace_id = $1", [a.ws]);
    const { subId } = await buy(stripe, a, "tpro", "incomplete");
    await deliver(stripe, event("customer.subscription.created", { id: subId }));
    stripe.subs.get(subId)!.status = "incomplete_expired";
    await deliver(stripe, event("customer.subscription.updated", { id: subId }));
    expect((await sub(a.ws)).plan).toBe("agency");
  });
});

describe("assinatura do webhook (corpo bruto + segredo)", () => {
  const secret = "whsec_test_local";
  const signer = new Stripe("sk_test_local_only");
  const payload = JSON.stringify({ id: "evt_sig", object: "event", type: "invoice.paid", created: 1, livemode: false, data: { object: {} } });

  it("aceita a assinatura correta e recusa corpo alterado, segredo errado e cabeçalho ausente", () => {
    const header = signer.webhooks.generateTestHeaderString({ payload, secret });
    expect(verifyStripeEvent(payload, header, secret).id).toBe("evt_sig");
    expect(() => verifyStripeEvent(payload.replace("invoice.paid", "invoice.payment_failed"), header, secret)).toThrow();
    expect(() => verifyStripeEvent(payload, header, "whsec_outro")).toThrow();
    expect(() => verifyStripeEvent(payload, null, secret)).toThrow();
    // reformatar o JSON (corpo "parseado" e serializado de novo) invalida — exige o corpo BRUTO
    expect(() => verifyStripeEvent(JSON.stringify(JSON.parse(payload), null, 2), header, secret)).toThrow();
  });

  it("recusa assinatura antiga (fora da tolerância de 300 s)", () => {
    const old = signer.webhooks.generateTestHeaderString({ payload, secret, timestamp: Math.floor(Date.now() / 1000) - 3600 });
    expect(() => verifyStripeEvent(payload, old, secret)).toThrow();
  });
});


describe("recuperação, período de teste e grandfathering", () => {
  const stripe = new FakeStripe();

  it("evento perdido: a reconciliação relê a Stripe e aplica", async () => {
    const a = await newWs("Evento perdido");
    const { subId } = await buy(stripe, a, "tbusiness");
    // vincula a assinatura com um evento pendente e "perde" a ativação
    stripe.subs.get(subId)!.status = "incomplete";
    await deliver(stripe, event("customer.subscription.created", { id: subId }));
    expect(await sub(a.ws)).toMatchObject({ plan: "starter", provider_status: "incomplete" });
    stripe.subs.get(subId)!.status = "active";
    await pool.query("update public.subscriptions set provider_synced_at = now() - interval '2 days' where workspace_id = $1", [a.ws]);
    const r = await reconcileSubscriptions({ stripe, db, livemode: false }, 500);
    expect(r.checked).toBeGreaterThanOrEqual(1);
    expect((await sub(a.ws)).plan).toBe("tbusiness");
  });

  it("falha de banco durante o evento: 500 e nada parcial; reenvio conclui", async () => {
    const a = await newWs("Banco fora");
    const { subId } = await buy(stripe, a, "tpro");
    const failing = { ...db, applySubscription: async () => Promise.reject(Object.assign(new Error("connection terminated sk_test_abc123"), { code: "57P01" })) };
    const e = event("customer.subscription.created", { id: subId });
    expect((await handleStripeEvent({ stripe, db: failing, livemode: false }, e)).http).toBe(500);
    const row = (await pool.query("select status, note from public.billing_events where event_id = $1", [e.id])).rows[0];
    expect(row.status).toBe("failed");
    expect(row.note).not.toContain("sk_test_abc123"); // nota sem segredo
    expect((await sub(a.ws)).plan).toBe("starter");
    expect((await deliver(stripe, e)).http).toBe(200);
    expect((await sub(a.ws)).plan).toBe("tpro");
  });

  it("período de teste (trialing) libera o plano e registra o fim do teste", async () => {
    const a = await newWs("Trial");
    const { subId } = await buy(stripe, a, "tbusiness", "trialing");
    stripe.subs.get(subId)!.trial_end = Math.floor(Date.now() / 1000) + 7 * 86400;
    await deliver(stripe, event("customer.subscription.created", { id: subId }));
    const s = (await pool.query("select plan, provider_status, trial_end from public.subscriptions where workspace_id = $1", [a.ws])).rows[0];
    expect(s).toMatchObject({ plan: "tbusiness", provider_status: "trialing" });
    expect(new Date(s.trial_end).getTime()).toBeGreaterThan(Date.now());
  });

  it("preço desativado depois da compra continua reconhecido para quem já assinou", async () => {
    const a = await newWs("Antigo");
    const { subId } = await buy(stripe, a, "tpremium");
    await pool.query("update public.billing_prices set active = false where stripe_price_id = 'price_tpremiumM'");
    try {
      await deliver(stripe, event("invoice.paid", { id: "in_x", parent: { subscription_details: { subscription: subId } } }));
      expect((await sub(a.ws)).plan).toBe("tpremium");
      // mas não é mais vendido a novos clientes
      await expect(checkout(stripe, await newWs("Novo"), "tpremium")).rejects.toMatchObject({ code: "plan_unavailable" });
    } finally {
      await pool.query("update public.billing_prices set active = true where stripe_price_id = 'price_tpremiumM'");
    }
  });

  it("cancelamento com contas acima do Starter: nada é desconectado; novas conexões bloqueadas", async () => {
    const a = await newWs("Acima");
    const { subId } = await buy(stripe, a, "tbusiness");
    await deliver(stripe, event("customer.subscription.created", { id: subId }));
    for (const [p, e] of [["instagram", "i1"], ["facebook", "f1"], ["tiktok", "t1"]]) {
      await pool.query("insert into public.social_accounts (workspace_id, platform, external_account_id, display_name) values ($1,$2,$3,'x')", [a.ws, p, e]);
    }
    stripe.subs.get(subId)!.status = "canceled";
    await deliver(stripe, event("customer.subscription.deleted", { id: subId }));
    expect((await sub(a.ws)).plan).toBe("starter");
    expect((await pool.query("select count(*)::int n from public.social_accounts where workspace_id = $1 and status = 'active'", [a.ws])).rows[0].n).toBe(3);
    await expect(
      pool.query("insert into public.social_accounts (workspace_id, platform, external_account_id, display_name) values ($1,'instagram','i2','x')", [a.ws]),
    ).rejects.toThrow("plan limit");
  });
});

describe("gestão da assinatura (portal, cancelamento, reativação, faturas)", () => {
  class FakeManage extends FakeStripe implements ManageGateway {
    portals: { customer: string; flow?: { type: string; subscription: string } }[] = [];
    updates: { id: string; cancel: boolean }[] = [];
    failUpdate = false;
    invoices: InvoiceLike[] = [];
    async setCancelAtPeriodEnd(id: string, cancel: boolean) {
      if (this.failUpdate) throw new Error("Stripe indisponível (simulado)");
      this.updates.push({ id, cancel });
      this.subs.get(id)!.cancel_at_period_end = cancel;
    }
    async createPortalSession(a: { customer: string; returnUrl: string; flow?: { type: "subscription_update" | "subscription_cancel"; subscription: string } }) {
      this.portals.push({ customer: a.customer, flow: a.flow });
      return `https://billing.stripe.test/p/${this.portals.length}`;
    }
    async listInvoices(customer: string) {
      return this.invoices.filter((i) => i.id.startsWith(customer));
    }
  }
  const stripe = new FakeManage();
  const deps = { stripe, db, livemode: false };

  async function paid(name: string) {
    const a = await newWs(name);
    const { subId } = await buy(stripe, a, "tbusiness");
    await deliver(stripe, event("customer.subscription.created", { id: subId }));
    return { ...a, subId, customer: (await sub(a.ws)).stripe_customer_id as string };
  }

  it("portal: só owner/admin; cliente e assinatura vêm do banco; troca de plano abre o fluxo da assinatura vigente", async () => {
    const a = await paid("Portal");
    const editor = await createUser({ email: uniqueEmail("pe") });
    const outsider = (await newWs("Fora portal")).owner;
    await pool.query("update public.subscriptions set limits = '{\"seats\": 10}' where workspace_id = $1", [a.ws]);
    await addMember(a.ws, editor, "editor");
    for (const u of [editor, outsider]) {
      await expect(portalUrl(deps, { workspaceId: a.ws, userId: u, intent: "manage", returnUrl: SITE })).rejects.toMatchObject({ code: "forbidden" });
    }
    await portalUrl(deps, { workspaceId: a.ws, userId: a.owner, intent: "change_plan", returnUrl: SITE });
    await portalUrl(deps, { workspaceId: a.ws, userId: a.owner, intent: "payment_method", returnUrl: SITE });
    expect(stripe.portals).toEqual([
      { customer: a.customer, flow: { type: "subscription_update", subscription: a.subId } },
      { customer: a.customer, flow: undefined },
    ]);
    const none = await newWs("Sem cliente");
    await expect(portalUrl(deps, { workspaceId: none.ws, userId: none.owner, intent: "manage", returnUrl: SITE })).rejects.toMatchObject({ code: "not_found" });
  });

  it("cancelar ao fim do período e reativar: estado relido e aplicado na hora; repetir não chama a Stripe de novo", async () => {
    const a = await paid("Cancelar");
    expect(await setRenewal(deps, { workspaceId: a.ws, userId: a.owner, cancel: true })).toBe("done");
    expect(await sub(a.ws)).toMatchObject({ plan: "tbusiness", cancel_at_period_end: true });
    expect(await setRenewal(deps, { workspaceId: a.ws, userId: a.owner, cancel: true })).toBe("unchanged");
    expect(await setRenewal(deps, { workspaceId: a.ws, userId: a.owner, cancel: false })).toBe("done");
    expect(await sub(a.ws)).toMatchObject({ plan: "tbusiness", cancel_at_period_end: false });
    expect(stripe.updates.filter((u) => u.id === a.subId)).toEqual([{ id: a.subId, cancel: true }, { id: a.subId, cancel: false }]);
  });

  it("cancelar: editor/leitor recusados; sem assinatura ativa: erro claro; Stripe fora: nada muda", async () => {
    const a = await paid("Cancelar perm");
    const viewer = await createUser({ email: uniqueEmail("cv") });
    await pool.query("update public.subscriptions set limits = '{\"seats\": 10}' where workspace_id = $1", [a.ws]);
    await addMember(a.ws, viewer, "viewer");
    await expect(setRenewal(deps, { workspaceId: a.ws, userId: viewer, cancel: true })).rejects.toMatchObject({ code: "forbidden" });
    stripe.failUpdate = true;
    await expect(setRenewal(deps, { workspaceId: a.ws, userId: a.owner, cancel: true })).rejects.toMatchObject({ code: "provider" });
    stripe.failUpdate = false;
    expect((await sub(a.ws)).cancel_at_period_end).toBe(false);
    const free = await newWs("Grátis");
    await expect(setRenewal(deps, { workspaceId: free.ws, userId: free.owner, cancel: true })).rejects.toMatchObject({ code: "not_found" });
  });

  it("troca de plano feita no portal (upgrade e downgrade) chega pelo webhook e muda limites; contas acima ficam", async () => {
    const a = await paid("Troca portal");
    const s = stripe.subs.get(a.subId)!;
    s.items.data[0]!.price = structuredClone(PRICES.price_tpremiumM!); // upgrade
    await deliver(stripe, event("customer.subscription.updated", { id: a.subId }));
    expect((await sub(a.ws)).plan).toBe("tpremium");
    expect((await limits(a.ws)).social_accounts).toBe(25);
    for (let i = 0; i < 6; i++) {
      await pool.query("insert into public.social_accounts (workspace_id, platform, external_account_id, display_name) values ($1,'instagram',$2,'x')", [a.ws, `up${i}`]);
    }
    s.items.data[0]!.price = structuredClone(PRICES.price_tbusinessY!); // downgrade + periodicidade anual
    await deliver(stripe, event("customer.subscription.updated", { id: a.subId }));
    const after = (await pool.query("select plan, billing_interval from public.subscriptions where workspace_id = $1", [a.ws])).rows[0];
    expect(after).toEqual({ plan: "tbusiness", billing_interval: "year" });
    expect((await pool.query("select count(*)::int n from public.social_accounts where workspace_id = $1 and status = 'active'", [a.ws])).rows[0].n).toBe(6);
    const e = (await asUser(a.owner, (d) => d.query("select public.workspace_entitlements($1) as e", [a.ws]))).rows[0].e;
    expect(e.over_limit).toEqual(expect.arrayContaining([expect.objectContaining({ key: "social_accounts", used: 6, limit: 4 })]));
  });

  it("faturas: só do cliente deste workspace", async () => {
    const a = await paid("Faturas");
    const b = await paid("Faturas B");
    stripe.invoices = [
      { id: `${a.customer}_in1`, number: "A-1", created: 1, status: "paid", total: 1111, currency: "brl", hosted_invoice_url: "https://invoice.stripe.test/a1" },
      { id: `${b.customer}_in1`, number: "B-1", created: 1, status: "paid", total: 1111, currency: "brl", hosted_invoice_url: "https://invoice.stripe.test/b1" },
    ];
    const got = await listInvoices(deps, { workspaceId: a.ws, userId: a.owner });
    expect(got.map((i) => i.number)).toEqual(["A-1"]);
    await expect(listInvoices(deps, { workspaceId: a.ws, userId: b.owner })).rejects.toMatchObject({ code: "forbidden" });
  });
});
