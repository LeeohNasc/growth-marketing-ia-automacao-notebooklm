import "server-only";
import Stripe from "stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { timingSafeEqual } from "node:crypto";
import type { BillingDb } from "./core";
import type { ManageDb, ManageGateway } from "./manage";
import { pgStyleBillingDb, type Rpc } from "./db";

/**
 * Configuração e adaptadores do servidor. Segredos SOMENTE no servidor (nunca NEXT_PUBLIC_).
 * Preços NÃO vêm de variáveis: ficam em billing_prices (banco, só servidor).
 * Chave de produção (sk_live_/rk_live_) é RECUSADA, salvo BILLING_ALLOW_LIVE=true — que exige
 * autorização explícita (cobrança real).
 */
export function billingConfig() {
  const secret = process.env.STRIPE_SECRET_KEY ?? "";
  const testKey = /^(sk|rk)_test_/.test(secret);
  const liveKey = /^(sk|rk)_live_/.test(secret);
  const liveAllowed = liveKey && process.env.BILLING_ALLOW_LIVE === "true";
  return {
    configured: (testKey || liveAllowed) && createAdminClient() !== null,
    livemode: liveAllowed,
    liveKeyRejected: liveKey && !liveAllowed,
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? "",
  };
}

/** STRIPE_API_BASE=http://127.0.0.1:PORT — aceito SOMENTE com chave de teste e host local (nunca em produção). */
function localStripeHost(secret: string): { host?: string; port?: number; protocol?: "http" | "https" } {
  const raw = process.env.STRIPE_API_BASE;
  if (!raw || !/^(sk|rk)_test_/.test(secret)) return {};
  try {
    const u = new URL(raw);
    if (!["127.0.0.1", "localhost"].includes(u.hostname)) return {};
    return { host: u.hostname, port: Number(u.port || 80), protocol: u.protocol === "https:" ? "https" : "http" };
  } catch {
    return {};
  }
}

let client: Stripe | null = null;
export function stripeClient(): Stripe {
  const secret = process.env.STRIPE_SECRET_KEY ?? "";
  if (!billingConfig().configured) throw new Error("Stripe não configurada.");
  client ??= new Stripe(secret, {
    appInfo: { name: "Zellon AI" },
    maxNetworkRetries: 2,
    // Teste local ponta a ponta: Stripe simulada em localhost (só com chave de teste e host local).
    ...localStripeHost(secret),
    // Ambientes atrás de proxy HTTP: STRIPE_HTTP_CLIENT=fetch (padrão: cliente https do SDK).
    ...(process.env.STRIPE_HTTP_CLIENT === "fetch" ? { httpClient: Stripe.createFetchHttpClient() } : {}),
  });
  return client;
}

