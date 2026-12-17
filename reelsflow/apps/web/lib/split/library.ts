"use client";
import { planLimitMessage } from "@/lib/limits-messages";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sha256File } from "@/lib/upload/hash";
import { SplitRenderError } from "./render";

/**
 * Envia um vídeo para a Biblioteca pelo mesmo caminho verificado de qualquer mídia:
 * SHA-256 → begin_media_upload (limites do plano) → upload → complete_media_upload.
 * O worker analisa o arquivo depois (tipo real, codec, duração). Nunca sobrescreve: sempre mídia nova.
 */
export const MAX_SPLIT_BYTES = 50 * 1024 * 1024; // limite atual do armazenamento por arquivo
/** Áudio (MP3/M4A) só entra como música do Editor de vídeo (migration 28). */
export type LibraryMime = "video/mp4" | "video/quicktime" | "audio/mpeg" | "audio/mp4";
const EXT: Record<LibraryMime, string> = { "video/mp4": "mp4", "video/quicktime": "mov", "audio/mpeg": "mp3", "audio/mp4": "m4a" };

export async function uploadToLibrary(
  supabase: SupabaseClient,
  args: { workspaceId: string; blob: Blob; name: string; mime?: LibraryMime; thumbnail?: Blob | null; onStep?: (s: "hashing" | "uploading" | "finalizing") => void },
): Promise<{ mediaId: string }> {
  const { workspaceId, blob } = args;
  if (blob.size > MAX_SPLIT_BYTES) {
    throw new SplitRenderError("too_large", `O arquivo tem ${(blob.size / 1024 / 1024).toFixed(0)} MB; o limite atual é 50 MB por arquivo. Encurte o trecho ou use um vídeo menor.`);
  }
  args.onStep?.("hashing");
  const digest = await sha256File(blob);
  const mime = args.mime ?? "video/mp4";
  const name = `${args.name.replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80) || "Tela dividida"}.${EXT[mime]}`;
  const { data: begun, error: beginErr } = await supabase.rpc("begin_media_upload", {
    p_workspace: workspaceId,
    p_files: [{ name, size: blob.size, mime, sha256: digest }],
  });
  const row = (begun as { media_id: string; storage_path: string }[] | null)?.[0];
  if (beginErr || !row) {
    throw new SplitRenderError("begin", planLimitMessage(beginErr?.message) ?? "Não foi possível registrar o arquivo na Biblioteca.");
  }
  args.onStep?.("uploading");
  // Com Blob/File o supabase-js envia o tipo do PRÓPRIO arquivo e ignora contentType. O navegador pode rotular
  // .m4a como "audio/x-m4a" (ou MP3 como "audio/mp3"), que o bucket recusa: reembala com o tipo já validado.
  const body = blob.type === mime ? blob : new Blob([blob], { type: mime });
  const { error: upErr } = await supabase.storage.from("media").upload(row.storage_path, body, { contentType: mime, upsert: false });
  if (upErr) {
    await supabase.rpc("cancel_media_upload", { p_media: row.media_id });
    throw new SplitRenderError("upload", "Falha ao enviar o arquivo. Verifique a conexão e tente novamente.");
  }
  if (args.thumbnail) {
    await supabase.storage.from("media").upload(`${workspaceId}/${row.media_id}/thumb.jpg`, args.thumbnail, { contentType: "image/jpeg", upsert: false });
  }
  args.onStep?.("finalizing");
  const { data: completed, error: compErr } = await supabase.rpc("complete_media_upload", { p_media: row.media_id });
  if (compErr || completed === "failed") throw new SplitRenderError("complete", "O arquivo recebido não confere com o enviado. Tente novamente.");
  return { mediaId: row.media_id };
}
