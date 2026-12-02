/**
 * Núcleo da cobrança (Stripe Checkout + Billing). Sem Next.js nem cliente Supabase: recebe um gateway
 * da Stripe e um "db" (funções billing_* do banco). A MESMA lógica roda no servidor e nos testes
 * (Postgres real + Stripe falsa).
 *
 * Regras:
 * - O navegador só escolhe {plano, intervalo}. O preço (price_…, valor, moeda) vem do CATÁLOGO NO BANCO
 *   (billing_prices, só servidor) e é conferido na Stripe antes do checkout e antes de ativar.
 * - O plano só muda pelo webhook autenticado, a partir do estado RELIDO na Stripe (eventos repetidos ou
 *   fora de ordem não importam). Plano e versão são derivados do preço NO BANCO. Voltar à página de
 *   sucesso não muda nada.
 * - Vínculo workspace ↔ cliente Stripe gravado no servidor no início do checkout (nunca por e-mail).
 * - Modo: chave de teste ⇒ só eventos/preços de teste (livemode=false).
 */

export type BillingInterval = "month" | "year";

export type PriceLike = {
  id: string;
  active: boolean;
  currency: string;
  unit_amount: number | null;
  type: string;
  livemode?: boolean;
  recurring: { interval: string; interval_count: number } | null;
};

export type SubscriptionLike = {
  id: string;
  status: string;
  customer: string | { id: string };
  metadata: Record<string, string> | null;
  cancel_at_period_end: boolean;
  trial_end?: number | null;
  items: { data: { id?: string; price: PriceLike; current_period_end?: number | null }[] };
};

export type StripeEventLike = {
  id: string;
  type: string;
  created: number;
  livemode: boolean;
  data: { object: Record<string, unknown> & { id?: string } };
};

export interface StripeGateway {
  retrievePrice(id: string): Promise<PriceLike>;
  retrieveSubscription(id: string): Promise<SubscriptionLike>;
  cancelSubscription(id: string): Promise<void>;
  createCustomer(args: { workspaceId: string }, idempotencyKey: string): Promise<string>;
  createCheckoutSession(
    args: {
      customer: string;
      price: string;
      workspaceId: string;
      checkoutId: string;
      plan: string;
      interval: BillingInterval;
      successUrl: string;
      cancelUrl: string;
      expiresAt: number;
    },
    idempotencyKey: string,
  ): Promise<{ id: string; url: string; expires_at: number }>;
  expireCheckoutSession(id: string): Promise<void>;
}

export type BeginResult =
  | { action: "manage"; customer_id: string | null }
  | { action: "reuse"; checkout_id: string; url: string }
  | { action: "replace"; checkout_id: string; session_id: string }
  | { action: "create"; checkout_id: string; customer_id: string | null; price_id: string; amount: number; currency: string };

export type PriceRow = {
  price_row_id: string;
  plan: string;
  plan_version_id: string;
  interval: BillingInterval;
  amount: number;
  currency: string;
  livemode: boolean;
  active: boolean;
};

export interface BillingDb {
  beginCheckout(a: { workspaceId: string; userId: string; plan: string; interval: BillingInterval; livemode: boolean }): Promise<BeginResult>;
  setCustomer(workspaceId: string, customerId: string): Promise<void>;
  checkoutUpdate(checkoutId: string, status: string, session?: string, url?: string, expiresAt?: string): Promise<void>;
  checkoutBySession(sessionId: string, status: string): Promise<void>;
  eventBegin(e: { id: string; type: string; created: string; livemode: boolean; objectId: string | null }): Promise<"process" | "skip" | "busy">;
  eventFinish(id: string, status: "processed" | "ignored" | "failed", workspaceId?: string | null, note?: string | null): Promise<void>;
  priceLookup(stripePriceId: string): Promise<PriceRow | null>;
  applySubscription(a: {
    workspaceId: string;
    customerId: string;
    subscriptionId: string;
    priceId: string;
    providerStatus: string;
    periodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    observedAt: string;
    trialEnd: string | null;
  }): Promise<string>;
  workspaceForCustomer(customerId: string): Promise<string | null>;
  reconcileCandidates(limit: number): Promise<{ workspace_id: string; stripe_subscription_id: string }[]>;
}

export type BillingErrorCode = "plan_unavailable" | "price_misconfigured" | "forbidden" | "in_progress" | "not_found" | "provider";

