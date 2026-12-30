"use client";
/**
 * M5 — transcrição pelo navegador, usada pelo Editor e pelo Auto Clips:
 *  1. pede à rota do servidor (cache por mídia; desligada no ambiente → mensagem, nada é cobrado);
 *  2. se o formato não é aceito pelo provedor (MOV) ou o arquivo passa de 24 MB, extrai o áudio aqui (M4A leve),
 *     envia à Biblioteca como áudio, espera a análise (duração) e transcreve esse áudio — o tempo é o mesmo do vídeo.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TranscribeSpoken, TranscriptSegment } from "@reelsflow/domain";
import { uploadToLibrary } from "@/lib/split/library";
import { SplitRenderError } from "@/lib/split/render";
import { extractSpeechAudio } from "./extract-audio";

export type TranscribeStep = "requesting" | "extracting" | "uploading" | "waiting" | "transcribing";
/** `detected`: idioma falado (código curto) quando pedido "auto"; o idioma pedido nos demais casos; null se desconhecido. */
export type TranscribeResult = { ok: true; segments: TranscriptSegment[]; cached: boolean; detected: string | null } | { ok: false; code: string; message: string };

type RouteReply = { ok?: boolean; code?: string; message?: string; segments?: unknown; cached?: boolean; detected?: unknown };

async function callRoute(workspace: string, media: string, language: TranscribeSpoken, signal?: AbortSignal): Promise<RouteReply> {
  const res = await fetch("/api/studio/transcribe", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspace, media, language }),
    signal,
  });
  return ((await res.json().catch(() => null)) as RouteReply | null) ?? { ok: false, code: "network", message: "Resposta inválida do servidor." };
}

const asResult = (r: RouteReply): TranscribeResult =>
  r.ok && Array.isArray(r.segments)
    ? { ok: true, segments: r.segments as TranscriptSegment[], cached: Boolean(r.cached), detected: typeof r.detected === "string" ? r.detected : null }
    : { ok: false, code: r.code ?? "error", message: r.message ?? "Não foi possível transcrever agora." };

/**
 * Vídeo → áudio já extraído dele (só neste navegador). Evita extrair e enviar o mesmo áudio de novo
 * (gasta armazenamento) e deixa a transcrição em cache da rota ser reaproveitada sem custo.
 */
const AUDIO_KEY = (videoId: string) => `zellon:audio-of:${videoId}`;
export function extractedAudioFor(videoId: string): string | null {
  try {
    return localStorage.getItem(AUDIO_KEY(videoId));
  } catch {
    return null;
  }
}
function rememberExtractedAudio(videoId: string, audioId: string | null) {
  try {
    if (audioId) localStorage.setItem(AUDIO_KEY(videoId), audioId);
    else localStorage.removeItem(AUDIO_KEY(videoId));
  } catch {
    /* sem armazenamento local: apenas não reaproveita */
  }
}

export async function transcribeMedia(args: {
  supabase: SupabaseClient;
  workspaceId: string;
  mediaId: string;
  mediaName: string;
  language: TranscribeSpoken;
  getBlob: () => Promise<Blob>;
  signal?: AbortSignal;
  onStep?: (s: TranscribeStep, progress?: number) => void;
  /** espera máxima pela análise do áudio extraído (ms) */
  waitMs?: number;
}): Promise<TranscribeResult> {
  const { supabase, workspaceId, mediaId, language, signal } = args;
  try {
    args.onStep?.("requesting");
    const first = await callRoute(workspaceId, mediaId, language, signal);
    if (first.code !== "unsupported_format" && first.code !== "file_too_large") return asResult(first);

    // áudio extraído antes (e ainda na Biblioteca): transcreve direto, sem extrair/enviar de novo
    const known = extractedAudioFor(mediaId);
    if (known) {
      const { data } = await supabase.from("media_assets").select("id, duration_ms, status, deleted_at").eq("id", known).maybeSingle();
      const row = data as { duration_ms: number | null; status: string; deleted_at: string | null } | null;
      if (row && !row.deleted_at && row.status !== "failed" && row.duration_ms) {
        args.onStep?.("transcribing");
        return asResult(await callRoute(workspaceId, known, language, signal));
      }
      rememberExtractedAudio(mediaId, null);
    }

    args.onStep?.("extracting", 0);
    const audio = await extractSpeechAudio(await args.getBlob(), { signal, onProgress: (p) => args.onStep?.("extracting", p) });
    args.onStep?.("uploading");
    const { mediaId: audioId } = await uploadToLibrary(supabase, { workspaceId, blob: audio.blob, name: `Áudio de ${args.mediaName}`.slice(0, 80), mime: "audio/mp4" });
    rememberExtractedAudio(mediaId, audioId);
    // a rota usa a duração gravada pela análise do worker: espera ela aparecer
    args.onStep?.("waiting");
    const deadline = Date.now() + (args.waitMs ?? 120_000);
    for (;;) {
      if (signal?.aborted) return { ok: false, code: "canceled", message: "Cancelado." };
      const { data } = await supabase.from("media_assets").select("duration_ms, status").eq("id", audioId).maybeSingle();
      const row = data as { duration_ms: number | null; status: string } | null;
      if (row?.status === "failed") return { ok: false, code: "media_unavailable", message: "O áudio extraído não passou na análise da Biblioteca." };
      if (row?.duration_ms) break;
      if (Date.now() > deadline) return { ok: false, code: "timeout", message: "A análise do áudio está demorando. Tente de novo em alguns minutos (o áudio já está na Biblioteca)." };
      await new Promise((r) => setTimeout(r, 3000));
    }
    args.onStep?.("transcribing");
    return asResult(await callRoute(workspaceId, audioId, language, signal));
  } catch (e) {
    if (signal?.aborted) return { ok: false, code: "canceled", message: "Cancelado." };
    if (e instanceof SplitRenderError) return { ok: false, code: e.code, message: e.message };
    return { ok: false, code: "network", message: "Falha de conexão ao transcrever. Tente de novo." };
  }
}
