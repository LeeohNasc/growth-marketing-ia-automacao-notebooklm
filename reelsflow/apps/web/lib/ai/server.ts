import "server-only";
import { serverKeyArg } from "@/lib/ai/server-key";
import { createHash } from "node:crypto";
import { createGroq } from "@ai-sdk/groq";
import { APICallError, generateText, Output, RetryError } from "ai";
import type { z } from "zod";
import {
  AI_FEATURE_SPEC,
  AI_INPUT,
  AI_MODEL_PRICES,
  AI_NETWORKS,
  AI_OUTPUT,
  buildPrompt,
  costMicros,
  estimateTokens,
  maxOutputTokensFor,
  postprocess,
  type AiFeature,
  type AiInput,
  type AiNetwork,
  type AiOutput,
} from "@reelsflow/domain";
import type { createClient } from "@/lib/supabase/server";
import { modelAvailable } from "./models";
import { providerFetch, type RateLimits } from "./provider";

/**
 * Execução das funções de IA no SERVIDOR. Fluxo de cada chamada:
 * validação da entrada → contexto mínimo do workspace (via RLS) → cache → reserva no banco (ai_begin: permissão,
 * ritmo, concorrência, cotas e orçamento, com trava) → modelo (Groq, com tempo limite) → fechamento (ai_finish: tokens
 * e custo reais) → pós-processamento determinístico. Prompt e resposta NÃO são gravados.
 */

type Supa = Awaited<ReturnType<typeof createClient>>;

export type AiErrorCode =
  | "not_configured"
  | "invalid_input"
  | "forbidden"
  | "disabled"
  | "rate_limited"
  | "busy"
  | "user_daily_limit"
  | "workspace_daily_limit"
  | "workspace_monthly_limit"
  | "global_limit"
  | "global_monthly_limit"
  | "budget_exhausted"
  | "timeout"
  | "provider_busy"
  | "provider_error"
  | "invalid_output"
  | "plan_limit";

export type AiResult<F extends AiFeature> =
  | { ok: true; output: AiOutput<F>; cached: boolean; usage: { model: string; inputTokens: number; outputTokens: number; costMicros: number; latencyMs: number } }
  | { ok: false; code: AiErrorCode; message: string; retryAfter?: number; limit?: number };

export const AI_ERROR_TEXT: Record<AiErrorCode, string> = {
  not_configured: "A IA ainda não está configurada neste ambiente.",
  invalid_input: "Confira os campos: algum está vazio ou longo demais.",
  forbidden: "Seu papel neste workspace não permite usar a IA (é preciso ser editor ou administrador).",
  disabled: "A IA está desligada neste workspace.",
  rate_limited: "Muitos pedidos em pouco tempo. Aguarde um minuto e tente de novo.",
  busy: "Você já tem pedidos em andamento. Aguarde terminarem.",
  user_daily_limit: "Você atingiu o limite diário de uso da IA no Beta. Ele renova amanhã.",
  workspace_daily_limit: "Este workspace atingiu o limite diário de IA no Beta. Ele renova amanhã.",
  workspace_monthly_limit: "Este workspace atingiu o limite mensal de IA no Beta.",
  global_limit: "A IA atingiu o limite de uso do Beta por hoje. Tente amanhã.",
  global_monthly_limit: "A IA atingiu o limite de uso deste mês. Ela volta no início do próximo mês.",
  budget_exhausted: "A IA atingiu o orçamento do Beta por hoje. Tente amanhã.",
  timeout: "A IA demorou demais para responder. Tente de novo (sem custo na sua cota).",
  provider_busy: "O serviço de IA está ocupado agora. Tente de novo em alguns segundos.",
  provider_error: "O serviço de IA não respondeu como esperado. Tente de novo.",
  invalid_output: "A IA devolveu uma resposta incompleta. Tente de novo.",
  plan_limit: "Seu plano atingiu o limite mensal de IA. Ele renova no próximo ciclo ou com um plano maior.",
};

/** Erro do banco quando a cota comercial do plano acabou (migration 46: 'plan limit: <métrica>'). */
export function isPlanLimitError(err: { code?: string; message?: string } | null | undefined): boolean {
  return !!err && err.code === "P0001" && /^plan limit: /.test(err.message ?? "");
}