export class BillingError extends Error {
  constructor(
    public code: BillingErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export function isInterval(v: unknown): v is BillingInterval {
  return v === "month" || v === "year";
}
/** Código de plano bem formado (a existência e se é vendável são decididas no banco). */
export function isPlanCode(v: unknown): v is string {
  return typeof v === "string" && /^[a-z][a-z0-9_]{1,30}$/.test(v);
}

// ---------------------------------------------------------------------------
// Preço da Stripe × catálogo do banco
// ---------------------------------------------------------------------------
export function priceMatches(
  price: PriceLike,
  expected: { amount: number; currency: string; interval: BillingInterval; livemode: boolean },
): string | null {
  if (!price.active) return "preço inativo na Stripe";
  if (price.type !== "recurring" || !price.recurring) return "preço não recorrente";
  if (price.currency.toLowerCase() !== expected.currency.toLowerCase()) return `moeda ${price.currency} (esperado ${expected.currency})`;
  if (price.unit_amount !== expected.amount) return `valor ${price.unit_amount} (esperado ${expected.amount})`;
  if (price.recurring.interval !== expected.interval || price.recurring.interval_count !== 1) {
    return `recorrência ${price.recurring.interval_count}×${price.recurring.interval} (esperado 1×${expected.interval})`;
  }
  if (price.livemode !== undefined && price.livemode !== expected.livemode) return "modo (teste/produção) diferente";
  return null;
}

/** Na ATIVAÇÃO o preço pode ter sido desativado depois da compra (assinante antigo): não exige `active`. */
function priceMatchesForExisting(price: PriceLike, row: PriceRow): string | null {
  return priceMatches({ ...price, active: true }, { amount: row.amount, currency: row.currency, interval: row.interval, livemode: row.livemode });
}

// ---------------------------------------------------------------------------
// Checkout
// ---------------------------------------------------------------------------
export type CheckoutOutcome = { kind: "redirect"; url: string } | { kind: "manage" };
type CheckoutDeps = { stripe: StripeGateway; db: BillingDb; livemode: boolean; now?: () => number };

const pgCode = (err: unknown) => (err as { code?: string }).code;

async function begin(deps: CheckoutDeps, a: { userId: string; workspaceId: string; plan: string; interval: BillingInterval }) {
  try {
    return await deps.db.beginCheckout({ ...a, livemode: deps.livemode });
  } catch (err) {
    const code = pgCode(err);
    if (code === "42501") throw new BillingError("forbidden", "Somente o proprietário ou um administrador pode alterar o plano.");
    if (code === "22023") throw new BillingError("plan_unavailable", "Este plano ainda não está disponível para assinatura.");
    if (code === "55P03") throw new BillingError("in_progress", "Já existe um pagamento sendo aberto para este workspace. Aguarde alguns segundos.");
    if (code === "P0002") throw new BillingError("not_found", "Workspace não encontrado.");
    throw err;
  }
}

export async function startCheckout(
  deps: CheckoutDeps,
  a: { userId: string; workspaceId: string; slug: string; plan: string; interval: BillingInterval; siteUrl: string },
): Promise<CheckoutOutcome> {
  if (!isPlanCode(a.plan) || !isInterval(a.interval)) throw new BillingError("plan_unavailable", "Plano inválido.");
  let begun = await begin(deps, a);
  if (begun.action === "replace") {
    // Havia um checkout aberto para OUTRO preço: encerra-o na Stripe antes de abrir o novo.
    await deps.stripe.expireCheckoutSession(begun.session_id).catch(() => undefined);
    await deps.db.checkoutUpdate(begun.checkout_id, "expired");
    begun = await begin(deps, a);
  }
  if (begun.action === "manage") return { kind: "manage" };
  if (begun.action === "reuse") return { kind: "redirect", url: begun.url };
  if (begun.action !== "create") throw new BillingError("in_progress", "Já existe um checkout em andamento para este workspace.");

  const checkoutId = begun.checkout_id;
  try {
    let price: PriceLike;
    try {
      price = await deps.stripe.retrievePrice(begun.price_id);
    } catch {
      throw new BillingError("price_misconfigured", "Preço do plano não encontrado na Stripe.");
    }
    const mismatch = priceMatches(price, { amount: begun.amount, currency: begun.currency, interval: a.interval, livemode: deps.livemode });
    if (mismatch) throw new BillingError("price_misconfigured", `Preço configurado não confere: ${mismatch}.`);

    let customer = begun.customer_id;
    if (!customer) {
      customer = await deps.stripe.createCustomer({ workspaceId: a.workspaceId }, `cf-customer-${a.workspaceId}`);
      await deps.db.setCustomer(a.workspaceId, customer);
    }
    const base = new URL(`/w/${encodeURIComponent(a.slug)}/billing`, a.siteUrl);
    const nowS = Math.floor((deps.now?.() ?? Date.now()) / 1000);
    const session = await deps.stripe.createCheckoutSession(
      {
        customer,
        price: begun.price_id,
        workspaceId: a.workspaceId,
        checkoutId,
        plan: a.plan,
        interval: a.interval,
        successUrl: `${base.toString()}?checkout=success`,
        cancelUrl: `${base.toString()}?checkout=canceled`,
        expiresAt: nowS + 31 * 60, // mínimo da Stripe: 30 min
      },
      `cf-checkout-${checkoutId}`,
    );
    await deps.db.checkoutUpdate(checkoutId, "open", session.id, session.url, new Date(session.expires_at * 1000).toISOString());
    return { kind: "redirect", url: session.url };
  } catch (err) {
    await deps.db.checkoutUpdate(checkoutId, "failed").catch(() => undefined);
    if (err instanceof BillingError) throw err;
    throw new BillingError("provider", "Não foi possível abrir o pagamento. Tente novamente.");
  }
}

// ---------------------------------------------------------------------------
// Webhook
// ---------------------------------------------------------------------------
export type WebhookOutcome = { http: 200 | 409 | 500; result: string };
type SyncDeps = { stripe: StripeGateway; db: BillingDb; livemode: boolean; now?: () => number };

const SUBSCRIPTION_EVENTS = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "customer.subscription.trial_will_end",
]);
const INVOICE_EVENTS = new Set(["invoice.paid", "invoice.payment_failed", "invoice.payment_succeeded", "invoice.payment_action_required"]);

