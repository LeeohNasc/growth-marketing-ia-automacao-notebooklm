"use server";
import { normalizeGoals } from "@reelsflow/domain";
import { createClient } from "@/lib/supabase/server";

/**
 * V6.0: objetivos de uso ficam nos metadados do PRÓPRIO usuário (auth.updateUser). Não são usados em nenhuma
 * regra de acesso (RLS/permissões continuam por papel no workspace); servem só para ordenar atalhos.
 * mode "dismiss" registra "agora não" sem apagar uma escolha anterior.
 */
export async function saveGoalsAction(goals: unknown, mode: "save" | "dismiss" = "save"): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Sua sessão terminou. Entre de novo." };
  const current = normalizeGoals(user.user_metadata?.zellon_goals);
  const next = mode === "dismiss" ? current : normalizeGoals(goals);
  const { error } = await supabase.auth.updateUser({ data: { zellon_goals: next, zellon_goals_answered: true } });
  if (error) return { ok: false, message: "Não foi possível salvar agora. Tente de novo." };
  return { ok: true };
}
