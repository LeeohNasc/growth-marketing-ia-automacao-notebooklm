import "server-only";
import { can, isWorkspaceRole, type WorkspaceRole } from "@reelsflow/domain";
import type { createClient } from "@/lib/supabase/server";

export type Supa = Awaited<ReturnType<typeof createClient>>;

/** Tudo o que uma ferramenta pode usar: cliente com a sessão do usuário (RLS) + workspace já autorizado. */
export type AssistantCtx = {
  supabase: Supa;
  userId: string;
  role: WorkspaceRole;
  canEdit: boolean;
  isAdmin: boolean;
  workspace: { id: string; slug: string; name: string; timezone: string };
};

/** Membro do workspace? (RLS: quem não é membro não enxerga o workspace nem o próprio vínculo.) */
export async function loadAssistantCtx(supabase: Supa, userId: string, workspaceId: string): Promise<AssistantCtx | null> {
  const [{ data: ws }, { data: member }] = await Promise.all([
    supabase.from("workspaces").select("id, slug, name, default_timezone").eq("id", workspaceId).maybeSingle(),
    supabase.from("workspace_members").select("role").eq("workspace_id", workspaceId).eq("user_id", userId).maybeSingle(),
  ]);
  if (!ws || !member || !isWorkspaceRole(member.role)) return null;
  const role = member.role as WorkspaceRole;
  return {
    supabase,
    userId,
    role,
    canEdit: can(role, "editContent"),
    isAdmin: can(role, "approveContent"),
    workspace: { id: ws.id, slug: ws.slug, name: ws.name, timezone: ws.default_timezone || "America/Sao_Paulo" },
  };
}

/** Data/hora local legível no fuso do workspace (para o modelo e para os cartões). */
export function localWhen(iso: string, tz: string): string {
  try {
    return new Intl.DateTimeFormat("pt-BR", { timeZone: tz, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export const clip = (s: string | null | undefined, n: number) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
