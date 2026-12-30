import type { Metadata } from "next";
import { StudioShell } from "@/components/studio-shell";
import { notFound } from "next/navigation";
import { can, normalizeSplit, mediaDisplayNames } from "@reelsflow/domain";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { SplitEditor, type LibraryVideo } from "./editor";

export const metadata: Metadata = { title: "Tela Dividida" };

export default async function SplitProjectPage({
  params,
}: {
  params: Promise<{ workspace: string; id: string }>;
}) {
  const { workspace: slug, id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { workspace, role } = await requireWorkspace(slug);
  const supabase = await createClient();
  const { data: project } = await supabase
    .from("split_projects")
    .select("*")
    .eq("id", id)
    .eq("workspace_id", workspace.id)
    .maybeSingle();
  if (!project) notFound();

  // Vídeos da Biblioteca que podem ser origem (o próprio render de um projeto também pode, como em qualquer edição).
  const { data: media } = await supabase
    .from("media_assets")
    .select(
      "id, name, duration_ms, width, height, status, has_audio, created_at",
    )
    .eq("workspace_id", workspace.id)
    .eq("kind", "video")
    .is("deleted_at", null)
    .in("status", ["uploaded", "processing", "ready"])
    .order("created_at", { ascending: false })
    .limit(300);
  // Nomes repetidos ganham sufixo (1), (2)… pela data de envio — só na exibição.
  const dispNames = mediaDisplayNames((media ?? []).map((m) => ({ id: m.id, name: m.name, createdAt: m.created_at })));
  const library: LibraryVideo[] = (media ?? []).map((m) => ({
    id: m.id,
    name: dispNames.get(m.id) ?? m.name,
    durationS: m.duration_ms ? m.duration_ms / 1000 : null,
    size: m.width && m.height ? `${m.width}×${m.height}` : null,
    hasAudio: m.has_audio,
    status: m.status,
  }));

  let rendered: { id: string; status: string } | null = null;
  if (project.rendered_media_id) {
    const { data: m } = await supabase
      .from("media_assets")
      .select("id, status")
      .eq("id", project.rendered_media_id)
      .maybeSingle();
    if (m) rendered = { id: m.id, status: m.status };
  }

  return (
    <StudioShell backHref={`/w/${slug}/create`} backLabel="Voltar para Studio" tool="Tela Dividida" fill bare>
      <SplitEditor
        slug={slug}
        workspaceId={workspace.id}
        canEdit={can(role, "editContent")}
        project={{
          id: project.id,
          title: project.title,
          updatedAt: project.updated_at,
          config: normalizeSplit(project.config),
          topMediaId: project.top_media_id,
          bottomMediaId: project.bottom_media_id,
          renderStatus: project.render_status,
          renderError: project.render_error,
          renderStartedAt: project.render_started_at,
        }}
        library={library}
        rendered={rendered}
      />
    </StudioShell>
  );
}
