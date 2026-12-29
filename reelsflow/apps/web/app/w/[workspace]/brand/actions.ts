"use server";
import { revalidatePath } from "next/cache";
import { BRAND_KIT_MAX, duplicateKitName, normalizeBrandKit, serializeBrandKit } from "@reelsflow/domain";
import type { Json } from "@/lib/database.types";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

/**
 * V5.0 — kits de identidade visual. Autorização final na RLS (editor escreve) e no gatilho da migration 73
 * (logotipo do mesmo workspace, limite de 20 kits). Nenhuma ação altera projetos existentes.
 */
type Result = { ok: boolean; message?: string; id?: string; name?: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function ctx(slug: string) {
  const { workspace, user } = await requireWorkspace(slug);
  return { supabase: await createClient(), workspaceId: workspace.id, userId: user.id, path: `/w/${slug}/brand` };
}
const cleanName = (v: string) => v.replace(/\s+/g, " ").trim().slice(0, 80);
const fail = (err?: { code?: string; message?: string } | null): Result => ({
  ok: false,
  message: err?.message?.includes("limit")
    ? `Limite de ${BRAND_KIT_MAX} kits por espaço de trabalho.`
    : err?.message?.includes("logo")
      ? "O logotipo precisa ser uma imagem da biblioteca deste espaço de trabalho."
      : "Não foi possível salvar (é preciso ser editor).",
});

export async function saveBrandKitAction(slug: string, input: { id?: string | null; name: string; config: unknown }): Promise<Result> {
  const name = cleanName(input.name);
  if (!name) return { ok: false, message: "Dê um nome ao kit." };
  const config = serializeBrandKit(normalizeBrandKit(input.config)) as Json;
  const { supabase, workspaceId, userId, path } = await ctx(slug);
  if (input.id) {
    if (!UUID.test(input.id)) return { ok: false, message: "Kit inválido." };
    const { data, error } = await supabase.from("brand_kits").update({ name, config }).eq("id", input.id).eq("workspace_id", workspaceId).select("id");
    revalidatePath(path);
    return error || !data?.length ? fail(error) : { ok: true, id: input.id };
  }
  const { data, error } = await supabase.from("brand_kits").insert({ workspace_id: workspaceId, name, config, created_by: userId }).select("id").single();
  revalidatePath(path);
  return error || !data ? fail(error) : { ok: true, id: data.id };
}

export async function duplicateBrandKitAction(slug: string, id: string): Promise<Result> {
  if (!UUID.test(id)) return { ok: false, message: "Kit inválido." };
  const { supabase, workspaceId, userId, path } = await ctx(slug);
  const { data: all } = await supabase.from("brand_kits").select("id, name, config").eq("workspace_id", workspaceId);
  const src = all?.find((k) => k.id === id);
  if (!src) return { ok: false, message: "Kit não encontrado." };
  const name = duplicateKitName(src.name, (all ?? []).map((k) => k.name));
  const { data, error } = await supabase.from("brand_kits").insert({ workspace_id: workspaceId, name, config: src.config, created_by: userId }).select("id").single();
  revalidatePath(path);
  return error || !data ? fail(error) : { ok: true, id: data.id, name };
}

/** Exclui o kit. Projetos que já usaram o estilo continuam iguais (o estilo foi copiado para eles). */
export async function deleteBrandKitAction(slug: string, id: string): Promise<Result> {
  if (!UUID.test(id)) return { ok: false, message: "Kit inválido." };
  const { supabase, workspaceId, path } = await ctx(slug);
  const { data, error } = await supabase.from("brand_kits").delete().eq("id", id).eq("workspace_id", workspaceId).select("id");
  revalidatePath(path);
  return error || !data?.length ? fail(error) : { ok: true };
}
