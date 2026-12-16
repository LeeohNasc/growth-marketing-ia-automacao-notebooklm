import type { Metadata } from "next";
import { Download } from "lucide-react";
import { notFound } from "next/navigation";
import { can, normalizeStudio } from "@reelsflow/domain";
import { StudioShell } from "@/components/studio-shell";
import { Button } from "@/components/ui/button";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { StudioEditor, type LibraryVideo } from "./editor";

export const metadata: Metadata = { title: "Editor de vídeo" };

// O link "Exportar" do topo leva [data-studio-export]: o editor o intercepta, abre Propriedades (se recolhido) e leva
// até a exportação. Sem JavaScript, continua sendo uma âncora comum para #exportar.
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
  const library: LibraryVideo[] = (media ?? []).map((m) => ({
    id: m.id,
    name: m.name,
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

  return (
    <StudioShell
      backHref={`/w/${slug}/create`}
      backLabel="Voltar para Studio"
      tool="Editor de vídeo"
      fill
      description="Corte, divida e organize clipes; adicione música. A prévia segue as mesmas regras do arquivo final e os vídeos de origem nunca são alterados."
      actions={
        <Button asChild size="sm">
          <a href="#exportar" data-studio-export>
            <Download aria-hidden /> Exportar
          </a>
        </Button>
      }
    >
      <StudioEditor
        slug={slug}
        workspaceId={workspace.id}
        canEdit={can(role, "editContent")}
        project={{ id: project.id, title: project.title, config: normalizeStudio(project.config), renderStatus: project.render_status, renderError: project.render_error, renderedMediaId: project.rendered_media_id, renderStartedAt: project.render_started_at, captions: project.captions ?? null }}
        captionsAvailable={"captions" in project}
        library={library}
        images={(imgs ?? []).map((m) => ({ id: m.id, name: m.name }))}
      />
    </StudioShell>
  );
}
