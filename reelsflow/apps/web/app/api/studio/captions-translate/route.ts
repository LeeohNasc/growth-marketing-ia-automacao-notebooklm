import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createGroq } from "@ai-sdk/groq";
import { generateText, Output } from "ai";
import { z } from "zod";
import {
  TRANSCRIBE_LANGUAGES,
  TRANSLATE_BATCH_CHARS,
  TRANSLATE_BATCH_SEGMENTS,
  buildCaptionTranslatePrompt,
  costMicros,
  estimateTokens,
  parseCaptionTranslation,
  type TranscribeLanguage,
} from "@reelsflow/domain";
import { sameOrigin } from "@/lib/billing/server";
import { AI_ERROR_TEXT, aiBegin, aiConfig, classify, errorCodeWithStatus, isPlanLimitError, type AiErrorCode } from "@/lib/ai/server";
import { modelAvailable } from "@/lib/ai/models";
import { providerFetch, type RateLimits } from "@/lib/ai/provider";
import { serverKeyArg } from "@/lib/ai/server-key";
import { clipsCache } from "@/lib/ai/clips-cache";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST JSON {workspace, media, target, source, texts[]} → {ok, texts[]} | {ok:false, code, message}.
 *
 * Tradução de UM LOTE de legendas (o navegador divide com chunkForTranslation). Recebe só os TEXTOS numerados e devolve
 * a mesma quantidade, na mesma ordem: os tempos nunca passam pelo modelo, então a sincronização é a da transcrição.
 * Resposta incompleta ou com numeração diferente → invalid_output (nada aplicado).
 *
 * CUSTO: mesmo caminho e mesmas cotas da IA de texto (ai_begin/ai_finish com a chave do servidor, contabilizada como
 * "rewrite", que já existe no banco): ritmo por usuário, concorrência, cotas por plano, teto diário e TETO MENSAL
 * global (mig 59). Modelo rápido; entrada limitada a TRANSLATE_BATCH_CHARS; saída limitada. Mesmo lote em 10 min →
 * resultado já pago (sem nova cobrança). Texto não é gravado no servidor.
 */

const MAX_BODY = 64 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BODY = z.object({
  workspace: z.string().regex(UUID),
  media: z.string().regex(UUID),
  target: z.enum(TRANSCRIBE_LANGUAGES as unknown as [TranscribeLanguage, ...TranscribeLanguage[]]),
  source: z.string().regex(/^[a-z]{2,24}$/).nullable(),
  texts: z.array(z.string().trim().min(1).max(1000)).min(1).max(TRANSLATE_BATCH_SEGMENTS),
});
const OUTPUT = z.object({ lines: z.array(z.object({ i: z.number(), t: z.string() })).max(TRANSLATE_BATCH_SEGMENTS + 5) });

type Ok = { ok: true; texts: string[]; usage: { costMicros: number } };
type Fail = { ok: false; code: AiErrorCode; status: number; extra?: Record<string, unknown> };

const fail = (code: AiErrorCode, status: number, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ ok: false, code, message: AI_ERROR_TEXT[code], ...extra }, { status, headers: { "cache-control": "no-store" } });

