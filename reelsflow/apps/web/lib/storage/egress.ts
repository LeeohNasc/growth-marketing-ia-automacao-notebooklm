import type { SupabaseClient } from "@supabase/supabase-js";

/** Motivo de recusa de uma URL de mídia. `missing` = arquivo realmente não encontrado (ou sem acesso). */
export type PlaybackReason = "ok" | "limit" | "capacity" | "rate" | "missing";
export type EgressPurpose = "preview" | "download" | "publish" | "process" | "export";

type Rpc = (fn: string, a: object) => Promise<{ data: { ok?: boolean; reason?: string } | null; error: { code?: string } | null }>;

/**
 * Conta o tráfego (estimado) e obtém a concessão de leitura dos vídeos (migrations 53/54). Sem a 53/54 no banco
 * (função ausente), segue como antes: a política antiga do Storage ainda permite a leitura.
 */
export async function reserveEgress(supabase: SupabaseClient, workspaceId: string, mediaIds: string[], purpose: EgressPurpose): Promise<PlaybackReason> {
  if (!mediaIds.length) return "ok";
  const { data, error } = await (supabase.rpc as unknown as Rpc)("egress_reserve", { p_workspace: workspaceId, p_media: mediaIds, p_purpose: purpose });
  if (error?.code === "54000") return "rate";
  if (error?.code === "42501") return "missing";
  if (data?.ok === false) return data.reason === "infra_egress_cap" ? "capacity" : "limit";
  return "ok";
}

/** `<workspace>/<media>/...` → ids; caminhos de imagem e de Card Editorial não precisam de concessão. */
export function mediaIdsNeedingGrant(paths: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const p of paths) {
    if (/\.(jpe?g|png|webp)$/i.test(p) || /^[0-9a-f-]{36}\/cards\//.test(p)) continue;
    const m = /^([0-9a-f-]{36})\/([0-9a-f-]{36})\//.exec(p);
    if (!m) continue;
    const list = out.get(m[1]!) ?? [];
    if (!list.includes(m[2]!)) list.push(m[2]!);
    out.set(m[1]!, list);
  }
  return out;
}
