import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { Temporal } from "temporal-polyfill";
import { can } from "@reelsflow/domain";
import { Alert } from "@/components/ui/alert";
import { signPaths } from "@/lib/media";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { CampaignWizard } from "./wizard";

export const metadata: Metadata = { title: "Nova campanha" };

export default async function NewCampaignPage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ media?: string }> }) {
  const { workspace: slug } = await params;
  const { media: preselect } = await searchParams;
  const { workspace, role } = await requireWorkspace(slug);
  if (!can(role, "editContent")) {
    return (
      <div className="grid max-w-form gap-6">
        <PageHeader title="Nova campanha" />
        <Alert>Seu papel neste workspace é somente leitura. Peça a um administrador acesso de editor para criar campanhas.</Alert>
      </div>
    );
  }
  const supabase = await createClient();
  const [{ data: templates }, { data: accounts }, { data: videos }, { data: collections }, { data: items }] = await Promise.all([
    supabase.from("publication_templates").select("*").eq("workspace_id", workspace.id).order("name"),
    supabase.from("social_accounts").select("id, display_name, platform, status, paused, settings, provider").eq("workspace_id", workspace.id).order("display_name"),
    supabase
      .from("media_assets")
      .select("id, name, duration_ms, size_bytes, compatibility, thumbnail_path, created_at")
      .eq("workspace_id", workspace.id)
      .eq("status", "ready")
      .neq("kind", "audio") // áudio (MP3/M4A) é só música do Editor de vídeo; não se publica
      .is("deleted_at", null)
      .order("created_at", { ascending: true })
      .limit(1000),
    supabase.from("collections").select("id, name").eq("workspace_id", workspace.id).order("name"),
    supabase.from("collection_items").select("collection_id").eq("workspace_id", workspace.id),
  ]);
  const thumbs = await signPaths((videos ?? []).map((v) => v.thumbnail_path).filter((p): p is string => Boolean(p)), 3600);
  const counts = new Map<string, number>();
  for (const i of items ?? []) counts.set(i.collection_id, (counts.get(i.collection_id) ?? 0) + 1);
  const today = Temporal.Now.plainDateISO(workspace.default_timezone).toString();

  return (
    <div className="grid max-w-form gap-6">
      <PageHeader title="Nova campanha" description="Nova campanha: mídias prontas → contas e modelo → calendário gerado automaticamente → revisar → ativar." />
      <CampaignWizard
        slug={slug}
        preselectedMedia={preselect && /^[0-9a-f-]{36}$/.test(preselect) ? [preselect] : []}
        templates={templates ?? []}
        accounts={(accounts ?? []).map(({ settings, ...a }) => ({ ...a, username: (settings as { username?: string } | null)?.username ?? null }))}
        videos={(videos ?? []).map((v) => ({ ...v, thumbUrl: v.thumbnail_path ? (thumbs.get(v.thumbnail_path) ?? null) : null }))}
        collections={(collections ?? []).map((c) => ({ ...c, count: counts.get(c.id) ?? 0 }))}
        defaultTimezone={workspace.default_timezone}
        today={today}
      />
    </div>
  );
}
