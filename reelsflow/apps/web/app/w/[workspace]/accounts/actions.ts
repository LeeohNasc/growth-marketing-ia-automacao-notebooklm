"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { MOCK_BEHAVIORS, simulatedAccountsEnabled } from "@reelsflow/connectors";
import type { ActionState } from "@/lib/action-state";
import type { Json } from "@/lib/database.types";
import { planLimitMessage } from "@/lib/limits-messages";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

const simulatedEnabled = () => simulatedAccountsEnabled(process.env.ENABLE_SIMULATED_ACCOUNTS);

export async function createSimulatedAccountAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const slug = String(formData.get("slug"));
  if (!simulatedEnabled()) return { message: "Contas simuladas estão desativadas neste ambiente." };
  const { workspace } = await requireWorkspace(slug);
  const name = String(formData.get("name") ?? "").trim();
  const behavior = String(formData.get("behavior") ?? "success");
  if (!name || name.length > 120) return { fieldErrors: { name: "Informe um nome (até 120 caracteres)." } };
  if (!(MOCK_BEHAVIORS as readonly string[]).includes(behavior)) return { message: "Comportamento inválido." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("create_simulated_account", { p_workspace: workspace.id, p_name: name, p_behavior: behavior });
  if (error) return { message: "Somente administradores podem conectar contas." };
  revalidatePath(`/w/${slug}/accounts`);
  return { ok: true, message: "Conta simulada criada." };
}

export async function updateAccountAction(slug: string, accountId: string, patch: { paused?: boolean; minSpacing?: number; behavior?: string; reconnect?: boolean }) {
  const { workspace } = await requireWorkspace(slug);
  const supabase = await createClient();
  const { data: acc } = await supabase.from("social_accounts").select("settings, platform").eq("id", accountId).eq("workspace_id", workspace.id).single();
  if (!acc) return { ok: false, message: "Conta não encontrada." };
  const update: { paused?: boolean; min_spacing_minutes?: number; settings?: Json } = {};
  if (patch.paused !== undefined) update.paused = patch.paused;
  if (patch.minSpacing !== undefined) update.min_spacing_minutes = Math.max(0, Math.min(1440, Math.round(patch.minSpacing)));
  if (patch.behavior && acc.platform === "mock" && (MOCK_BEHAVIORS as readonly string[]).includes(patch.behavior)) {
    update.settings = { ...(acc.settings as Record<string, Json>), mock_behavior: patch.behavior };
  }
  const { data, error } = await supabase.from("social_accounts").update(update).eq("id", accountId).eq("workspace_id", workspace.id).select("id");
  if (error || !data?.length) return { ok: false, message: "Somente administradores podem alterar contas." };
  revalidatePath(`/w/${slug}/accounts`);
  return { ok: true };
}

async function accountInWorkspace(slug: string, accountId: string) {
  const { workspace } = await requireWorkspace(slug);
  const supabase = await createClient();
  const { data: account } = await supabase.from("social_accounts")
    .select("id")
    .eq("id", accountId)
    .eq("workspace_id", workspace.id)
    .maybeSingle();
  return { supabase, account };
}

export async function deleteAccountAction(slug: string, accountId: string) {
  const { supabase, account } = await accountInWorkspace(slug, accountId);
  if (!account) return { ok: false, message: "Conta não encontrada." };
  const { error } = await supabase.rpc("delete_social_account", { p_account: accountId });
  revalidatePath(`/w/${slug}/accounts`);
  if (error) return { ok: false, message: error.message.includes("in progress") ? "Há publicações em andamento nesta conta. Tente novamente em instantes." : "Não foi possível remover." };
  return { ok: true };
}

export async function finalizeConnectionAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const slug = String(formData.get("slug"));
  const state = String(formData.get("state"));
  const keys = formData.getAll("keys").map(String);
  await requireWorkspace(slug);
  if (!keys.length) return { message: "Selecione ao menos uma conta." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("finalize_oauth", { p_state: state, p_keys: keys });
  if (error) return { message: planLimitMessage(error.message) ?? "A sessão de conexão expirou ou já foi usada. Inicie a conexão novamente." };
  revalidatePath(`/w/${slug}/accounts`);
  redirect(`/w/${slug}/accounts?connected=${data ?? 0}`);
}

export async function disconnectAccountAction(slug: string, accountId: string) {
  const { supabase, account } = await accountInWorkspace(slug, accountId);
  if (!account) return { ok: false, message: "Conta não encontrada." };
  const { error } = await supabase.rpc("disconnect_social_account", { p_account: accountId });
  revalidatePath(`/w/${slug}/accounts`);
  return error ? { ok: false, message: "Somente administradores podem desconectar contas." } : { ok: true };
}

// ---------------------------------------------------------------- conexão pelo próprio cliente (Zernio)

/** Liga a conexão pelo próprio cliente. Padrão desligado; a Edge Function também exige o seu interruptor. */
const zernioSelfConnect = () => process.env.ZERNIO_SELF_CONNECT?.trim().toLowerCase() === "true";
const ZERNIO_PLATFORMS = ["instagram", "facebook", "tiktok", "youtube"] as const;

