"use client";
/**
 * Tradução das legendas pelo navegador: divide em lotes (chunkForTranslation) e pede um lote por vez à rota
 * (concorrência 1, como as cotas da IA). Só aplica se TODOS os lotes voltarem: nunca mistura idiomas.
 */
import { applyTranslation, chunkForTranslation, type TranscribeLanguage, type TranscriptSegment } from "@reelsflow/domain";

export type TranslateResult = { ok: true; segments: TranscriptSegment[] } | { ok: false; code: string; message: string };

export async function translateSegments(args: {
  workspaceId: string;
  mediaId: string;
  target: TranscribeLanguage;
  source: string | null;
  segments: TranscriptSegment[];
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}): Promise<TranslateResult> {
  const chunks = chunkForTranslation(args.segments);
  const texts: string[] = [];
  try {
    for (let i = 0; i < chunks.length; i++) {
      args.onProgress?.(i, chunks.length);
      const res = await fetch("/api/studio/captions-translate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspace: args.workspaceId, media: args.mediaId, target: args.target, source: args.source, texts: chunks[i]!.map((s) => s.t) }),
        signal: args.signal,
      });
      const r = ((await res.json().catch(() => null)) as { ok?: boolean; texts?: unknown; code?: string; message?: string } | null) ?? {};
      if (!r.ok || !Array.isArray(r.texts) || r.texts.length !== chunks[i]!.length) {
        return { ok: false, code: r.code ?? "error", message: r.message ?? "Não foi possível traduzir agora." };
      }
      texts.push(...(r.texts as string[]));
    }
    args.onProgress?.(chunks.length, chunks.length);
    return { ok: true, segments: applyTranslation(args.segments, texts) };
  } catch {
    if (args.signal?.aborted) return { ok: false, code: "canceled", message: "Cancelado." };
    return { ok: false, code: "network", message: "Falha de conexão ao traduzir. Tente de novo." };
  }
}
