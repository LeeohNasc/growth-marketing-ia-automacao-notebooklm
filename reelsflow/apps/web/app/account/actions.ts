"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { deleteAccountSchema, fieldErrors, updateProfileSchema } from "@reelsflow/domain";
import { formValues, type ActionState } from "@/lib/action-state";
import { formatPaidUntil, type PaidPeriod } from "@/lib/paid-period";
import { refreshSubscriptionsBeforeDeletion } from "@/lib/billing/account-deletion";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { SESSION_ENDED_PATH } from "@/lib/session";

export async function updateProfileAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const values = formValues(formData, ["displayName", "timezone"]);
  const parsed = updateProfileSchema.safeParse({ displayName: formData.get("displayName"), timezone: formData.get("timezone") });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error), values };

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect(SESSION_ENDED_PATH);
  const { data, error } = await supabase
    .from("profiles")
    .update({ display_name: parsed.data.displayName, default_timezone: parsed.data.timezone })
    .eq("id", auth.user.id)
    .select("id");
  if (error || !data?.length) return { message: "Não foi possível salvar. Tente novamente.", values };
  revalidatePath("/", "layout");
  return { ok: true, message: "Perfil atualizado.", values };
}

const DELETE_FAILED = "Não foi possível excluir a conta agora. Nenhum dado foi apagado. Tente novamente em alguns minutos ou fale com o suporte.";
const DELETE_UNAVAILABLE = "A exclusão de conta está indisponível no momento. Nenhum dado foi apagado. Tente novamente mais tarde ou fale com o suporte.";

function soleOwnerMessage(names: string[]): string {
  return `Você é o único proprietário de: ${names.join(", ")}. Transfira a propriedade ou exclua esses workspaces antes de excluir a conta.`;
}
function subscriptionMessage(names: string[]): string {
  return `Há uma assinatura ativa ou com pagamento pendente em: ${names.join(", ")}. Cancele a assinatura em Assinatura → Gerenciar assinatura (e regularize pagamentos em aberto) antes de excluir a conta. Nenhum dado foi apagado.`;
}
function unconfirmedMessage(names: string[]): string {
  return `Não conseguimos confirmar com o provedor de pagamento o cancelamento da assinatura de: ${names.join(", ")}. Nenhum dado foi apagado. Tente de novo em alguns minutos ou fale com o suporte.`;
}
const PROVIDER_UNREACHABLE =
  "Não conseguimos consultar o provedor de pagamento agora para confirmar sua assinatura. Nenhum dado foi apagado. Tente de novo em alguns minutos.";

function paidPeriodMessage(periods: PaidPeriod[]): string {
  const list = periods.map((p) => `${p.name} (até ${formatPaidUntil(p.paidUntil)})`).join(", ");
  return `A assinatura já está cancelada, mas o acesso pago ainda vale em: ${list}. Ao excluir a conta agora, esse acesso termina na hora e não há reembolso automático do período restante. Para continuar, marque a confirmação.`;
}

/** Traduz a resposta da Edge Function em mensagem para a pessoa — sem detalhes internos. */
async function describeDeleteError(error: unknown): Promise<{ message: string; gone?: boolean }> {
  const context = (error as { context?: Response } | null)?.context;
  if (!context || typeof context.status !== "number") return { message: DELETE_FAILED };
  const body = (await context.json?.().catch(() => null)) as { error?: string; workspaces?: unknown } | null;
  const names = Array.isArray(body?.workspaces) ? body.workspaces.filter((n): n is string => typeof n === "string") : [];
  switch (body?.error) {
    case "subscription_unconfirmed":
      return { message: unconfirmedMessage(names) };
    case "paid_period_ack_required": {
      const periods = Array.isArray(body?.workspaces)
        ? (body.workspaces as { name?: unknown; paidUntil?: unknown }[]).map((w) => ({
            name: String(w?.name ?? ""),
            paidUntil: typeof w?.paidUntil === "string" ? w.paidUntil : null,
          }))
        : [];
      return { message: paidPeriodMessage(periods) };
    }
    case "sole_owner":
      return { message: soleOwnerMessage(names) };
    case "active_subscription":
      return { message: subscriptionMessage(names) };
    case "unauthorized":
      return { message: "Sua sessão expirou. Entre de novo e repita a exclusão.", gone: true };
    case "not_configured":
      return { message: DELETE_UNAVAILABLE };
  }
  // 404 sem corpo reconhecido = função não publicada neste ambiente (a causa do erro original).
  if (context.status === 404 || context.status === 503) return { message: DELETE_UNAVAILABLE };
  return { message: DELETE_FAILED };
}