const FAILED = "Não foi possível conectar. Tente novamente.";
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Started = { ok: true; authUrl: string; attempt: string };

/**
 * Inicia a autorização. `popup`: devolve o link e o id da tentativa para a janela de autorização; `redirect`
 * (padrão, e alternativa quando o navegador bloqueia janelas): leva a própria página até a rede.
 * Uma nova tentativa da mesma rede substitui a anterior no servidor: nunca há espera obrigatória.
 */
export async function startZernioConnectAction(slug: string, platform: string, reconnectId?: string, mode: "popup" | "redirect" = "redirect"): Promise<{ ok: false; message: string } | Started> {
  if (!zernioSelfConnect()) return { ok: false, message: "A conexão direta ainda não está disponível." };
  if (!(ZERNIO_PLATFORMS as readonly string[]).includes(platform)) return { ok: false, message: "Rede não suportada." };
  const { workspace } = await requireWorkspace(slug);
  const supabase = await createClient();
  const { data, error } = await supabase.functions.invoke<{ authUrl?: string; attempt?: string }>("zernio-connect", { body: { action: "start", workspace_id: workspace.id, platform, reconnect_id: reconnectId } });
  const url = data?.authUrl;
  if (error || !url) return { ok: false, message: await describeZernioError(error, FAILED) };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, message: FAILED };
  }
  if (parsed.protocol !== "https:") return { ok: false, message: FAILED };
  if (mode === "popup" && typeof data.attempt === "string" && uuidRe.test(data.attempt)) {
    return { ok: true, authUrl: parsed.toString(), attempt: data.attempt };
  }
  redirect(parsed.toString());
}

/**
 * Encerra uma tentativa pelo navegador: `abandoned` quando a janela foi fechada (libera a tela; um retorno
 * legítimo ainda conclui), `canceled` quando o usuário cancelou ou a janela foi reaproveitada para outra rede.
 */
export async function endZernioConnectAction(slug: string, attempt: string, reason: "abandoned" | "canceled"): Promise<{ ok: boolean }> {
  if (!zernioSelfConnect() || !uuidRe.test(attempt) || !["abandoned", "canceled"].includes(reason)) return { ok: false };
  const { workspace } = await requireWorkspace(slug);
  const supabase = await createClient();
  const { error } = await supabase.functions.invoke("zernio-connect", { body: { action: "end", workspace_id: workspace.id, attempt, reason } });
  return { ok: !error };
}

export async function finalizeZernioConnectAction(slug: string, attempt?: string, accountId?: string, canceled = false): Promise<{ ok: boolean; message: string; canceled?: boolean }> {
  if (!zernioSelfConnect()) return { ok: false, message: "A conexão direta ainda não está disponível." };
  const { workspace } = await requireWorkspace(slug);
  const supabase = await createClient();
  const { data, error } = await supabase.functions.invoke<{ linked?: Array<{ platform: string; username: string }> }>("zernio-connect", {
    body: { action: "finalize", workspace_id: workspace.id, attempt, account_id: accountId, canceled },
  });
  if (canceled) return { ok: false, canceled: true, message: "Conexão cancelada." };
  if (error || !data) return { ok: false, message: await describeZernioError(error, FAILED) };
  revalidatePath(`/w/${slug}/accounts`);
  const linked = data.linked?.[0];
  return linked
    ? { ok: true, message: linked.username ? `Conta conectada com sucesso (@${linked.username}).` : "Conta conectada com sucesso." }
    : { ok: false, message: FAILED };
}

async function describeZernioError(error: unknown, fallback: string) {
  const context = (error as { context?: Response } | null)?.context;
  if (!context || typeof context.json !== "function") return fallback;
  const body = await context.json().catch(() => null) as { error?: string } | null;
  if (!body && context.status === 404) return "A conexão de redes sociais ainda não está disponível neste ambiente.";
  switch (body?.error) {
    case "disabled":
    case "not_configured":
    case "app_url_not_configured": return "A conexão de redes sociais ainda não está disponível neste ambiente.";
    case "unauthorized": return "Sua sessão expirou. Entre de novo e tente conectar.";
    case "unsupported_platform": return "Rede não suportada.";
    case "account_unverified": return FAILED;
    case "provider_error": return "O serviço de conexão está instável agora. Tente de novo em instantes.";
    case "forbidden": return "Só administradores podem conectar contas.";
    case "plan_limit": return "O plano deste workspace não permite mais contas.";
    // Tentativa substituída por uma mais nova, cancelada, expirada ou já usada: basta conectar de novo.
    case "invalid_attempt": return "Esta tentativa não vale mais. Clique em Conectar para tentar de novo.";
    case "rate_limited": return "Muitas tentativas de conexão na última hora. Tente novamente mais tarde.";
    case "account_conflict": return "A conta já está conectada ou não corresponde à conta escolhida.";
    case "legacy_identity_unverified": return "Não foi possível confirmar uma conta existente. Tente novamente mais tarde.";
    default: return fallback;
  }
}
