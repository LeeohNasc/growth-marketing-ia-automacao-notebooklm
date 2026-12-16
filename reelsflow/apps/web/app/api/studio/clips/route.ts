import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createGroq } from "@ai-sdk/groq";
import { generateText, Output } from "ai";
import { z } from "zod";
import {
  CLIP_TARGETS,
  TRANSCRIBE_LANGUAGES,
  buildClipsPrompt,
  costMicros,
  estimateTokens,
  parseClipsResponse,
  type ClipTarget,
  type TranscribeLanguage,
  type TranscriptSegment,
} from "@reelsflow/domain";
import { sameOrigin } from "@/lib/billing/server";
import { AI_ERROR_TEXT, aiBegin, aiConfig, classify, errorCodeWithStatus, type AiErrorCode } from "@/lib/ai/server";
import { modelAvailable } from "@/lib/ai/models";
import { providerFetch, type RateLimits } from "@/lib/ai/provider";
import { serverKeyArg } from "@/lib/ai/server-key";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST JSON {workspace, media, target, language, segments} → {ok, candidates, dropped} | {ok:false, code, message}.
 *
 * Análise de cortes do Auto Clips por IA (texto da transcrição → trechos sugeridos). DESLIGADA sem CLIPS_AI_ENABLED=1.
 * Só sugere: nada é gerado, salvo ou publicado aqui. O navegador recebe candidatos JÁ VALIDADOS (parseClipsResponse:
 * tempos limitados à duração REAL da mídia lida do banco, encaixados em início/fim de frase, duração conferida, sem
 * sobreposição). Se a IA falhar ou devolver lixo, o navegador usa a seleção heurística (fallback).
 *
 * CUSTO: mesmo caminho e mesmas cotas da IA de texto (ai_begin/ai_finish com a chave do servidor; contabilizada como
 * "analyze", que já existe no banco — sem migration nova): ritmo por usuário, concorrência 1, cotas diárias/mensais,
 * tokens/min e orçamento diário global. Entrada truncada em CLIPS_INPUT_CHARS e saída limitada a MAX_OUT tokens, com o
 * modelo rápido. Prompt e resposta não são gravados.
 */

const MAX_BODY = 160 * 1024;
const MAX_SEGMENTS = 2000;
/** Transcrição enviada ao modelo: ~3 mil tokens. Cabe na janela global de tokens/min com folga. */
const CLIPS_INPUT_CHARS = 10_000;
const MAX_OUT = 1500;
const MAX_CLIPS = 8;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const OUTPUT = z.object({
  clips: z
    .array(z.object({ start: z.number(), end: z.number(), title: z.string(), reason: z.string(), score: z.number() }))
    .max(20),
});

const SEGMENT = z.object({ s: z.number().finite().min(0), e: z.number().finite().min(0), t: z.string().max(2000) });
const BODY = z.object({
  workspace: z.string().regex(UUID),
  media: z.string().regex(UUID),
  target: z.number().refine((n) => (CLIP_TARGETS as readonly number[]).includes(n)),
  language: z.enum(TRANSCRIBE_LANGUAGES as unknown as [TranscribeLanguage, ...TranscribeLanguage[]]),
  segments: z.array(SEGMENT).min(1).max(MAX_SEGMENTS),
});

const fail = (code: AiErrorCode | "disabled", status: number, extra: Record<string, unknown> = {}) =>
  NextResponse.json(
    { ok: false, code, message: code === "disabled" ? "A análise por IA está desligada neste ambiente." : AI_ERROR_TEXT[code], ...extra },
    { status, headers: { "cache-control": "no-store" } },
  );

/** Primeiros trechos até o limite de caracteres (o restante do vídeo fica para a seleção heurística). */
function trimForPrompt(segs: TranscriptSegment[]): TranscriptSegment[] {
  const out: TranscriptSegment[] = [];
  let used = 0;
  for (const g of segs) {
    used += g.t.length + 16;
    if (used > CLIPS_INPUT_CHARS) break;
    out.push(g);
  }
  return out;
}

