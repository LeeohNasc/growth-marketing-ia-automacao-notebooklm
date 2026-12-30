"use server";
import { revalidatePath } from "next/cache";
import { signReadUrls } from "@/lib/storage/object-store";
import { BULK_MAX, buildBulkStudio, can, normalizeBrandKit, pickReusableTranscript, type BrandKit, type SavedTranscriptRow, collectionNameSchema, extraHashtags, fieldErrors, normalizeBulkPreset, normalizeHashtags, updateMediaSchema, type TranscriptSegment } from "@reelsflow/domain";
import type { Json } from "@/lib/database.types";
import type { ActionState } from "@/lib/action-state";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { reserveEgress, type PlaybackReason } from "@/lib/storage/egress";

/**
 * Todas as ações revalidam o workspace pela URL (slug) e dependem da RLS /
 * funções SECURITY DEFINER do banco para a autorização final.
 */
async function ctx(slug: string) {
  const { workspace } = await requireWorkspace(slug);
  return { supabase: await createClient(), workspaceId: workspace.id, path: `/w/${slug}/library` };
}

const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 500) : []);

export async function deleteMediaAction(slug: string, mediaIds: string[]) {
  const { supabase, path } = await ctx(slug);
  const { data, error } = await supabase.rpc("delete_media", { p_ids: ids(mediaIds) });
  revalidatePath(path);
  return error ? { ok: false, message: "Você não tem permissão para excluir estes vídeos." } : { ok: true, count: data ?? 0 };
}

export async function restoreMediaAction(slug: string, mediaIds: string[]) {
  const { supabase, path } = await ctx(slug);
  const { data, error } = await supabase.rpc("restore_media", { p_ids: ids(mediaIds) });
  revalidatePath(path);
  return error ? { ok: false, message: "Não foi possível restaurar." } : { ok: true, count: data ?? 0 };
}

export async function retryProcessingAction(slug: string, mediaIds: string[]) {
  const { supabase, path } = await ctx(slug);
  const { data, error } = await supabase.rpc("retry_media_processing", { p_ids: ids(mediaIds) });
  revalidatePath(path);
  return error ? { ok: false, message: "Não foi possível reprocessar." } : { ok: true, count: data ?? 0 };
}

export async function updateMediaAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const slug = String(formData.get("slug") ?? "");
  const id = String(formData.get("id") ?? "");
  const values = { name: String(formData.get("name") ?? ""), caption: String(formData.get("caption") ?? ""), hashtags: String(formData.get("hashtags") ?? "") };
  const parsed = updateMediaSchema.safeParse(values);
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error), values };
  const { supabase, workspaceId, path } = await ctx(slug);
  const { data, error } = await supabase
    .from("media_assets")
    .update({ name: parsed.data.name, default_caption: parsed.data.caption || null, default_hashtags: extraHashtags(parsed.data.caption, normalizeHashtags(parsed.data.hashtags)) })
    .eq("id", id)
    .eq("workspace_id", workspaceId)
    .select("id");
  if (error || !data?.length) return { message: "Não foi possível salvar (permissão de editor necessária).", values };
  revalidatePath(path);
  return { ok: true, message: "Alterações salvas.", values };
}

/** URL de leitura com o motivo da recusa (limite, anti-abuso, capacidade ou não encontrado). */
export async function getPlaybackAction(slug: string, mediaId: string): Promise<{ url: string | null; reason: PlaybackReason }> {
  const { supabase, workspaceId } = await ctx(slug);
  const { data: m } = await supabase.from("media_assets").select("storage_path").eq("id", mediaId).eq("workspace_id", workspaceId).maybeSingle();
  if (!m) return { url: null, reason: "missing" };
  // Tráfego de saída (mig 53) + concessão de leitura do vídeo (mig 54). Sem concessão, o Storage recusa a assinatura.
  const reason = await reserveEgress(supabase, workspaceId, [mediaId], "preview");
  if (reason !== "ok") return { url: null, reason };
  const url = (await signReadUrls(supabase, [m.storage_path], 600)).get(m.storage_path);
  return url ? { url, reason: "ok" } : { url: null, reason: "missing" };
}