export function aiConfig() {
  const apiKey = process.env.GROQ_API_KEY ?? "";
  const fast = process.env.AI_MODEL_FAST || "openai/gpt-oss-20b";
  const smart = process.env.AI_MODEL_SMART || "openai/gpt-oss-120b";
  // Endereço alternativo só para testes simulados locais (nunca em produção, nunca fora do host local).
  let baseURL: string | undefined;
  const raw = process.env.AI_PROVIDER_BASE_URL;
  if (raw && process.env.VERCEL_ENV !== "production") {
    try {
      const u = new URL(raw);
      if (["127.0.0.1", "localhost"].includes(u.hostname)) baseURL = raw;
    } catch {
      /* ignora */
    }
  }
  const priced = Boolean(AI_MODEL_PRICES[fast] && AI_MODEL_PRICES[smart]);
  return { configured: apiKey.length > 0 && priced, apiKey, models: { fast, smart }, baseURL, simulated: Boolean(baseURL) };
}

// Cache curto em memória (por instância), só para o MESMO pedido do MESMO usuário no MESMO workspace: evita cobrar
// duas vezes um clique duplo ou uma volta de tela. "Gerar de novo" ignora o cache. Nunca é compartilhado entre pessoas.
const CACHE_TTL_MS = 10 * 60_000;
const cache = new Map<string, { at: number; value: unknown }>();
function cacheKey(userId: string, workspaceId: string, feature: AiFeature, input: unknown) {
  return createHash("sha256").update(JSON.stringify([userId, workspaceId, feature, input])).digest("hex");
}
function cacheGet(key: string): unknown | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return undefined;
  }
  return hit.value;
}
function cacheSet(key: string, value: unknown) {
  if (cache.size > 500) cache.delete(cache.keys().next().value as string);
  cache.set(key, { at: Date.now(), value });
}

type Ctx = { workspaceName: string | null; brandVoice: string | null; connectedNetworks: AiNetwork[] };

async function loadContext(supabase: Supa, workspaceId: string, feature: AiFeature): Promise<Ctx | null> {
  const { data: ws } = await supabase.from("workspaces").select("id, name").eq("id", workspaceId).maybeSingle();
  if (!ws) return null; // RLS: não é membro
  const { data: prefs } = await supabase.from("ai_workspace_settings").select("brand_voice").eq("workspace_id", workspaceId).maybeSingle();
  let connectedNetworks: AiNetwork[] = [];
  if (feature === "assistant") {
    const { data: accounts } = await supabase.from("social_accounts").select("platform").eq("workspace_id", workspaceId).limit(50);
    connectedNetworks = [...new Set((accounts ?? []).map((a) => a.platform as string))].filter((p): p is AiNetwork =>
      (AI_NETWORKS as readonly string[]).includes(p),
    );
  }
  return { workspaceName: ws.name ?? null, brandVoice: prefs?.brand_voice ?? null, connectedNetworks };
}

export function classify(error: unknown): { code: AiErrorCode; status: "error" | "timeout" } {
  // Depois da nova tentativa o SDK embrulha o último erro em RetryError.
  const err = RetryError.isInstance(error) ? error.lastError : error;
  const e = err as { name?: string; cause?: unknown };
  if (e?.name === "AbortError" || e?.name === "TimeoutError" || /timeout|aborted/i.test(String((err as Error)?.message))) return { code: "timeout", status: "timeout" };
  if (APICallError.isInstance(err)) {
    if (err.statusCode === 429 || (err.statusCode ?? 0) >= 500) return { code: "provider_busy", status: "error" };
    return { code: "provider_error", status: "error" };
  }
  if (e?.name === "AI_NoObjectGeneratedError" || e?.name === "AI_NoOutputGeneratedError") return { code: "invalid_output", status: "error" };
  return { code: "provider_error", status: "error" };
}

/**
 * ai_begin com UMA espera curta quando a recusa é só de capacidade global (tokens/min ou pedidos/min por modelo) (o banco devolve em quantos
 * segundos a janela libera). Nada é enviado ao provedor enquanto espera; acima de `maxWaitSec`, recusa na hora.
 */
export async function aiBegin(
  supabase: Supa,
  args: { p_workspace: string; p_feature: string; p_tier: "fast" | "smart"; p_est_cost_micros: number; p_est_tokens: number; p_est_requests?: number },
  maxWaitSec = 10,
) {
  const full = { ...args, ...serverKeyArg() };
  let res = await supabase.rpc("ai_begin", full);
  const b = res.data as { ok?: boolean; reason?: string; retry_after?: number } | null;
  if (!res.error && b && b.ok === false && b.reason === "provider_busy" && (b.retry_after ?? Infinity) <= maxWaitSec) {
    await new Promise((r) => setTimeout(r, b.retry_after! * 1000 + 200 + Math.floor(Math.random() * 400)));
    res = await supabase.rpc("ai_begin", full);
  }
  return res;
}

/** Código de erro gravado no uso: categoria + status HTTP do provedor, quando houver (diagnóstico sem conteúdo). */
export function errorCodeWithStatus(code: string, error: unknown): string {
  const err = RetryError.isInstance(error) ? error.lastError : error;
  return APICallError.isInstance(err) && err.statusCode ? `${code}:${err.statusCode}` : code;
}

