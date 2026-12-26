import { chunkTranscript, dedupeCandidates, type ClipCandidate, type ClipTarget, type TranscribeLanguage, type TranscriptSegment } from "@reelsflow/domain";

/**
 * Análise de cortes por IA em JANELAS (vídeos longos): divide a transcrição (tempos absolutos preservados), chama
 * /api/studio/clips uma janela por vez (sequencial: respeita tokens/min e a concorrência 1 por usuário), espera e tenta
 * de novo quando o servidor manda aguardar (até `maxRetries`, só para recusas temporárias), segue para a próxima janela
 * quando uma falha de vez, e junta tudo sem duplicados. Quem chama completa com a seleção heurística (fallback).
 */
export type WindowResult = { index: number; startS: number; endS: number; ok: boolean; cached?: boolean; message?: string; attempts: number };
export type ClipsAiResult = { candidates: ClipCandidate[]; windows: WindowResult[]; stopped?: "canceled" | "quota" };

const RETRYABLE = new Set(["rate_limited", "provider_busy", "busy"]);
/** Cotas esgotadas: não adianta tentar as janelas seguintes. */
const QUOTA = new Set(["user_daily_limit", "workspace_daily_limit", "workspace_monthly_limit", "global_limit", "global_monthly_limit", "budget_exhausted", "disabled", "not_configured", "forbidden", "plan_limit"]);

export async function analyzeClipsWithAi(args: {
  workspaceId: string;
  mediaId: string;
  target: ClipTarget;
  language: TranscribeLanguage;
  segments: readonly TranscriptSegment[];
  maxTotal: number;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}): Promise<ClipsAiResult> {
  const doFetch = args.fetchImpl ?? fetch;
  const sleep = args.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const maxRetries = args.maxRetries ?? 2;
  const windows = chunkTranscript(args.segments, { overlapS: Math.ceil(args.target * 1.25) });
  const lists: ClipCandidate[][] = [];
  const results: WindowResult[] = [];
  let stopped: ClipsAiResult["stopped"];
  for (const w of windows) {
    if (args.signal?.aborted) {
      stopped = "canceled";
      break;
    }
    args.onProgress?.(w.index, windows.length);
    let attempts = 0;
    let res: WindowResult = { index: w.index, startS: w.startS, endS: w.endS, ok: false, attempts: 0 };
    for (;;) {
      attempts++;
      let j: { ok?: boolean; code?: string; message?: string; retryAfter?: number; candidates?: ClipCandidate[]; cached?: boolean } | null = null;
      try {
        const r = await doFetch("/api/studio/clips", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ workspace: args.workspaceId, media: args.mediaId, target: args.target, language: args.language, segments: w.segments.map((g) => ({ s: g.s, e: g.e, t: g.t.slice(0, 2000) })) }),
          signal: args.signal,
        });
        j = await r.json().catch(() => null);
      } catch {
        if (args.signal?.aborted) break;
        j = { ok: false, code: "network", message: "sem conexão" };
      }
      if (j?.ok && Array.isArray(j.candidates)) {
        lists.push(j.candidates);
        res = { ...res, ok: true, cached: Boolean(j.cached), attempts };
        break;
      }
      const code = j?.code ?? "provider_error";
      res = { ...res, ok: false, message: j?.message ?? "falha na análise", attempts };
      if (QUOTA.has(code)) {
        stopped = "quota";
        break;
      }
      const wait = Math.min(60, Math.max(1, j?.retryAfter ?? 5));
      if (!RETRYABLE.has(code) || attempts > maxRetries) break;
      await sleep(wait * 1000);
    }
    results.push(res);
    if (stopped || args.signal?.aborted) {
      stopped ??= "canceled";
      break;
    }
  }
  args.onProgress?.(windows.length, windows.length);
  return { candidates: dedupeCandidates(lists, args.maxTotal), windows: results, stopped };
}