export async function getPlaybackUrlAction(slug: string, mediaId: string): Promise<string | null> {
  return (await getPlaybackAction(slug, mediaId)).url;
}

export async function createCollectionAction(slug: string, name: string) {
  const parsed = collectionNameSchema.safeParse(name);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Nome inválido." };
  const { supabase, workspaceId, path } = await ctx(slug);
  const { data: auth } = await supabase.auth.getUser();
  const { data, error } = await supabase
    .from("collections")
    .insert({ workspace_id: workspaceId, name: parsed.data, created_by: auth.user!.id })
    .select("id")
    .single();
  revalidatePath(path);
  if (error) return { ok: false, message: error.code === "23505" ? "Já existe uma coleção com esse nome." : "Não foi possível criar a coleção." };
  return { ok: true, id: data.id };
}

export async function deleteCollectionAction(slug: string, collectionId: string) {
  const { supabase, workspaceId, path } = await ctx(slug);
  const { error } = await supabase.from("collections").delete().eq("id", collectionId).eq("workspace_id", workspaceId);
  revalidatePath(path);
  return { ok: !error };
}

export async function addToCollectionAction(slug: string, collectionId: string, mediaIds: string[]) {
  const { supabase, workspaceId, path } = await ctx(slug);
  const { data: existing } = await supabase.from("collection_items").select("media_asset_id, position").eq("collection_id", collectionId);
  const have = new Set((existing ?? []).map((e) => e.media_asset_id));
  let next = Math.max(-1, ...(existing ?? []).map((e) => e.position)) + 1;
  const rows = ids(mediaIds)
    .filter((m) => !have.has(m))
    .map((m) => ({ collection_id: collectionId, media_asset_id: m, workspace_id: workspaceId, position: next++ }));
  if (rows.length) {
    const { error } = await supabase.from("collection_items").insert(rows);
    if (error) return { ok: false, message: "Não foi possível adicionar à coleção." };
  }
  revalidatePath(path);
  return { ok: true, count: rows.length };
}

export async function removeFromCollectionAction(slug: string, collectionId: string, mediaIds: string[]) {
  const { supabase, path } = await ctx(slug);
  const { error } = await supabase.from("collection_items").delete().eq("collection_id", collectionId).in("media_asset_id", ids(mediaIds));
  revalidatePath(path);
  return { ok: !error };
}

export async function reorderCollectionAction(slug: string, collectionId: string, orderedIds: string[]) {
  const { supabase, path } = await ctx(slug);
  const { error } = await supabase.rpc("reorder_collection", { p_collection: collectionId, p_media: ids(orderedIds) });
  revalidatePath(path);
  return { ok: !error };
}

/** Move um vídeo uma posição para cima/baixo na ordem manual da coleção. */
export async function moveInCollectionAction(slug: string, collectionId: string, mediaId: string, direction: -1 | 1) {
  const { supabase } = await ctx(slug);
  const { data } = await supabase.from("collection_items").select("media_asset_id").eq("collection_id", collectionId).order("position").order("added_at");
  const order = (data ?? []).map((r) => r.media_asset_id);
  const i = order.indexOf(mediaId);
  const j = i + direction;
  if (i < 0 || j < 0 || j >= order.length) return { ok: false };
  [order[i], order[j]] = [order[j]!, order[i]!];
  return reorderCollectionAction(slug, collectionId, order);
}

export type BulkStudioResult =
  | { ok: true; created: { id: string; title: string; captions: boolean }[]; skipped: { name: string; reason: string }[] }
  | { ok: false; message: string };

