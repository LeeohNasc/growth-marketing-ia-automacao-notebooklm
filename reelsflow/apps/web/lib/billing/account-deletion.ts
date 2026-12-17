import "server-only";
import { syncSubscription } from "./core";
import { billingConfig, stripeGateway, supabaseBillingDb } from "./server";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Antes de excluir a conta, relê NA STRIPE as assinaturas dos workspaces que seriam apagados (os que só têm esta
 * pessoa como membro). Assim o banco decide com o estado real: uma assinatura reativada no portal minutos antes
 * (webhook ainda não chegou) volta a bloquear a exclusão, e uma "em cancelamento" fica confirmada.
 *
 * - "skipped": cobrança não configurada neste ambiente (o banco só libera "em cancelamento" se o webhook
 *   confirmou o estado nos últimos 15 minutos).
 * - "failed": não foi possível consultar a Stripe — quem chama NÃO deve excluir.
 * Só leitura na Stripe (subscriptions.retrieve). Nenhuma cobrança, cancelamento ou reembolso.
 */
export async function refreshSubscriptionsBeforeDeletion(userId: string): Promise<"ok" | "skipped" | "failed"> {
  const cfg = billingConfig();
  const admin = createAdminClient();
  if (!cfg.configured || !admin) return "skipped";
  try {
    const { data: mine, error: e1 } = await admin.from("workspace_members").select("workspace_id").eq("user_id", userId);
    if (e1) return "failed";
    const ids = (mine ?? []).map((m) => m.workspace_id as string);
    if (!ids.length) return "ok";
    const { data: members, error: e2 } = await admin.from("workspace_members").select("workspace_id, user_id").in("workspace_id", ids);
    if (e2) return "failed";
    const solo = ids.filter((ws) => !(members ?? []).some((m) => m.workspace_id === ws && m.user_id !== userId));
    if (!solo.length) return "ok";
    // As colunas da Stripe não estão nos tipos do cliente (o navegador não as lê); consulta sem tipagem.
    type Untyped = { from: (t: string) => { select: (c: string) => { in: (k: string, v: string[]) => { not: (k: string, op: string, v: null) => Promise<{ data: { stripe_subscription_id: string }[] | null; error: unknown }> } } } };
    const { data: subs, error: e3 } = await (admin as unknown as Untyped)
      .from("subscriptions")
      .select("stripe_subscription_id")
      .in("workspace_id", solo)
      .not("stripe_subscription_id", "is", null);
    if (e3) return "failed";
    const deps = { stripe: stripeGateway(), db: supabaseBillingDb(), livemode: cfg.livemode };
    for (const s of subs ?? []) await syncSubscription(deps, s.stripe_subscription_id);
    return "ok";
  } catch {
    return "failed";
  }
}
