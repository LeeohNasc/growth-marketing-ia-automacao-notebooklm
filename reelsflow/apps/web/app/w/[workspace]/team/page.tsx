import type { Metadata } from "next";
import { can, isWorkspaceRole } from "@reelsflow/domain";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { Team } from "../settings/team";

export const metadata: Metadata = { title: "Equipe" };

/** Equipe ganhou endereço próprio (antes era uma seção de Configurações); mesmos dados, mesmas ações e permissões. */
export default async function TeamPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace: slug } = await params;
  const { user, workspace, role } = await requireWorkspace(slug);
  const supabase = await createClient();

  const canAdmin = can(role, "manageMembers");
  // Convites e uso não dependem da lista de membros: buscados em paralelo com ela.
  const [{ data: members }, { data: invites }, { data: usage }] = await Promise.all([
    supabase.from("workspace_members").select("user_id, role, created_at").eq("workspace_id", workspace.id).order("created_at"),
    canAdmin
      ? supabase.from("workspace_invitations").select("id, email, role, expires_at").eq("workspace_id", workspace.id).is("accepted_at", null).is("revoked_at", null).gt("expires_at", new Date().toISOString())
      : Promise.resolve({ data: [] as { id: string; email: string; role: "viewer" | "editor" | "admin" | "owner"; expires_at: string }[] }),
    supabase.rpc("workspace_usage", { p_workspace: workspace.id }),
  ]);
  const ids = (members ?? []).map((m) => m.user_id);
  const { data: profiles } = ids.length
    ? await supabase.from("profiles").select("id, display_name").in("id", ids)
    : { data: [] as { id: string; display_name: string }[] };
  const names = new Map((profiles ?? []).map((p) => [p.id, p.display_name]));
  const u = (usage ?? {}) as { seats?: number; limits?: { seats?: number } };

  return (
    <div className="grid max-w-form gap-6">
      <PageHeader title="Equipe" description="Membros, papéis e convites deste workspace." />
      <Card>
        <CardHeader>
          <CardTitle>Membros e convites</CardTitle>
          <CardDescription>Papéis: Leitura (vê tudo), Editor (vídeos, campanhas, calendário), Administrador (contas, membros, configurações), Proprietário.</CardDescription>
        </CardHeader>
        <CardContent>
          <Team
            slug={slug}
            myRole={role}
            seats={{ used: u.seats ?? (members ?? []).length, limit: u.limits?.seats ?? 1 }}
            invites={(invites ?? []).map((i) => ({ id: i.id, email: i.email, role: i.role, expiresAt: i.expires_at }))}
            members={(members ?? []).filter((m) => isWorkspaceRole(m.role)).map((m) => ({ userId: m.user_id, name: names.get(m.user_id) ?? "", role: m.role as "viewer" | "editor" | "admin" | "owner", isMe: m.user_id === user.id }))}
          />
        </CardContent>
      </Card>
    </div>
  );
}