export async function POST(request: NextRequest) {
  if (process.env.CLIPS_AI_ENABLED !== "1") return fail("disabled", 503);
  if (!sameOrigin(request)) return fail("forbidden", 403);
  if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY) return fail("invalid_input", 400);
  const raw = await request.text();
  if (raw.length > MAX_BODY) return fail("invalid_input", 400);
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return fail("invalid_input", 400);
  }
  const parsed = BODY.safeParse(json);
  if (!parsed.success) return fail("invalid_input", 400);
  const { workspace, media: mediaId, language } = parsed.data;
  const target = parsed.data.target as ClipTarget;

  const cfg = aiConfig();
  if (!cfg.configured) return fail("not_configured", 503);
  const model = cfg.models.fast;
  if ((await modelAvailable(model)) === false) return fail("not_configured", 503);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return fail("forbidden", 403);

  // Duração REAL da mídia (RLS: só membros a enxergam). Os tempos da IA são limitados a ela.
  const { data: media } = await supabase
    .from("media_assets")
    .select("id, duration_ms")
    .eq("id", mediaId)
    .eq("workspace_id", workspace)
    .eq("kind", "video")
    .is("deleted_at", null)
    .maybeSingle();
  if (!media?.duration_ms) return fail("forbidden", 403);
  const mediaDurationS = media.duration_ms / 1000;

  const segments = parsed.data.segments
    .filter((g) => g.e > g.s && g.s < mediaDurationS + 1 && g.t.trim())
    .sort((a, b) => a.s - b.s);
  const promptSegs = trimForPrompt(segments);
  if (!promptSegs.length) return fail("invalid_input", 400);

  const { system, user: prompt } = buildClipsPrompt(promptSegs, { target, max: MAX_CLIPS, language });
  const estIn = estimateTokens(system.length + prompt.length) + 200;
  const estCost = costMicros(model, estIn, MAX_OUT);
  const { data: begun, error: beginErr } = await aiBegin(supabase, {
    p_workspace: workspace,
    p_feature: "analyze",
    p_tier: "fast",
    p_est_cost_micros: estCost,
    p_est_tokens: estIn + MAX_OUT,
    p_est_requests: 1,
  });
  if (beginErr) return fail("provider_error", 502);
  const b = begun as unknown as { ok: boolean; id?: string; token?: string; reason?: AiErrorCode; retry_after?: number; limit?: number };
  if (!b.ok) {
    const code = (b.reason && b.reason in AI_ERROR_TEXT ? b.reason : "forbidden") as AiErrorCode;
    return fail(code, code === "forbidden" ? 403 : 429, { retryAfter: b.retry_after });
  }

  const started = Date.now();
  const totalMs = 30_000;
  let limits: RateLimits | null = null;
  let requests = 0;
  const groq = createGroq({
    apiKey: cfg.apiKey,
    ...(cfg.baseURL ? { baseURL: cfg.baseURL } : {}),
    fetch: providerFetch({ deadline: started + totalMs, reserveMs: 4000, onLimits: (l) => (limits = l), onRequest: () => (requests += 1) }),
  });
  const finish = (status: "ok" | "error" | "timeout", inTok: number, outTok: number, cost: number, errorCode: string | null) =>
    supabase.rpc("ai_finish", {
      p_id: b.id!,
      p_token: b.token!,
      p_status: status,
      p_model: model,
      p_input_tokens: inTok,
      p_output_tokens: outTok,
      p_cost_micros: cost,
      p_latency_ms: Math.min(Date.now() - started, 600_000),
      p_error_code: errorCode,
      p_rl_limit_requests: limits?.limitRequests ?? null,
      p_rl_remaining_requests: limits?.remainingRequests ?? null,
      p_rl_limit_tokens: limits?.limitTokens ?? null,
      p_rl_remaining_tokens: limits?.remainingTokens ?? null,
      p_requests: Math.min(requests, 20),
      ...serverKeyArg(),
    });

  try {
    const result = await generateText({
      model: groq(model),
      system,
      prompt,
      output: Output.object({ schema: OUTPUT }),
      maxOutputTokens: MAX_OUT,
      temperature: 0.2,
      maxRetries: 0,
      timeout: totalMs,
      providerOptions: {
        groq: { reasoningEffort: "low", user: createHash("sha256").update(`zellon:${user.id}`).digest("hex").slice(0, 32) },
      },
    });
    const inTok = result.usage.inputTokens ?? 0;
    const outTok = result.usage.outputTokens ?? 0;
    const cost = costMicros(model, inTok, outTok);
    await finish("ok", inTok, outTok, cost, null);
    const checked = parseClipsResponse(result.output, segments, { mediaDurationS, target, max: MAX_CLIPS });
    if (!checked.ok || !checked.candidates.length) return fail("invalid_output", 502);
    return NextResponse.json(
      { ok: true, candidates: checked.candidates, dropped: checked.dropped, analyzedUntilS: promptSegs[promptSegs.length - 1]!.e, usage: { inputTokens: inTok, outputTokens: outTok, costMicros: cost } },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (err) {
    const { code, status } = classify(err);
    await finish(status, 0, 0, status === "timeout" ? estCost : 0, errorCodeWithStatus(code, err)).then(
      () => undefined,
      () => undefined,
    );
    console.error("[clips-ai] falha", { model, code, name: (err as Error)?.name }); // sem transcrição
    return fail(code, code === "timeout" ? 504 : 502);
  }
}
