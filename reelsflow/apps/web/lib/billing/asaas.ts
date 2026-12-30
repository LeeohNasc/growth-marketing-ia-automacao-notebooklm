/**
 * Cobrança com o Asaas (mercado brasileiro). Sem Next.js nem cliente Supabase: recebe um gateway do Asaas e as
 * funções billing_* do banco, para a mesma lógica rodar no servidor e nos testes (Postgres real + Asaas falso).
 *
 * Regras (as mesmas da integração Stripe):
 * - O navegador escolhe só {plano, intervalo, forma de pagamento}. O valor vem do catálogo no banco.
 * - O plano só muda a partir do estado RELIDO na API do Asaas (assinatura + cobranças). O webhook só avisa;
 *   entregas repetidas ou fora de ordem não mudam o resultado.
 * - Vínculo workspace ↔ cliente Asaas gravado no servidor no início do checkout (nunca por e-mail ou documento).
 * - Ambiente: chave de Sandbox ⇒ livemode = false. Produção exige ASAAS_ALLOW_LIVE explícito.
 */
import { createHash, timingSafeEqual } from "node:crypto";

export type AsaasBillingType = "PIX" | "BOLETO" | "CREDIT_CARD";
export type AsaasCycle = "MONTHLY" | "YEARLY";
export type AsaasPayment = {
  id: string;
  status: string;
  billingType: string;
  value: number;
  netValue?: number | null;
  dueDate: string; // YYYY-MM-DD
  paymentDate?: string | null;
  clientPaymentDate?: string | null;
  confirmedDate?: string | null;
  invoiceUrl?: string | null;
  subscription?: string | null;
  customer?: string;
  deleted?: boolean;
};
export type AsaasSubscription = {
  id: string;
  customer: string;
  status: string; // ACTIVE | INACTIVE | EXPIRED
  deleted?: boolean;
  value: number;
  cycle: string;
  billingType: string;
  nextDueDate?: string;
  externalReference?: string | null;
};
export interface AsaasGateway {
  createCustomer(a: { name: string; cpfCnpj: string; email?: string | null; externalReference: string }): Promise<string>;
  createSubscription(a: {
    customer: string;
    billingType: AsaasBillingType;
    valueCents: number;
    nextDueDate: string;
    cycle: AsaasCycle;
    description: string;
    externalReference: string;
  }): Promise<string>;
  getSubscription(id: string): Promise<AsaasSubscription>;
  listSubscriptionPayments(id: string): Promise<AsaasPayment[]>;
  deleteSubscription(id: string): Promise<void>;
}

export type AsaasState = "active" | "past_due" | "incomplete" | "canceled" | "unpaid";
export const PAID = new Set(["RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH", "DUNNING_RECEIVED"]);
export const REVERSED = new Set(["REFUNDED", "REFUND_REQUESTED", "REFUND_IN_PROGRESS", "CHARGEBACK_REQUESTED", "CHARGEBACK_DISPUTE", "AWAITING_CHARGEBACK_REVERSAL"]);
/** Carência após o vencimento da renovação: mantém o plano como "em atraso" antes de rebaixar. */
export const GRACE_DAYS = 7;

