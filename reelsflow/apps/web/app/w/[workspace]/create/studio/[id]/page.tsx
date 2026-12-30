import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { can, normalizeBrandKit, normalizeStudio, mediaDisplayNames } from "@reelsflow/domain";
import { StudioShell } from "@/components/studio-shell";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { StudioEditor, type LibraryVideo } from "./editor";

export const metadata: Metadata = { title: "Editor de vídeo" };

// O editor desenha o próprio cabeçalho compacto (voltar, nome, salvamento, desfazer/refazer e Exportar).
export default async function StudioProjectPage({ params }: { params: Promise<{ workspace: string; id: string }> }) {
  const { workspace: slug, id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { workspace, role } = await requireWorkspace(slug);
  const supabase = await createClient();
  const { data: project } = await supabase.from("studio_projects").select("*").eq("id", id).eq("workspace_id", workspace.id).maybeSingle();
  if (!project) notFound();

  const { data: media } = await supabase
    .from("media_assets")
    .select("id, name, kind, duration_ms, width, height, status, has_audio, created_at")
    .eq("workspace_id", workspace.id)
    .in("kind", ["video", "audio"])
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
    hasAudio: m.kind === "audio" ? true : m.has_audio,
    status: m.status,
    kind: m.kind === "audio" ? "audio" : "video",
  }));

  // Imagens da Biblioteca para a marca d'água (só leitura; RLS do workspace).
  const { data: imgs } = await supabase
    .from("media_assets")
    .select("id, name")
    .eq("workspace_id", workspace.id)
    .eq("kind", "image")
    .is("deleted_at", null)
    .in("status", ["uploaded", "ready"])
    .order("created_at", { ascending: false })
    .limit(100);

  // V5.0: kits de identidade visual (só leitura aqui; aplicar copia o estilo para o projeto)
  const { data: kits, error: kitsErr } = await supabase.from("brand_kits").select("id, name, config").eq("workspace_id", workspace.id).order("name").limit(20);

  return (
    <StudioShell
      backHref={`/w/${slug}/create`}
      backLabel="Voltar para Studio"
      tool="Editor de vídeo"
      fill
      bare
    >
      <StudioEditor
        slug={slug}
        workspaceId={workspace.id}
        canEdit={can(role, "editContent")}
        project={{ id: project.id, title: project.title, config: normalizeStudio(project.config), renderStatus: project.render_status, renderError: project.render_error, renderedMediaId: project.rendered_media_id, renderStartedAt: project.render_started_at, captions: project.captions ?? null }}
        captionsAvailable={"captions" in project}
        library={library}
        images={(imgs ?? []).map((m) => ({ id: m.id, name: m.name }))}
        brandKits={kitsErr ? undefined : (kits ?? []).map((k) => ({ id: k.id, name: k.name, kit: normalizeBrandKit(k.config) }))}
      />
    </StudioShell>
  );
}
