/**
 * Gestão da assinatura (owner/admin). Os IDs da Stripe vêm do BANCO (billing_manage_context, que confere a
 * permissão), nunca do navegador. Mudanças de estado são confirmadas pela Stripe e aplicadas pelo mesmo
 * syncSubscription do webhook (relê a assinatura), então a tela reflete o estado real na hora.
 *
 * Política (configurável no portal da Stripe; sujeita a aprovação comercial):
 * - Troca de plano/periodicidade: portal da Stripe (fluxo subscription_update), com prorrateamento.
 *   Aumento vale na hora; redução agendada para o fim do período (configuração do portal).
 * - Cancelamento: ao fim do período pago (cancel_at_period_end). Reativação permitida até essa data.
 * - Cartão e faturas: portal da Stripe (nenhum dado de cartão passa pela Zellon AI).
 */
import { BillingError, syncSubscription, type BillingDb, type StripeGateway } from "./core";

export type ManageContext = {
  customer_id: string | null;
  subscription_id: string | null;
  provider_status: string | null;
  cancel_at_period_end: boolean;
  plan: string;
  interval: string | null;
};

export type InvoiceLike = {
  id: string;
  number: string | null;
  created: number;
  status: string | null;
  total: number;
  currency: string;
  hosted_invoice_url: string | null;
};

export interface ManageGateway extends StripeGateway {
  setCancelAtPeriodEnd(subscriptionId: string, cancel: boolean, idempotencyKey: string): Promise<void>;
  createPortalSession(a: { customer: string; returnUrl: string; flow?: { type: "subscription_update" | "subscription_cancel"; subscription: string } }): Promise<string>;
  listInvoices(customer: string, limit: number): Promise<InvoiceLike[]>;
}

export interface ManageDb {
  manageContext(workspaceId: string, userId: string): Promise<ManageContext>;
}

type Deps = { stripe: ManageGateway; db: BillingDb & ManageDb; livemode: boolean; now?: () => number };

const ACTIVE = ["active", "trialing", "past_due"];

async function context(deps: Deps, workspaceId: string, userId: string): Promise<ManageContext> {
  try {
    return await deps.db.manageContext(workspaceId, userId);
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "42501") throw new BillingError("forbidden", "Somente o proprietário ou um administrador pode gerenciar a assinatura.");
    if (code === "P0002") throw new BillingError("not_found", "Workspace não encontrado.");
    throw err;
  }
}

export type PortalIntent = "manage" | "change_plan" | "payment_method" | "invoices";

/** URL do portal da Stripe. "change_plan" abre direto a troca de plano da assinatura vigente. */
export async function portalUrl(deps: Deps, a: { workspaceId: string; userId: string; intent: PortalIntent; returnUrl: string }): Promise<string> {
  const ctx = await context(deps, a.workspaceId, a.userId);
  if (!ctx.customer_id) throw new BillingError("not_found", "Este workspace não tem assinatura para gerenciar.");
  const flow =
    a.intent === "change_plan" && ctx.subscription_id && ctx.provider_status && ACTIVE.includes(ctx.provider_status)
      ? { type: "subscription_update" as const, subscription: ctx.subscription_id }
      : undefined;
  try {
    return await deps.stripe.createPortalSession({ customer: ctx.customer_id, returnUrl: a.returnUrl, flow });
  } catch {
    throw new BillingError("provider", "Não foi possível abrir o gerenciamento da assinatura agora.");
  }
}

/** Cancelar ao fim do período (reactivate=false) ou desfazer o cancelamento agendado (true). Idempotente. */
export async function setRenewal(deps: Deps, a: { workspaceId: string; userId: string; cancel: boolean }): Promise<"done" | "unchanged"> {
  const ctx = await context(deps, a.workspaceId, a.userId);
  if (!ctx.subscription_id || !ctx.provider_status || !ACTIVE.includes(ctx.provider_status)) {
    throw new BillingError("not_found", "Este workspace não tem assinatura ativa.");
  }
  if (ctx.cancel_at_period_end === a.cancel) return "unchanged";
  try {
    // Chave nova por ação (o SDK reaproveita a mesma chave nas próprias retentativas de rede).
    await deps.stripe.setCancelAtPeriodEnd(ctx.subscription_id, a.cancel, `cf-renewal-${ctx.subscription_id}-${crypto.randomUUID()}`);
  } catch {
    throw new BillingError("provider", "Não foi possível falar com o serviço de pagamento agora. Nada mudou.");
  }
  // Reflete já o estado confirmado pela Stripe (o webhook fará o mesmo, de forma idempotente).
  await syncSubscription(deps, ctx.subscription_id).catch(() => undefined);
  return "done";
}

/** Últimas faturas do cliente (somente leitura; links hospedados pela Stripe). */
export async function listInvoices(deps: Deps, a: { workspaceId: string; userId: string; limit?: number }): Promise<InvoiceLike[]> {
  const ctx = await context(deps, a.workspaceId, a.userId);
  if (!ctx.customer_id) return [];
  return deps.stripe.listInvoices(ctx.customer_id, Math.min(a.limit ?? 12, 24));
}