export async function deleteAccountAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user?.email) redirect(SESSION_ENDED_PATH);

  const parsed = deleteAccountSchema(auth.user.email).safeParse({ confirmEmail: formData.get("confirmEmail") });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  // Verificações prévias (o banco revalida as mesmas regras dentro da transação de exclusão).
  const { data: blockers, error: blockersError } = await supabase.rpc("account_deletion_blockers");
  if (blockersError) return { message: "Não foi possível verificar seus workspaces. Tente novamente." };
  if (blockers && blockers.length > 0) return { message: soleOwnerMessage(blockers.map((b) => b.workspace_name)) };

  // Relê na Stripe (só leitura) as assinaturas dos workspaces que seriam apagados, para decidir com o estado real.
  if ((await refreshSubscriptionsBeforeDeletion(auth.user.id)) === "failed") return { message: PROVIDER_UNREACHABLE };

  const { data: subs, error: subsError } = await supabase.rpc("account_deletion_subscription_blockers");
  if (subsError) return { message: "Não foi possível verificar suas assinaturas. Tente novamente." };
  if (subs && subs.length > 0) {
    const hard = subs.filter((b) => b.reason !== "subscription_unconfirmed");
    return hard.length
      ? { message: subscriptionMessage(hard.map((b) => b.workspace_name)) }
      : { message: unconfirmedMessage(subs.map((b) => b.workspace_name)) };
  }

  // Assinatura em cancelamento com período pago restante: exige confirmação explícita da perda desse acesso.
  const acknowledged = formData.get("acknowledgePaidPeriod") === "on";
  const { data: paid, error: paidError } = await supabase.rpc("account_deletion_paid_periods");
  if (paidError) return { message: "Não foi possível verificar suas assinaturas. Tente novamente." };
  if (paid && paid.length > 0 && !acknowledged) {
    return {
      message: paidPeriodMessage(paid.map((p) => ({ name: p.workspace_name, paidUntil: p.paid_until }))),
      fieldErrors: { acknowledgePaidPeriod: "Confirme que entende a perda do acesso pago restante." },
    };
  }

  const admin = createAdminClient();
  if (admin) {
    const { error } = await admin.auth.admin.deleteUser(auth.user.id);
    if (error) {
      console.error(JSON.stringify({ level: "error", msg: "account deletion failed", status: error.status ?? null }));
      return { message: DELETE_FAILED };
    }
  } else {
    // Sem service role no app web (deploy padrão): a Edge Function "delete-account" faz a exclusão
    // com a chave injetada pela Supabase, validando o JWT do próprio usuário.
    const { data, error } = await supabase.functions.invoke("delete-account", {
      method: "POST",
      body: { acknowledgePaidPeriod: acknowledged },
      timeout: 20000,
    });
    if (error) {
      const status = (error as { context?: Response }).context?.status ?? null;
      console.error(JSON.stringify({ level: "error", msg: "account deletion failed", status }));
      const { message } = await describeDeleteError(error);
      return { message };
    }
    if (!(data as { deleted?: boolean } | null)?.deleted) return { message: DELETE_FAILED };
  }

  await supabase.auth.signOut();
  redirect("/login?notice=account-deleted");
}
