import type { Metadata } from "next";
import { can } from "@reelsflow/domain";
import { StudioShell } from "@/components/studio-shell";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { maxUploadBytes } from "@/lib/limits";
import { signPaths } from "@/lib/media";
import { AutoClips, type ClipSourceVideo } from "./auto-clips";

export const metadata: Metadata = { title: "Auto Clips" };

export default async function AutoClipsPage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ media?: string }> }) {
  const { workspace: slug } = await params;
  const { media: initialMediaId } = await searchParams;
  const { workspace, role, user } = await requireWorkspace(slug);
  const supabase = await createClient();
  const { data: media } = await supabase
    .from("media_assets")
    .select("id, name, duration_ms, width, height, status, has_audio, mime_type, size_bytes, thumbnail_path")
    .eq("workspace_id", workspace.id)
    .eq("kind", "video")
    .is("deleted_at", null)
    .in("status", ["uploaded", "processing", "ready"])
    .order("created_at", { ascending: false })
    .limit(300);
  // a coluna de legendas (migration 45) existe neste ambiente?
  const { error: capErr } = await supabase.from("studio_projects").select("captions").limit(1);
  const thumbs = await signPaths((media ?? []).map((m) => m.thumbnail_path).filter((p): p is string => Boolean(p)), 3600);
  const videos: ClipSourceVideo[] = (media ?? []).map((m) => ({
    id: m.id,
    name: m.name,
    durationS: m.duration_ms ? m.duration_ms / 1000 : null,
    hasAudio: m.has_audio,
    status: m.status,
    thumbUrl: m.thumbnail_path ? (thumbs.get(m.thumbnail_path) ?? null) : null,
  }));
  return (
    <StudioShell
      backHref={`/w/${slug}/create`}
      backLabel="Voltar para Studio"
      tool="Auto Clips"
      description="Transforme um vídeo longo em cortes verticais: escolha os trechos sugeridos, ajuste e gere MP4 de verdade na Biblioteca. Nada é publicado automaticamente."
    >
      <AutoClips slug={slug} workspaceId={workspace.id} userId={user.id} canEdit={can(role, "editContent")} videos={videos} captionsAvailable={!capErr} aiAvailable={process.env.CLIPS_AI_ENABLED === "1" && can(role, "editContent")} initialMediaId={typeof initialMediaId === "string" ? initialMediaId : undefined} maxBytes={await maxUploadBytes(workspace.id)} />
    </StudioShell>
  );
}