const idOf = (v: unknown): string | null =>
  typeof v === "string" ? v : v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string" ? (v as { id: string }).id : null;

/** Assinatura de uma fatura (API atual: parent.subscription_details.subscription; antiga: invoice.subscription). */
export function invoiceSubscriptionId(invoice: Record<string, unknown>): string | null {
  const parent = invoice.parent as { subscription_details?: { subscription?: unknown } | null } | null | undefined;
  return idOf(parent?.subscription_details?.subscription) ?? idOf(invoice.subscription);
}

type Handled = { status: "processed" | "ignored"; workspaceId?: string | null; note?: string };

export async function handleStripeEvent(deps: SyncDeps, event: StripeEventLike): Promise<WebhookOutcome> {
  const obj = event.data.object ?? {};
  const state = await deps.db.eventBegin({
    id: event.id,
    type: event.type,
    created: new Date(event.created * 1000).toISOString(),
    livemode: event.livemode,
    objectId: typeof obj.id === "string" ? obj.id : null,
  });
  if (state === "skip") return { http: 200, result: "duplicate" };
  if (state === "busy") return { http: 409, result: "busy" }; // a Stripe reenvia depois

  try {
    const out: Handled =
      event.livemode !== deps.livemode
        ? { status: "ignored", note: event.livemode ? "evento de produção recusado (integração em modo de teste)" : "evento de teste recusado em produção" }
        : await dispatch(deps, event, obj);
    await deps.db.eventFinish(event.id, out.status, out.workspaceId ?? null, out.note ?? null);
    return { http: 200, result: out.note ?? out.status };
  } catch (err) {
    // Falha temporária (Stripe/banco): registra e devolve 500 para a Stripe tentar de novo.
    await deps.db.eventFinish(event.id, "failed", null, safeNote(err)).catch(() => undefined);
    return { http: 500, result: "failed" };
  }
}

/** Nota de diagnóstico sem dados sensíveis (só a classe e o código do erro). */
function safeNote(err: unknown): string {
  const e = err as { name?: string; code?: string; message?: string };
  return `${e.name ?? "Error"}${e.code ? ` ${e.code}` : ""}: ${(e.message ?? "").replace(/(sk|rk|whsec|pi|cus|sub|cs|in)_[A-Za-z0-9_]+/g, "$1_…").slice(0, 200)}`;
}