export async function POST(request: NextRequest) {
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
  const { workspace, media: mediaId, target, source, texts } = parsed.data;
  if (texts.reduce((n, t) => n + t.length + 12, 0) > TRANSLATE_BATCH_CHARS + 1000) return fail("invalid_input", 400);
  if (source === target) return NextResponse.json({ ok: true, texts, cached: true }, { headers: { "cache-control": "no-store" } });

  const cfg = aiConfig();
  if (!cfg.configured) return fail("not_configured", 503);
  const model = cfg.models.fast;
  if ((await modelAvailable(model)) === false) return fail("not_configured", 503);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return fail("forbidden", 403);
  // a mídia precisa ser do workspace e visível ao usuário (RLS)
  const { data: media } = await supabase.from("media_assets").select("id").eq("id", mediaId).eq("workspace_id", workspace).is("deleted_at", null).maybeSingle();
  if (!media) return fail("forbidden", 403);

  const key = "translate:" + createHash("sha256").update(JSON.stringify([user.id, workspace, mediaId, target, source, texts])).digest("hex");
  const reply = (r: Ok | Fail, isCached: boolean) =>
    r.ok ? NextResponse.json({ ...r, cached: isCached }, { headers: { "cache-control": "no-store" } }) : fail(r.code, r.status, r.extra);
  const hit = clipsCache.get(key) as Ok | undefined;
  if (hit) return reply(hit, true);
  const running = clipsCache.inflight.get(key) as Promise<Ok | Fail> | undefined;
  if (running) return reply(await running, true);
  const job = translate({ supabase, userId: user.id, workspace, target, source, texts, model, cfg });
  clipsCache.inflight.set(key, job);
  try {
    const r = await job;
    if (r.ok) clipsCache.set(key, r);
    return reply(r, false);
  } finally {
    clipsCache.inflight.delete(key);
  }
}

async function translate(a: {
  supabase: Awaited<ReturnType<typeof createClient>>;
  userId: string;
  workspace: string;
  target: TranscribeLanguage;
  source: string | null;
  texts: string[];
  model: string;
  cfg: ReturnType<typeof aiConfig>;
}): Promise<Ok | Fail> {
  const { supabase, userId, workspace, target, source, texts, model, cfg } = a;
  const { system, user: prompt } = buildCaptionTranslatePrompt(texts, target, source);
  const estIn = estimateTokens(system.length + prompt.length) + 200;
  // tradução cresce até ~2x em tokens (ex.: coreano → português) + estrutura JSON
  const maxOut = Math.min(6000, estIn * 2 + 300);
  const estCost = costMicros(model, estIn, maxOut);
  const { data: begun, error: beginErr } = await aiBegin(supabase, {
    p_workspace: workspace,
    p_feature: "rewrite",
    p_tier: "fast",
    p_est_cost_micros: estCost,
    p_est_tokens: estIn + maxOut,
    p_est_requests: 1,
  });
  if (isPlanLimitError(beginErr)) return { ok: false, code: "plan_limit", status: 402 };
  if (beginErr) return { ok: false, code: "provider_error", status: 502 };
  const b = begun as unknown as { ok: boolean; id?: string; token?: string; reason?: AiErrorCode; retry_after?: number };
  if (!b.ok) {
    const code = (b.reason && b.reason in AI_ERROR_TEXT ? b.reason : "forbidden") as AiErrorCode;
    return { ok: false, code, status: code === "forbidden" ? 403 : 429, extra: { retryAfter: b.retry_after } };
  }

  const started = Date.now();
  const totalMs = Math.min(40_000, Math.max(200, Number(process.env.CLIPS_PROVIDER_TIMEOUT_MS) || 40_000));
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
      maxOutputTokens: maxOut,
      temperature: 0.2,
      maxRetries: 0,
      timeout: totalMs,
      providerOptions: {
        groq: { reasoningEffort: "low", user: createHash("sha256").update(`zellon:${userId}`).digest("hex").slice(0, 32) },
      },
    });
    const inTok = result.usage.inputTokens ?? 0;
    const outTok = result.usage.outputTokens ?? 0;
    const cost = costMicros(model, inTok, outTok);
    await finish("ok", inTok, outTok, cost, null);
    const checked = parseCaptionTranslation(result.output, texts.length);
    if (!checked.ok) return { ok: false, code: "invalid_output", status: 502 };
    return { ok: true, texts: checked.texts, usage: { costMicros: cost } };
  } catch (err) {
    const { code, status } = classify(err);
    await finish(status, 0, 0, status === "timeout" ? estCost : 0, errorCodeWithStatus(code, err)).then(
      () => undefined,
      () => undefined,
    );
    console.error("[captions-translate] falha", { model, code, name: (err as Error)?.name }); // sem texto
    return { ok: false, code, status: code === "timeout" ? 504 : 502 };
  }
}