const DAY = 86_400_000;
/** Fim do dia em São Paulo (UTC−3, sem horário de verão desde 2019) de uma data AAAA-MM-DD. */
export function endOfDayBr(date: string): Date {
  return new Date(`${date}T23:59:59.999-03:00`);
}
export function todayBr(now: Date = new Date()): string {
  return new Date(now.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
}
export function addCycle(date: string, cycle: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const months = cycle === "YEARLY" ? 12 : 1;
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

/**
 * Estado da assinatura a partir do que a API devolve. Pago até o fim do ciclo da última cobrança paga; depois disso,
 * renovação vencida há até GRACE_DAYS = "em atraso" (mantém o plano); além disso = "inadimplente" (volta ao Starter,
 * sem apagar nada). Estorno/chargeback da cobrança que dava acesso = inadimplente na hora.
 */
export function deriveAsaasState(sub: AsaasSubscription, payments: AsaasPayment[], now: Date = new Date()) {
  const live = payments.filter((p) => !p.deleted).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const paid = live.filter((p) => PAID.has(p.status));
  const lastPaid = paid.at(-1) ?? null;
  const ended = Boolean(sub.deleted) || sub.status !== "ACTIVE";
  const periodEnd = lastPaid ? endOfDayBr(addCycle(lastPaid.dueDate, sub.cycle)) : null;
  const reversedAfter = live.some((p) => REVERSED.has(p.status) && (!lastPaid || p.dueDate >= lastPaid.dueDate));
  let state: AsaasState;
  if (reversedAfter) state = "unpaid";
  else if (!lastPaid || !periodEnd) state = ended ? "canceled" : "incomplete";
  else if (now < periodEnd) state = "active";
  else if (ended) state = "canceled";
  else if (now.getTime() < periodEnd.getTime() + GRACE_DAYS * DAY) {
    const overdue = live.some((p) => p.status === "OVERDUE" || (p.status === "PENDING" && endOfDayBr(p.dueDate) < now));
    state = overdue ? "past_due" : "active";
  } else state = "unpaid";
  return {
    state,
    periodEnd: periodEnd?.toISOString() ?? null,
    cancelAtPeriodEnd: ended && state === "active",
    valueCents: Math.round(sub.value * 100),
    cycle: sub.cycle,
    billingType: (["PIX", "BOLETO", "CREDIT_CARD"].includes(sub.billingType) ? sub.billingType : "UNDEFINED") as AsaasBillingType | "UNDEFINED",
  };
}

// ── CPF/CNPJ (validação local antes de enviar ao Asaas; o documento não é gravado no nosso banco) ──
export function normalizeDoc(v: string): string {
  return v.replace(/\D/g, "");
}
export function validCpfCnpj(raw: string): boolean {
  const d = normalizeDoc(raw);
  if (/^(\d)\1+$/.test(d)) return false;
  const digit = (base: string, weights: number[]) => {
    const s = base.split("").reduce((acc, n, i) => acc + Number(n) * weights[i]!, 0) % 11;
    return s < 2 ? 0 : 11 - s;
  };
  if (d.length === 11) {
    const w1 = [10, 9, 8, 7, 6, 5, 4, 3, 2];
    const d1 = (() => { const s = (d.slice(0, 9).split("").reduce((a, n, i) => a + Number(n) * w1[i]!, 0) * 10) % 11; return s === 10 ? 0 : s; })();
    const w2 = [11, 10, 9, 8, 7, 6, 5, 4, 3, 2];
    const d2 = (() => { const s = (d.slice(0, 10).split("").reduce((a, n, i) => a + Number(n) * w2[i]!, 0) * 10) % 11; return s === 10 ? 0 : s; })();
    return d1 === Number(d[9]) && d2 === Number(d[10]);
  }
  if (d.length === 14) {
    const c1 = digit(d.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    const c2 = digit(d.slice(0, 13), [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    return c1 === Number(d[12]) && c2 === Number(d[13]);
  }
  return false;
}

// ── Webhook ─────────────────────────────────────────────────────────────────
/** Compara o cabeçalho asaas-access-token com o segredo em tempo constante. Segredo curto (< 32) é recusado. */
export function asaasWebhookTokenOk(received: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < 32 || !received) return false;
  const a = createHash("sha256").update(received).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}
export type AsaasEvent = {
  id: string;
  event: string;
  dateCreated?: string;
  payment?: Partial<AsaasPayment> & { id?: string };
  subscription?: Partial<AsaasSubscription> & { id?: string };
};
export function parseAsaasEvent(raw: string): AsaasEvent | null {
  try {
    const e = JSON.parse(raw) as AsaasEvent;
    if (typeof e?.id !== "string" || typeof e?.event !== "string" || e.id.length > 120) return null;
    return e;
  } catch {
    return null;
  }
}

// ── Banco ───────────────────────────────────────────────────────────────────
export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>;
export type AsaasBegin =
  | { action: "manage"; provider: string }
  | { action: "reuse"; checkout_id: string; url: string }
  | { action: "replace"; checkout_id: string; subscription_id: string }
  | { action: "create"; checkout_id: string; customer_id: string | null; amount: number; currency: string; price_row_id: string; start_date: string | null };

export class AsaasBillingError extends Error {
  constructor(public code: string, message?: string) {
    super(message ?? code);
  }
}

export type AsaasDeps = { asaas: AsaasGateway; rpc: Rpc; livemode: boolean; now?: () => Date };

export async function startAsaasCheckout(
  deps: AsaasDeps,
  a: { userId: string; workspaceId: string; plan: string; interval: "month" | "year"; billingType: AsaasBillingType; name: string; cpfCnpj: string; email?: string | null },
): Promise<{ kind: "manage"; provider: string } | { kind: "redirect"; url: string }> {
  const begin = async () =>
    (await deps.rpc("billing_asaas_begin", {
      p_workspace: a.workspaceId, p_user: a.userId, p_plan: a.plan, p_interval: a.interval, p_livemode: deps.livemode, p_billing_type: a.billingType,
    })) as AsaasBegin;
  let b = await begin();
  if (b.action === "manage") return { kind: "manage", provider: b.provider };
  if (b.action === "reuse") return { kind: "redirect", url: b.url };
  if (b.action === "replace") {
    // Assinatura aberta e ainda não paga (outro plano/forma): remove no Asaas (cobranças pendentes somem) e recomeça.
    await deps.asaas.deleteSubscription(b.subscription_id);
    await deps.rpc("billing_asaas_checkout_update", { p_checkout: b.checkout_id, p_status: "expired", p_ref: null, p_url: null });
    b = await begin();
    if (b.action !== "create") throw new AsaasBillingError("busy");
  }
  if (b.action !== "create") throw new AsaasBillingError("busy");
  try {
    // Recontratação (D4): assinatura Asaas anterior estornada, inadimplente, cancelada ou nunca paga continua viva no
    // Asaas em alguns casos (ex.: estorno sem cancelar). Encerra antes de criar a nova, para não cobrar em dobro.
    // Assinatura paga e vigente nunca chega aqui (billing_asaas_begin devolve "manage" ou agenda a reativação).
    const prev = (await deps.rpc("billing_asaas_manage_context", { p_workspace: a.workspaceId, p_user: a.userId })) as {
      provider: string | null; subscription_id: string | null; provider_status: string | null;
    };
    if (prev?.provider === "asaas" && prev.subscription_id && ["unpaid", "canceled", "incomplete"].includes(prev.provider_status ?? "")) {
      const old = await deps.asaas.getSubscription(prev.subscription_id);
      if (!old.deleted && old.status === "ACTIVE") await deps.asaas.deleteSubscription(prev.subscription_id);
    }
    let customer = b.customer_id;
    if (!customer) {
      if (!a.name.trim() || !validCpfCnpj(a.cpfCnpj)) throw new AsaasBillingError("invalid_document");
      customer = await deps.asaas.createCustomer({ name: a.name.trim().slice(0, 120), cpfCnpj: normalizeDoc(a.cpfCnpj), email: a.email ?? null, externalReference: a.workspaceId });
      await deps.rpc("billing_asaas_set_customer", { p_workspace: a.workspaceId, p_customer: customer });
    }
    const sub = await deps.asaas.createSubscription({
      customer,
      billingType: a.billingType,
      valueCents: b.amount,
      nextDueDate: b.start_date ?? todayBr(deps.now?.()),
      cycle: a.interval === "year" ? "YEARLY" : "MONTHLY",
      description: `Zellon AI ${a.plan} ${a.interval === "year" ? "anual" : "mensal"}`,
      externalReference: `${a.workspaceId}:${b.checkout_id}`,
    });
    await deps.rpc("billing_asaas_checkout_update", { p_checkout: b.checkout_id, p_status: "open", p_ref: sub, p_url: null });
    const first = (await deps.asaas.listSubscriptionPayments(sub)).filter((p) => !p.deleted).sort((x, y) => x.dueDate.localeCompare(y.dueDate))[0];
    if (!first?.invoiceUrl || !/^https:\/\//.test(first.invoiceUrl)) throw new AsaasBillingError("provider", "sem link de pagamento");
    await deps.rpc("billing_asaas_checkout_update", { p_checkout: b.checkout_id, p_status: "open", p_ref: sub, p_url: first.invoiceUrl });
    return { kind: "redirect", url: first.invoiceUrl };
  } catch (err) {
    await deps.rpc("billing_asaas_checkout_update", { p_checkout: b.checkout_id, p_status: "failed", p_ref: null, p_url: null }).catch(() => undefined);
    throw err;
  }
}

/** Relê assinatura + cobranças no Asaas, grava o histórico e aplica o estado. */
export async function syncAsaasSubscription(deps: AsaasDeps, workspaceId: string, subscriptionId: string): Promise<string> {
  const now = deps.now?.() ?? new Date();
  const sub = await deps.asaas.getSubscription(subscriptionId);
  const payments = await deps.asaas.listSubscriptionPayments(subscriptionId);
  const observedAt = now.toISOString();
  for (const p of payments) {
    await deps.rpc("billing_payment_upsert", {
      p_id: p.id, p_workspace: workspaceId, p_subscription: subscriptionId, p_billing_type: p.billingType, p_status: p.deleted ? "DELETED" : p.status,
      p_value_cents: Math.round(p.value * 100), p_net_cents: p.netValue == null ? null : Math.round(p.netValue * 100), p_due: p.dueDate,
      p_paid: p.clientPaymentDate ?? p.paymentDate ?? p.confirmedDate ?? null,
      p_invoice_url: p.invoiceUrl && /^https:\/\//.test(p.invoiceUrl) ? p.invoiceUrl : null, p_livemode: deps.livemode, p_observed_at: observedAt,
    });
  }
  // A listagem do Asaas omite cobranças excluídas (ex.: pendentes removidas ao cancelar a assinatura): as que ainda
  // constam abertas no histórico e sumiram da listagem passam a "DELETED" (D3).
  await deps.rpc("billing_payments_mark_missing", { p_subscription: subscriptionId, p_present: payments.map((p) => p.id), p_observed_at: observedAt });
  const d = deriveAsaasState(sub, payments, now);
  return (await deps.rpc("billing_asaas_apply", {
    p_workspace: workspaceId, p_customer: sub.customer, p_subscription: sub.id, p_state: d.state, p_value_cents: d.valueCents, p_cycle: d.cycle,
    p_billing_type: d.billingType, p_period_end: d.periodEnd, p_cancel_at_period_end: d.cancelAtPeriodEnd, p_observed_at: observedAt,
  })) as string;
}

export type AsaasWebhookOutcome = "processed" | "duplicate" | "busy" | "ignored";
/** Webhook já autenticado. Idempotente pelo id do evento (entrega "pelo menos uma vez"). */
export async function handleAsaasEvent(deps: AsaasDeps, e: AsaasEvent): Promise<AsaasWebhookOutcome> {
  const subscriptionId = e.payment?.subscription ?? (e.event.startsWith("SUBSCRIPTION_") ? e.subscription?.id : null) ?? null;
  const customer = e.payment?.customer ?? e.subscription?.customer ?? null;
  const objectId = e.payment?.id ?? e.subscription?.id ?? null;
  const key = `asaas:${e.id}`;
  const created = e.dateCreated ? new Date(`${e.dateCreated.replace(" ", "T")}-03:00`) : new Date();
  const begun = (await deps.rpc("billing_event_begin", {
    p_event: key, p_type: e.event, p_created: Number.isNaN(created.getTime()) ? new Date().toISOString() : created.toISOString(), p_livemode: deps.livemode, p_object: objectId,
  })) as "process" | "skip" | "busy";
  if (begun === "skip") return "duplicate";
  if (begun === "busy") return "busy";
  try {
    if (!subscriptionId || !/^sub_[A-Za-z0-9]+$/.test(subscriptionId)) {
      await deps.rpc("billing_event_finish", { p_event: key, p_status: "ignored", p_workspace: null, p_note: "sem assinatura" });
      return "ignored";
    }
    const ws = (await deps.rpc("billing_workspace_for_asaas", { p_customer: customer ?? "", p_subscription: subscriptionId })) as string | null;
    if (!ws) {
      await deps.rpc("billing_event_finish", { p_event: key, p_status: "ignored", p_workspace: null, p_note: "assinatura desconhecida" });
      return "ignored";
    }
    const result = await syncAsaasSubscription(deps, ws, subscriptionId);
    await deps.rpc("billing_event_finish", { p_event: key, p_status: "processed", p_workspace: ws, p_note: result });
    return "processed";
  } catch (err) {
    await deps.rpc("billing_event_finish", { p_event: key, p_status: "failed", p_workspace: null, p_note: String(err).slice(0, 300) }).catch(() => undefined);
    throw err;
  }
}

/** Cancelar: remove a assinatura no Asaas (sem novas cobranças); o acesso segue até o fim do período já pago. */
export async function cancelAsaas(deps: AsaasDeps, a: { workspaceId: string; userId: string }): Promise<"canceled" | "none"> {
  const ctx = (await deps.rpc("billing_asaas_manage_context", { p_workspace: a.workspaceId, p_user: a.userId })) as { provider: string | null; subscription_id: string | null };
  if (ctx.provider !== "asaas" || !ctx.subscription_id) return "none";
  await deps.asaas.deleteSubscription(ctx.subscription_id);
  await deps.rpc("billing_asaas_mark_cancel", { p_workspace: a.workspaceId });
  await syncAsaasSubscription(deps, a.workspaceId, ctx.subscription_id);
  return "canceled";
}

export async function reconcileAsaas(
  deps: AsaasDeps,
  limit = 50,
  opts: { abandon?: AbandonMode } = {},
): Promise<{ checked: number; failed: number; abandon?: AbandonSummary }> {
  const list = (await deps.rpc("billing_asaas_reconcile_candidates", { p_age: "24 hours", p_limit: limit })) as { workspace_id: string; subscription_id: string }[];
  let failed = 0;
  for (const c of list) {
    try {
      await syncAsaasSubscription(deps, c.workspace_id, c.subscription_id);
    } catch {
      failed++;
    }
  }
  if (!opts.abandon || opts.abandon === "off") return { checked: list.length, failed };
  const abandon = await abandonAsaasCheckouts(deps, { mode: opts.abandon, limit });
  return { checked: list.length + abandon.candidates, failed: failed + abandon.failed, abandon };
}

// ── Checkouts abandonados (defeito D1) ──────────────────────────────────────
/** Cobranças que ainda podem ser pagas: só elas permitem considerar a assinatura abandonada. */
const OPEN_PAYMENT = new Set(["PENDING", "OVERDUE"]);
/**
 * Prazo a partir do qual uma assinatura que nunca foi paga é considerada abandonada: fim do dia (Brasília) do
 * vencimento da 1ª cobrança + 1 dia; boleto + 3 dias úteis de compensação (sábado e domingo não contam) + 1 dia.
 */
export function abandonDeadline(billingType: string, dueDate: string): Date {
  let d = dueDate;
  if (billingType === "BOLETO") {
    let added = 0;
    while (added < 3) {
      const next = new Date(`${d}T12:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      d = next.toISOString().slice(0, 10);
      const wd = next.getUTCDay();
      if (wd !== 0 && wd !== 6) added++;
    }
  }
  return new Date(endOfDayBr(d).getTime() + DAY);
}
export type AbandonDecision =
  | { action: "abandon"; deadline: string; firstDue: string; open: number }
  | { action: "ended" }
  | { action: "keep"; reason: "payment_activity" | "no_payments" | "within_window"; deadline?: string };
/** Decide com o estado RELIDO no Asaas. Qualquer cobrança fora de PENDING/OVERDUE (paga, em análise, estornada…) preserva. */
export function abandonDecision(sub: AsaasSubscription, payments: AsaasPayment[], now: Date = new Date()): AbandonDecision {
  if (sub.deleted || sub.status !== "ACTIVE") return { action: "ended" };
  const live = payments.filter((p) => !p.deleted).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  if (live.some((p) => !OPEN_PAYMENT.has(p.status))) return { action: "keep", reason: "payment_activity" };
  const first = live[0];
  if (!first) return { action: "keep", reason: "no_payments" };
  const deadline = abandonDeadline(first.billingType || sub.billingType, first.dueDate);
  if (now < deadline) return { action: "keep", reason: "within_window", deadline: deadline.toISOString() };
  return { action: "abandon", deadline: deadline.toISOString(), firstDue: first.dueDate, open: live.length };
}
export type AbandonMode = "off" | "dry_run" | "cancel";
export type AbandonSummary = { mode: AbandonMode; candidates: number; abandoned: number; alreadyEnded: number; kept: number; wouldAbandon: number; conflicts: number; failed: number };
/**
 * Para cada candidato: reserva no banco → relê assinatura e cobranças no Asaas → decide → (cancel) remove a assinatura
 * → relê de novo. Pagamento confirmado no meio do caminho = conflito: ressincroniza (o período pago é mantido) e audita.
 * "dry_run" só conta o que seria removido, sem alterar nada no Asaas nem no banco.
 */
export async function abandonAsaasCheckouts(deps: AsaasDeps, a: { mode: Exclude<AbandonMode, "off">; limit?: number }): Promise<AbandonSummary> {
  const out: AbandonSummary = { mode: a.mode, candidates: 0, abandoned: 0, alreadyEnded: 0, kept: 0, wouldAbandon: 0, conflicts: 0, failed: 0 };
  const list = (await deps.rpc("billing_asaas_abandon_candidates", { p_min_age: "24 hours", p_limit: a.limit ?? 50 })) as {
    checkout_id: string; workspace_id: string; subscription_id: string;
  }[];
  out.candidates = list.length;
  for (const c of list) {
    if (!(await deps.rpc("billing_asaas_abandon_claim", { p_checkout: c.checkout_id }))) continue;
    const finish = (result: string, detail: Record<string, unknown> = {}) =>
      deps.rpc("billing_asaas_abandon_finish", { p_checkout: c.checkout_id, p_result: result, p_detail: detail });
    try {
      const now = deps.now?.() ?? new Date();
      const d = abandonDecision(await deps.asaas.getSubscription(c.subscription_id), await deps.asaas.listSubscriptionPayments(c.subscription_id), now);
      if (d.action === "keep") {
        out.kept++;
        await finish("kept");
      } else if (d.action === "ended") {
        if (a.mode === "dry_run") { out.wouldAbandon++; await finish("dry_run"); continue; }
        out.alreadyEnded++;
        await finish("already_ended");
      } else if (a.mode === "dry_run") {
        out.wouldAbandon++;
        await finish("dry_run");
      } else {
        await deps.asaas.deleteSubscription(c.subscription_id);
        const after = await deps.asaas.listSubscriptionPayments(c.subscription_id);
        const paid = after.find((p) => PAID.has(p.status) || REVERSED.has(p.status));
        if (paid) {
          out.conflicts++;
          await finish("conflict_paid", { payment_id: paid.id, payment_status: paid.status });
          await syncAsaasSubscription(deps, c.workspace_id, c.subscription_id);
        } else {
          out.abandoned++;
          await finish("abandoned", { first_due: d.firstDue, deadline: d.deadline, open_payments: d.open });
        }
      }
    } catch (err) {
      out.failed++;
      await finish("error", { error: String(err).slice(0, 200) }).catch(() => undefined);
    }
  }
  return out;
}

// ── Cliente HTTP (servidor) ─────────────────────────────────────────────────
export function asaasHttpGateway(opts: { baseUrl: string; apiKey: string; fetchImpl?: typeof fetch; userAgent?: string }): AsaasGateway {
  const f = opts.fetchImpl ?? fetch;
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await f(`${opts.baseUrl}${path}`, {
      method,
      headers: { access_token: opts.apiKey, "User-Agent": opts.userAgent ?? "zellon-ai", "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) {
      let code = `http_${res.status}`;
      try {
        code = (JSON.parse(text) as { errors?: { code?: string }[] }).errors?.[0]?.code ?? code;
      } catch {
        /* corpo não-JSON */
      }
      throw new AsaasBillingError(res.status === 401 ? "unavailable" : "provider", `asaas ${method} ${path.split("?")[0]} → ${code}`);
    }
    return (text ? JSON.parse(text) : {}) as T;
  };
  return {
    async createCustomer(a) {
      const r = await call<{ id: string }>("POST", "/customers", { name: a.name, cpfCnpj: a.cpfCnpj, email: a.email ?? undefined, externalReference: a.externalReference, notificationDisabled: false });
      return r.id;
    },
    async createSubscription(a) {
      const r = await call<{ id: string }>("POST", "/subscriptions", {
        customer: a.customer, billingType: a.billingType, value: a.valueCents / 100, nextDueDate: a.nextDueDate, cycle: a.cycle,
        description: a.description, externalReference: a.externalReference,
      });
      return r.id;
    },
    getSubscription: (id) => call<AsaasSubscription>("GET", `/subscriptions/${encodeURIComponent(id)}`),
    async listSubscriptionPayments(id) {
      const out: AsaasPayment[] = [];
      for (let offset = 0; offset < 1000; offset += 100) {
        const r = await call<{ data: AsaasPayment[]; hasMore: boolean }>("GET", `/subscriptions/${encodeURIComponent(id)}/payments?limit=100&offset=${offset}`);
        out.push(...r.data);
        if (!r.hasMore) break;
      }
      return out;
    },
    async deleteSubscription(id) {
      await call("DELETE", `/subscriptions/${encodeURIComponent(id)}`);
    },
  };
}

/** Configuração do Asaas no servidor. Sandbox por padrão; produção só com ASAAS_ALLOW_LIVE=1 e chave de produção. */
export function asaasConfig(env: NodeJS.ProcessEnv = process.env) {
  const key = env.ASAAS_API_KEY ?? "";
  const live = key.startsWith("$aact_prod_");
  const allowLive = env.ASAAS_ALLOW_LIVE === "1";
  const configured = Boolean(key) && (!live || allowLive) && Boolean(env.ASAAS_WEBHOOK_TOKEN);
  return {
    configured,
    livemode: live,
    baseUrl: live ? "https://api.asaas.com/v3" : "https://api-sandbox.asaas.com/v3",
    apiKey: key,
    webhookToken: env.ASAAS_WEBHOOK_TOKEN,
  };
}