export function stripeGateway(stripe: Stripe = stripeClient()): ManageGateway {
  return {
    retrievePrice: async (id) => {
      const p = await stripe.prices.retrieve(id);
      return { id: p.id, active: p.active, currency: p.currency, unit_amount: p.unit_amount, type: p.type, livemode: p.livemode, recurring: p.recurring };
    },
    retrieveSubscription: async (id) => {
      const s = await stripe.subscriptions.retrieve(id);
      return {
        id: s.id,
        status: s.status,
        customer: typeof s.customer === "string" ? s.customer : s.customer.id,
        metadata: s.metadata,
        cancel_at_period_end: s.cancel_at_period_end,
        trial_end: s.trial_end,
        items: {
          data: s.items.data.map((it) => ({
            current_period_end: it.current_period_end,
            price: {
              id: it.price.id,
              active: it.price.active,
              currency: it.price.currency,
              unit_amount: it.price.unit_amount,
              type: it.price.type,
              livemode: it.price.livemode,
              recurring: it.price.recurring,
            },
          })),
        },
      };
    },
    cancelSubscription: async (id) => {
      await stripe.subscriptions.cancel(id);
    },
    createCustomer: async ({ workspaceId }, idempotencyKey) =>
      (await stripe.customers.create({ metadata: { workspace_id: workspaceId } }, { idempotencyKey })).id,
    createCheckoutSession: async (a, idempotencyKey) => {
      const s = await stripe.checkout.sessions.create(
        {
          mode: "subscription",
          customer: a.customer,
          client_reference_id: a.workspaceId,
          line_items: [{ price: a.price, quantity: 1 }],
          metadata: { workspace_id: a.workspaceId, checkout_id: a.checkoutId, plan: a.plan, interval: a.interval },
          subscription_data: { metadata: { workspace_id: a.workspaceId, checkout_id: a.checkoutId, plan: a.plan } },
          success_url: a.successUrl,
          cancel_url: a.cancelUrl,
          expires_at: a.expiresAt,
          locale: "pt-BR",
          // Cobrança SEMPRE em BRL: sem conversão automática de moeda pela localização do comprador
          // (Adaptive Pricing ligado na conta mostraria e cobraria em USD/outra moeda pelo câmbio).
          adaptive_pricing: { enabled: false },
        },
        { idempotencyKey },
      );
      if (!s.url) throw new Error("Checkout sem URL");
      return { id: s.id, url: s.url, expires_at: s.expires_at };
    },
    expireCheckoutSession: async (id) => {
      await stripe.checkout.sessions.expire(id);
    },
      setCancelAtPeriodEnd: async (id, cancel, idempotencyKey) => {
      await stripe.subscriptions.update(id, { cancel_at_period_end: cancel }, { idempotencyKey });
    },
    createPortalSession: async ({ customer, returnUrl, flow }) => {
      const s = await stripe.billingPortal.sessions.create({
        customer,
        return_url: returnUrl,
        locale: "pt-BR",
        configuration: process.env.STRIPE_PORTAL_CONFIGURATION || undefined,
        ...(flow
          ? {
              flow_data:
                flow.type === "subscription_update"
                  ? { type: "subscription_update", subscription_update: { subscription: flow.subscription }, after_completion: { type: "redirect", redirect: { return_url: returnUrl } } }
                  : { type: "subscription_cancel", subscription_cancel: { subscription: flow.subscription }, after_completion: { type: "redirect", redirect: { return_url: returnUrl } } },
            }
          : {}),
      });
      return s.url;
    },
    listInvoices: async (customer, limit) => {
      const list = await stripe.invoices.list({ customer, limit });
      return list.data.map((i) => ({
        id: i.id ?? "",
        number: i.number,
        created: i.created,
        status: i.status,
        total: i.total,
        currency: i.currency,
        hosted_invoice_url: i.hosted_invoice_url ?? null,
      }));
    },
  };
}

/** Banco via service role (funções billing_*; nenhuma é executável pelo navegador). */
export function supabaseBillingDb(): BillingDb & ManageDb {
  const admin = createAdminClient();
  if (!admin) throw new Error("SUPABASE_SERVICE_ROLE_KEY ausente.");
  const rpc: Rpc = async (fn, args) => {
    const { data, error } = await (admin.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>)(fn, args);
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return data;
  };
  return pgStyleBillingDb(rpc);
}

/** Rejeita POST de outra origem (CSRF) nas rotas de cobrança acionadas por formulário. */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const site = process.env.NEXT_PUBLIC_SITE_URL;
  if (!origin || !site) return false;
  try {
    return new URL(origin).origin === new URL(site).origin;
  } catch {
    return false;
  }
}

/** Token do agendador da reconciliação (comparação em tempo constante). */
/**
 * Aceita o token manual (BILLING_RECONCILE_TOKEN) ou o segredo do agendador da Vercel (CRON_SECRET, que a Vercel envia
 * como Bearer nas execuções agendadas). Cada um precisa ter ≥ 32 caracteres; comparação em tempo constante.
 */
export function reconcileTokenOk(request: Request): boolean {
  const got = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  return [process.env.BILLING_RECONCILE_TOKEN ?? "", process.env.CRON_SECRET ?? ""].some(
    (expected) => expected.length >= 32 && got.length === expected.length && timingSafeEqual(Buffer.from(got), Buffer.from(expected)),
  );
}
