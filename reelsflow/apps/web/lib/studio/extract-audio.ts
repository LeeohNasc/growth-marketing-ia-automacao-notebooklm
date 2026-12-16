"use client";
/**
 * M5 — extrai o áudio de um vídeo que o provedor de transcrição não aceita (MOV) ou que passa do limite de tamanho
 * (24 MB): AAC mono 16 kHz em M4A (~0,5 MB/min, o bastante para fala). Roda no navegador, com cancelamento e
 * progresso; o vídeo original não é alterado. Limite de duração para não travar a aba em vídeos enormes.
 */
import { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, QUALITY_LOW } from "mediabunny";
import { SplitRenderError, canMixAudio } from "@/lib/split/render";

export const EXTRACT_MAX_S = 30 * 60;
/** Mesmo teto da rota (MAX_FILE): acima disso, extrair antes de transcrever. */
export const TRANSCRIBE_MAX_BYTES = 24 * 1024 * 1024;
const PROVIDER_MIMES = new Set(["video/mp4", "audio/mp4", "audio/mpeg"]);

export const needsAudioExtraction = (mime: string | null | undefined, size: number) => !PROVIDER_MIMES.has((mime ?? "").toLowerCase()) || size > TRANSCRIBE_MAX_BYTES;

export async function extractSpeechAudio(blob: Blob, opts: { signal?: AbortSignal; onProgress?: (p: number) => void } = {}): Promise<{ blob: Blob; durationS: number }> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const track = await input.getPrimaryAudioTrack();
  if (!track) throw new SplitRenderError("no_audio", "Este vídeo não tem áudio para transcrever.");
  const durationS = await input.computeDuration();
  if (durationS > EXTRACT_MAX_S) throw new SplitRenderError("too_long", `O vídeo tem mais de ${EXTRACT_MAX_S / 60} minutos. Corte um trecho menor antes de transcrever.`);
  // AAC no navegador ou, sem ele, o codificador WASM (mesmo caminho da exportação)
  if (!(await canMixAudio())) throw new SplitRenderError("no_aac_encoder", "Este navegador não gera áudio AAC. Use Chrome, Edge ou Safari atualizados.");
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const conv = await Conversion.init({
    input,
    output,
    video: { discard: true },
    audio: { codec: "aac", numberOfChannels: 1, sampleRate: 16_000, quality: QUALITY_LOW, forceTranscode: true },
  });
  if (!conv.isValid) throw new SplitRenderError("extract", "Não foi possível ler o áudio deste vídeo.");
  const onAbort = () => void conv.cancel();
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  conv.onProgress = (p) => opts.onProgress?.(p);
  try {
    await conv.execute();
  } catch (e) {
    if (opts.signal?.aborted) throw new SplitRenderError("canceled", "Extração cancelada.");
    throw new SplitRenderError("extract", e instanceof Error ? `Falha ao extrair o áudio: ${e.message}` : "Falha ao extrair o áudio.");
  } finally {
    opts.signal?.removeEventListener("abort", onAbort);
  }
  const buf = output.target.buffer;
  if (!buf) throw new SplitRenderError("extract", "A extração não produziu áudio.");
  return { blob: new Blob([buf], { type: "audio/mp4" }), durationS };
}