/**
 * Edição em massa: um rascunho do Studio por vídeo com o mesmo ajuste. Sem exportar, sem publicar e sem IA —
 * legendas só quando o vídeo já tem transcrição salva no idioma escolhido.
 */
export async function bulkStudioAction(slug: string, mediaIds: string[], rawPreset: unknown, brandKitId?: string | null): Promise<BulkStudioResult> {
  const { workspace, user, role } = await requireWorkspace(slug);
  if (!can(role, "editContent")) return { ok: false, message: "Você não tem permissão para criar projetos." };
  const list = [...new Set(ids(mediaIds))];
  if (!list.length) return { ok: false, message: "Selecione ao menos um vídeo." };
  if (list.length > BULK_MAX) return { ok: false, message: `Selecione no máximo ${BULK_MAX} vídeos por vez.` };
  const preset = normalizeBulkPreset(rawPreset);
  const supabase = await createClient();
  const { data: media, error } = await supabase
    .from("media_assets")
    .select("id, name, duration_ms, status, mime_type, deleted_at, sha256")
    .eq("workspace_id", workspace.id)
    .in("id", list);
  if (error) return { ok: false, message: "Não foi possível ler os vídeos selecionados." };
  const skipped: { name: string; reason: string }[] = [];
  const usable = (media ?? []).filter((m) => {
    const why = m.deleted_at ? "na lixeira" : !m.mime_type?.startsWith("video/") ? "não é vídeo" : m.status !== "ready" ? "ainda não está pronto" : !m.duration_ms ? "sem duração conhecida" : null;
    if (why) skipped.push({ name: m.name, reason: why });
    return !why;
  });
  if (!usable.length) return { ok: true, created: [], skipped };
  // V5.0: kit de identidade visual (opcional), lido com a RLS do usuário e do MESMO workspace
  let brand: BrandKit | null = null;
  if (brandKitId) {
    const { data: k } = await supabase.from("brand_kits").select("config").eq("id", brandKitId).eq("workspace_id", workspace.id).maybeSingle();
    if (!k) return { ok: false, message: "Kit da marca não encontrado." };
    brand = normalizeBrandKit(k.config);
  }
  // V5.0: só transcrição compatível (mesmo arquivo pela versão sha256, idioma pedido ou detectado), sem IA
  const segs = new Map<string, TranscriptSegment[]>();
  if (preset.captions) {
    const { data: tr } = await supabase
      .from("studio_transcripts")
      .select("id, media_id, media_sha256, language, detected_language, engine_version, created_at, segments")
      .eq("workspace_id", workspace.id)
      .in("media_id", usable.map((m) => m.id))
      .order("created_at", { ascending: false })
      .limit(200);
    for (const m of usable) {
      const v = pickReusableTranscript((tr ?? []) as SavedTranscriptRow[], { id: m.id, sha256: m.sha256 }, preset.language);
      if (v.kind === "reusable") segs.set(m.id, v.best.segments);
    }
  }
  const rows = usable.map((m) => {
    const b = buildBulkStudio({ id: m.id, name: m.name, durationS: m.duration_ms! / 1000 }, preset, segs.get(m.id), brand);
    return {
      workspace_id: workspace.id,
      created_by: user.id,
      title: b.title,
      config: JSON.parse(JSON.stringify(b.config)) as Json,
      ...(b.captions ? { captions: JSON.parse(JSON.stringify(b.captions)) as Json } : {}),
    };
  });
  const { data: ins, error: insErr } = await supabase.from("studio_projects").insert(rows).select("id, title, captions");
  if (insErr || !ins) return { ok: false, message: "Não foi possível criar os projetos." };
  if (preset.captions) for (const m of usable) if (!segs.has(m.id)) skipped.push({ name: m.name, reason: "criado sem legendas (sem transcrição salva neste idioma)" });
  revalidatePath(`/w/${slug}/create`);
  return { ok: true, created: ins.map((r) => ({ id: r.id, title: r.title, captions: Boolean(r.captions) })), skipped };
}
