"use server";
import { revalidatePath } from "next/cache";
import { TAG_COLORS, TAG_WORKSPACE_MAX, normalizeTagName } from "@reelsflow/domain";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

/**
 * V5.0 — tags da biblioteca. Autorização final na RLS (leitor lê; editor escreve) e nos gatilhos da migration 73
 * (mesmo workspace para tag e vídeo, limites de quantidade).
 */
type Result = { ok: boolean; message?: string; count?: number; id?: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuids = (v: unknown, max: number) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && UUID.test(x)))].slice(0, max) : []);

async function ctx(slug: string) {
  const { workspace, user } = await requireWorkspace(slug);
  return { supabase: await createClient(), workspaceId: workspace.id, userId: user.id, path: `/w/${slug}/library` };
}
const failMessage = (code?: string, msg?: string) =>
  code === "23505" ? "Já existe uma tag com esse nome (acentos e maiúsculas não diferenciam)."
  : msg?.includes("tag limit") ? `Limite de ${TAG_WORKSPACE_MAX} tags por espaço de trabalho.`
  : msg?.includes("per media") ? "Um dos arquivos já tem o máximo de 30 tags."
  : "Você não tem permissão para alterar tags (é preciso ser editor).";

export async function createTagAction(slug: string, rawName: string, color?: string | null): Promise<Result> {
  const name = normalizeTagName(rawName);
  if (!name) return { ok: false, message: "Digite um nome de tag (até 40 caracteres)." };
  const c = color && (TAG_COLORS as readonly string[]).includes(color) ? color : null;
  const { supabase, workspaceId, userId, path } = await ctx(slug);
  const { data, error } = await supabase.from("media_tags").insert({ workspace_id: workspaceId, name, color: c, created_by: userId }).select("id").single();
  revalidatePath(path);
  return error || !data ? { ok: false, message: failMessage(error?.code, error?.message) } : { ok: true, id: data.id };
}

export async function renameTagAction(slug: string, tagId: string, rawName: string): Promise<Result> {
  const name = normalizeTagName(rawName);
  if (!name || !UUID.test(tagId)) return { ok: false, message: "Nome inválido." };
  const { supabase, workspaceId, path } = await ctx(slug);
  const { data, error } = await supabase.from("media_tags").update({ name }).eq("id", tagId).eq("workspace_id", workspaceId).select("id");
  revalidatePath(path);
  return error || !data?.length ? { ok: false, message: failMessage(error?.code, error?.message) } : { ok: true };
}

/** Exclui a tag (os arquivos continuam; só perdem a tag). */
export async function deleteTagAction(slug: string, tagId: string): Promise<Result> {
  if (!UUID.test(tagId)) return { ok: false, message: "Tag inválida." };
  const { supabase, workspaceId, path } = await ctx(slug);
  const { data, error } = await supabase.from("media_tags").delete().eq("id", tagId).eq("workspace_id", workspaceId).select("id");
  revalidatePath(path);
  return error || !data?.length ? { ok: false, message: failMessage(error?.code, error?.message) } : { ok: true };
}

/** Aplica (add) ou remove as tags nos arquivos selecionados. Idempotente: vínculos repetidos são ignorados. */
export async function setTagsAction(slug: string, mode: "add" | "remove", tagIds: string[], mediaIds: string[]): Promise<Result> {
  const tags = uuids(tagIds, 20);
  const media = uuids(mediaIds, 200);
  if (!tags.length || !media.length) return { ok: false, message: "Escolha ao menos uma tag e um arquivo." };
  const { supabase, workspaceId, path } = await ctx(slug);
  if (mode === "remove") {
    const { data, error } = await supabase.from("media_tag_items").delete().eq("workspace_id", workspaceId).in("tag_id", tags).in("media_asset_id", media).select("tag_id");
    revalidatePath(path);
    return error ? { ok: false, message: failMessage(error.code, error.message) } : { ok: true, count: data?.length ?? 0 };
  }
  const rows = tags.flatMap((tag_id) => media.map((media_asset_id) => ({ tag_id, media_asset_id, workspace_id: workspaceId })));
  const { data, error } = await supabase.from("media_tag_items").upsert(rows, { onConflict: "tag_id,media_asset_id", ignoreDuplicates: true }).select("tag_id");
  revalidatePath(path);
  return error ? { ok: false, message: failMessage(error.code, error.message) } : { ok: true, count: data?.length ?? 0 };
}