export async function runAi<F extends AiFeature>(
  supabase: Supa,
  args: { userId: string; workspaceId: string; feature: F; input: unknown; regenerate?: boolean },
): Promise<AiResult<F>> {
  const cfg = aiConfig();
  if (!cfg.configured) return { ok: false, code: "not_configured", message: AI_ERROR_TEXT.not_configured };
  const parsed = AI_INPUT[args.feature].safeParse(args.input);
  if (!parsed.success) return { ok: false, code: "invalid_input", message: AI_ERROR_TEXT.invalid_input };
  const input = parsed.data as AiInput<F>;

  const ctx = await loadContext(supabase, args.workspaceId, args.feature);
  if (!ctx) return { ok: false, code: "forbidden", message: AI_ERROR_TEXT.forbidden };

  const key = cacheKey(args.userId, args.workspaceId, args.feature, input);
  if (!args.regenerate) {
    const hit = cacheGet(key) as AiResult<F> | undefined;
    if (hit && hit.ok) return { ...hit, cached: true };
  }

  const spec = AI_FEATURE_SPEC[args.feature];
  const model = cfg.models[spec.tier];
  // Nunca chama um modelo que a conta não oferece (lista verificada no provedor, sem custo; cache de 1 h).
  if ((await modelAvailable(model)) === false) return { ok: false, code: "not_configured", message: AI_ERROR_TEXT.not_configured };
  const maxOutputTokens = maxOutputTokensFor(args.feature, input as { days?: number });
  const { system, prompt } = buildPrompt(args.feature, input, ctx);
  const estIn = estimateTokens(system.length + prompt.length) + 200;
  const estCost = costMicros(model, estIn, maxOutputTokens);

  const { data: begun, error: beginErr } = await aiBegin(supabase, {
    p_workspace: args.workspaceId,
    p_feature: args.feature,
    p_tier: spec.tier,
    p_est_cost_micros: estCost,
    p_est_tokens: Math.min(60_000, estIn + maxOutputTokens),
    p_est_requests: 1,
  });
  if (isPlanLimitError(beginErr)) return { ok: false, code: "plan_limit", message: AI_ERROR_TEXT.plan_limit };
  if (beginErr) throw new Error(`ai_begin: ${beginErr.code ?? "erro"}`);
  const b = begun as unknown as { ok: boolean; id?: string; token?: string; reason?: AiErrorCode; retry_after?: number; limit?: number };
  if (!b.ok) {
    const code = (b.reason && b.reason in AI_ERROR_TEXT ? b.reason : "forbidden") as AiErrorCode;
    return { ok: false, code, message: AI_ERROR_TEXT[code], retryAfter: b.retry_after, limit: b.limit };
  }

  const started = Date.now();
  const totalMs = args.feature === "plan" ? 55_000 : 25_000;
  let limits: RateLimits | null = null;
  let requests = 0;
  // 429: uma nova tentativa controlada respeitando Retry-After (ver lib/ai/provider.ts); sem repetição no SDK.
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
      output: Output.object({ schema: AI_OUTPUT[args.feature] as unknown as z.ZodType<AiOutput<F>> }),
      maxOutputTokens,
      temperature: spec.temperature,
      maxRetries: 0,
      timeout: totalMs,
      providerOptions: {
        groq: {
          reasoningEffort: "low",
          // Identificador opaco do usuário (abuso/monitoramento no provedor), nunca o e-mail.
          user: createHash("sha256").update(`zellon:${args.userId}`).digest("hex").slice(0, 32),
        },
      },
    });
    const inputTokens = result.usage.inputTokens ?? 0;
    const outputTokens = result.usage.outputTokens ?? 0;
    const cost = costMicros(model, inputTokens, outputTokens);
    await finish("ok", inputTokens, outputTokens, cost, null);
    const output = postprocess(args.feature, result.output as AiOutput<F>, input);
    const out: AiResult<F> = { ok: true, output, cached: false, usage: { model, inputTokens, outputTokens, costMicros: cost, latencyMs: Date.now() - started } };
    cacheSet(key, out);
    return out;
  } catch (err) {
    const { code, status } = classify(err);
    // Sem uso conhecido: tempo esgotado conta pela estimativa (o provedor pode ter gerado); recusas, por zero.
    await finish(status, 0, 0, status === "timeout" ? estCost : 0, errorCodeWithStatus(code, err)).then(
      () => undefined,
      () => undefined,
    );
    console.error("[ai] falha", { feature: args.feature, model, code, name: (err as Error)?.name, status: APICallError.isInstance(err) ? err.statusCode : undefined });
    return { ok: false, code, message: AI_ERROR_TEXT[code] };
  }
}
