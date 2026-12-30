import type { Metadata } from "next";
import { EXPORT_QUEUE_MAX, can, flagCaptions, normalizeBrandKit, normalizeCaptions, normalizeStudio, totalDuration } from "@reelsflow/domain";
import { PageHeader } from "@/components/page-header";
import { storageCapacity } from "@/lib/limits";
import { signPaths } from "@/lib/media";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { ExportQueuePanel, type ExportProject } from "./export-queue";

export const metadata: Metadata = { title: "Exportação em lote" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Batch Export V5.1: escolhe projetos do Studio (rascunhos da edição em massa, cortes do Auto Clips ou projetos
 * manuais) e exporta um por vez neste navegador. Tudo lido com a RLS do usuário e filtrado pelo workspace.
 */
export default async function ExportQueuePage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ ids?: string }> }) {
  const { workspace: slug } = await params;
  const { ids } = await searchParams;
  const { user, workspace, role } = await requireWorkspace(slug);
  const supabase = await createClient();
  const [{ data: rows }, { data: kits }, storage] = await Promise.all([
    supabase
      .from("studio_projects")
      .select("id, title, config, captions, render_status, rendered_media_id, updated_at")
      .eq("workspace_id", workspace.id)
      .order("updated_at", { ascending: false })
      .limit(60),
    supabase.from("brand_kits").select("id, name, config").eq("workspace_id", workspace.id).order("name").limit(20),
    storageCapacity(workspace.id),
  ]);
  const parsed = (rows ?? []).map((r) => {
    const cfg = normalizeStudio(r.config);
    const caps = normalizeCaptions(r.captions ?? null);
    return {
      r,
      cfg,
      flagged: Object.values(caps.tracks).reduce((n, t) => n + flagCaptions(t.cues).length, 0),
      firstMedia: cfg.clips[0]?.mediaId ?? null,
    };
  });
  // miniaturas: a do MP4 exportado, senão a do 1º vídeo do projeto (só thumbnails, nunca o arquivo)
  const mediaIds = [...new Set(parsed.flatMap((p) => [p.r.rendered_media_id, p.firstMedia]).filter((x): x is string => !!x))];
  const { data: media } = mediaIds.length
    ? await supabase.from("media_assets").select("id, thumbnail_path, status, deleted_at").eq("workspace_id", workspace.id).in("id", mediaIds)
    : { data: [] as { id: string; thumbnail_path: string | null; status: string; deleted_at: string | null }[] };
  const byId = new Map((media ?? []).map((m) => [m.id, m]));
  const urls = await signPaths((media ?? []).map((m) => m.thumbnail_path).filter((p): p is string => !!p), 3600);
  const thumb = (id: string | null) => {
    const m = id ? byId.get(id) : undefined;
    return m?.thumbnail_path ? (urls.get(m.thumbnail_path) ?? null) : null;
  };
  const projects: ExportProject[] = parsed.map(({ r, cfg, flagged, firstMedia }) => {
    // aviso antecipado só para o 1º vídeo (o resto é conferido na exportação, item a item)
    const first = firstMedia ? byId.get(firstMedia) : undefined;
    const missing = !!firstMedia && (!first || first.deleted_at !== null);
    return {
      id: r.id,
      title: r.title,
      durationS: totalDuration(cfg),
      format: cfg.format ?? "9:16",
      clips: cfg.clips.length,
      exported: r.render_status === "ready" || r.render_status === "processing",
      renderedMediaId: r.rendered_media_id,
      thumbUrl: thumb(r.rendered_media_id) ?? thumb(firstMedia),
      flagged,
      problem: !cfg.clips.length ? "Sem clipes" : missing ? "Vídeo de origem na lixeira ou removido" : null,
      updatedAt: r.updated_at,
    };
  });
  const preselect = (ids ?? "").split(",").filter((x) => UUID.test(x) && projects.some((p) => p.id === x)).slice(0, EXPORT_QUEUE_MAX);
  return (
    <div className="grid max-w-page gap-6">
      <PageHeader title="Exportação em lote" description="Escolha até 10 projetos e gere os vídeos um de cada vez, neste navegador. Os arquivos vão para a Biblioteca e os projetos não são alterados." />
      <ExportQueuePanel
        slug={slug}
        workspaceId={workspace.id}
        userId={user.id}
        canEdit={can(role, "editContent")}
        projects={projects}
        kits={(kits ?? []).map((k) => ({ id: k.id, name: k.name, kit: normalizeBrandKit(k.config) }))}
        preselect={preselect}
        storageFreeBytes={storage ? Math.max(0, Math.min(storage.limit_bytes - storage.used_bytes, storage.service_free_bytes)) : null}
      />
    </div>
  );
}