async function dispatch(deps: SyncDeps, event: StripeEventLike, obj: Record<string, unknown>): Promise<Handled> {
  const t = event.type;
  if (t === "checkout.session.completed" || t === "checkout.session.async_payment_succeeded" || t === "checkout.session.async_payment_failed") {
    if (typeof obj.id === "string") await deps.db.checkoutBySession(obj.id, t.endsWith("failed") ? "failed" : "completed");
    const sub = idOf(obj.subscription);
    if (!sub) return { status: "ignored", note: "checkout sem assinatura" };
    return syncSubscription(deps, sub);
  }
  if (t === "checkout.session.expired") {
    if (typeof obj.id === "string") await deps.db.checkoutBySession(obj.id, "expired");
    return { status: "processed", note: "checkout expirado/cancelado: nada liberado" };
  }
  if (SUBSCRIPTION_EVENTS.has(t)) {
    const sub = idOf(obj.id);
    return sub ? syncSubscription(deps, sub) : { status: "ignored", note: "evento sem assinatura" };
  }
  if (INVOICE_EVENTS.has(t)) {
    const sub = invoiceSubscriptionId(obj);
    return sub ? syncSubscription(deps, sub) : { status: "ignored", note: "fatura sem assinatura" };
  }
  return { status: "ignored", note: `tipo não tratado: ${t}` };
}

/** Relê a assinatura na Stripe e aplica ao workspace vinculado ao CLIENTE (não ao e-mail). */
export async function syncSubscription(deps: SyncDeps, subscriptionId: string): Promise<Handled> {
  const observedAt = new Date(deps.now?.() ?? Date.now()).toISOString();
  const sub = await deps.stripe.retrieveSubscription(subscriptionId);
  const customer = idOf(sub.customer);
  if (!customer) return { status: "ignored", note: "assinatura sem cliente" };
  const workspaceId = await deps.db.workspaceForCustomer(customer);
  if (!workspaceId) return { status: "ignored", note: "cliente não vinculado a workspace" };
  const metaWs = sub.metadata?.workspace_id;
  if (metaWs && metaWs !== workspaceId) return { status: "ignored", workspaceId, note: "metadados apontam outro workspace: recusado" };
  if (sub.items.data.length !== 1) return { status: "ignored", workspaceId, note: "assinatura com itens inesperados" };
  const item = sub.items.data[0]!;
  const row = await deps.db.priceLookup(item.price.id);
  if (!row) return { status: "ignored", workspaceId, note: "preço fora do catálogo: nada liberado" };
  if (row.livemode !== deps.livemode) return { status: "ignored", workspaceId, note: "preço de outro modo (teste/produção): nada liberado" };
  const mismatch = priceMatchesForExisting(item.price, row);
  if (mismatch) return { status: "ignored", workspaceId, note: `preço contratado não confere (${mismatch}): nada liberado` };

  const result = await deps.db.applySubscription({
    workspaceId,
    customerId: customer,
    subscriptionId: sub.id,
    priceId: item.price.id,
    providerStatus: sub.status,
    periodEnd: item.current_period_end ? new Date(item.current_period_end * 1000).toISOString() : null,
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
    observedAt,
    trialEnd: sub.trial_end ? new Date(sub.trial_end * 1000).toISOString() : null,
  });
  if (result === "duplicate") {
    // Segunda assinatura paga no mesmo workspace (ex.: duas abas antigas): mantém a vigente e cancela esta.
    await deps.stripe.cancelSubscription(sub.id);
    return { status: "processed", workspaceId, note: `assinatura duplicada cancelada` };
  }
  return { status: "processed", workspaceId, note: `${result}: ${row.plan}/${sub.status}` };
}

// ---------------------------------------------------------------------------
// Reconciliação (recuperação após falhas/eventos perdidos)
// ---------------------------------------------------------------------------
export async function reconcileSubscriptions(deps: SyncDeps, limit = 50): Promise<{ checked: number; failed: number; results: string[] }> {
  const rows = await deps.db.reconcileCandidates(limit);
  let failed = 0;
  const results: string[] = [];
  for (const r of rows) {
    try {
      const out = await syncSubscription(deps, r.stripe_subscription_id);
      results.push(out.note ?? out.status);
    } catch {
      failed += 1;
      results.push("failed");
    }
  }
  return { checked: rows.length, failed, results };
}
