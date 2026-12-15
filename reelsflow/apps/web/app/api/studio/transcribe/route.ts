import { NextResponse, type NextRequest } from "next/server";
import { TRANSCRIBE_LANGUAGES, parseWhisperVerbose, type TranscribeLanguage } from "@reelsflow/domain";
import { sameOrigin } from "@/lib/billing/server";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST multipart {workspace, media, language, audio} → {ok, transcript_id, segments, cached} | {ok:false, code}.
 *
 * DESLIGADA por duas chaves independentes, as duas precisam estar ligadas:
 *   1. ambiente: TRANSCRIBE_ENABLED=1 (sem ela a rota responde 503 antes de ler o corpo);
 *   2. banco: transcribe_settings.enabled = true (migration 43; padrão false).
 * Fluxo: sessão + mesma origem → duração da mídia lida do banco (RLS; o valor do navegador não é usado) →
 * transcribe_begin (permissão de editor, cache, teto acumulado, cotas, orçamento, com trava) → Groq com a chave do
 * servidor, sem nova tentativa (o provedor pode já ter cobrado) → transcribe_finish. O áudio só existe na memória
 * deste pedido: não é gravado, nem registrado em log. Só roda por clique do usuário (não há chamada automática).
 */

const MAX_AUDIO = 24 * 1024 * 1024; // abaixo dos 25 MB do plano gratuito do provedor
const MAX_BODY = MAX_AUDIO + 64 * 1024;
const PROVIDER_TIMEOUT_MS = 50_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AUDIO_TYPES = new Set(["audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav", "audio/x-wav", "audio/flac", "audio/m4a", "audio/x-m4a"]);

const MESSAGES: Record<string, string> = {
  disabled: "A transcrição ainda não está disponível neste ambiente.",
  not_configured: "A transcrição ainda não está configurada neste ambiente.",
  invalid_input: "Pedido inválido.",
  forbidden: "Seu papel neste workspace não permite transcrever (é preciso ser editor ou administrador).",
  media_unavailable: "O vídeo não está disponível (na lixeira, sem áudio ou ainda processando).",
  too_long: "O áudio passa do limite por pedido.",
  rate_limited: "Muitos pedidos em pouco tempo. Aguarde um minuto.",
  busy: "Já há uma transcrição sua em andamento.",
  user_daily_limit: "Você atingiu o limite diário de transcrição.",
  workspace_daily_limit: "Este workspace atingiu o limite diário de transcrição.",
  workspace_monthly_limit: "Este workspace atingiu o limite mensal de transcrição.",
  global_limit: "A transcrição atingiu o limite de uso de hoje.",
  total_limit: "O limite total de transcrição deste ambiente de teste foi atingido.",
  budget_exhausted: "O orçamento de IA de hoje acabou.",
  timeout: "O serviço de transcrição demorou demais.",
  provider_busy: "O serviço de transcrição está ocupado agora.",
  provider_error: "O serviço de transcrição não respondeu como esperado.",
  duration_mismatch: "O áudio enviado não corresponde ao vídeo.",
  invalid_output: "A transcrição voltou incompleta.",
};
const STATUS: Record<string, number> = {
  disabled: 503, not_configured: 503, invalid_input: 400, forbidden: 403, media_unavailable: 409, too_long: 413,
  rate_limited: 429, busy: 429, user_daily_limit: 429, workspace_daily_limit: 429, workspace_monthly_limit: 429,
  global_limit: 429, total_limit: 429, budget_exhausted: 429, timeout: 504, provider_busy: 503, provider_error: 502,
  duration_mismatch: 422, invalid_output: 502,
};
const fail = (code: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ ok: false, code, message: MESSAGES[code] ?? MESSAGES.invalid_input, ...extra }, {
    status: STATUS[code] ?? 400,
    headers: { "cache-control": "no-store" },
  });

function providerConfig() {
  const apiKey = process.env.GROQ_API_KEY ?? "";
  let base = "https://api.groq.com/openai/v1";
  // Provedor simulado só para testes locais (nunca em produção, nunca fora do host local).
  const raw = process.env.TRANSCRIBE_PROVIDER_BASE_URL;
  if (raw && process.env.VERCEL_ENV !== "production") {
    try {
      const u = new URL(raw);
      if (["127.0.0.1", "localhost"].includes(u.hostname)) base = raw.replace(/\/$/, "");
    } catch {
      /* ignora */
    }
  }
  return { apiKey, url: `${base}/audio/transcriptions` };
}

export async function POST(request: NextRequest) {
  if (process.env.TRANSCRIBE_ENABLED !== "1") return fail("disabled");
  if (!sameOrigin(request)) return fail("forbidden");
  const len = Number(request.headers.get("content-length") ?? "NaN");
  if (!Number.isFinite(len) || len > MAX_BODY) return fail("invalid_input");
  const { apiKey, url } = providerConfig();
  if (!apiKey) return fail("not_configured");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return fail("forbidden");

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail("invalid_input");
  }
  const workspace = String(form.get("workspace") ?? "");
  const mediaId = String(form.get("media") ?? "");
  const language = String(form.get("language") ?? "") as TranscribeLanguage;
  const audio = form.get("audio");
  if (!UUID.test(workspace) || !UUID.test(mediaId) || !TRANSCRIBE_LANGUAGES.includes(language)) return fail("invalid_input");
  if (!(audio instanceof Blob) || audio.size === 0 || audio.size > MAX_AUDIO) return fail("invalid_input");
  const type = (audio.type.split(";")[0] ?? "").trim().toLowerCase();
  if (!AUDIO_TYPES.has(type)) return fail("invalid_input");

  // A duração vem do banco (RLS: só membros leem); o banco confere de novo dentro de transcribe_begin.
  const { data: media } = await supabase
    .from("media_assets")
    .select("id, duration_ms")
    .eq("id", mediaId)
    .eq("workspace_id", workspace)
    .is("deleted_at", null)
    .maybeSingle();
  if (!media?.duration_ms) return fail("media_unavailable");
  const mediaSeconds = media.duration_ms / 1000;

  const { data: begin, error: beginErr } = await supabase.rpc("transcribe_begin", {
    p_workspace: workspace,
    p_media: mediaId,
    p_language: language,
    p_audio_seconds: mediaSeconds,
  });
  if (beginErr || !begin) return fail("provider_error");
  const b = begin as unknown as { ok: boolean; reason?: string; cached?: boolean; transcript_id?: string; job_id?: string; token?: string; model?: string; limit?: number; used?: number; retry_after?: number };
  if (!b.ok) return fail(b.reason ?? "invalid_input", { limit: b.limit, used: b.used, retryAfter: b.retry_after });

  if (b.cached) {
    const { data: t } = await supabase.from("studio_transcripts").select("id, segments, duration_ms").eq("id", b.transcript_id!).maybeSingle();
    if (!t) return fail("media_unavailable");
    return NextResponse.json({ ok: true, cached: true, transcript_id: t.id, segments: t.segments, duration_ms: t.duration_ms }, { headers: { "cache-control": "no-store" } });
  }

  const finish = (status: "ok" | "error", extra: { segments?: unknown; durationMs?: number; latencyMs: number; code?: string }) =>
    supabase.rpc("transcribe_finish", {
      p_job: b.job_id!,
      p_token: b.token!,
      p_status: status,
      p_segments: (extra.segments ?? null) as never,
      p_duration_ms: extra.durationMs ?? null,
      p_latency_ms: extra.latencyMs,
      p_error_code: extra.code ?? null,
    });

  const started = Date.now();
  let body: unknown;
  try {
    const fd = new FormData();
    fd.append("file", audio, `audio.${type.split("/")[1]}`);
    fd.append("model", b.model ?? "whisper-large-v3-turbo");
    fd.append("language", language);
    fd.append("response_format", "verbose_json");
    fd.append("temperature", "0");
    const res = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${apiKey}` }, body: fd, signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS) });
    if (!res.ok) {
      const code = res.status === 429 ? "provider_busy" : "provider_error";
      await finish("error", { latencyMs: Date.now() - started, code: `http_${res.status}` });
      return fail(code);
    }
    body = await res.json();
  } catch (err) {
    const code = (err as Error)?.name === "TimeoutError" ? "timeout" : "provider_error";
    await finish("error", { latencyMs: Date.now() - started, code });
    console.error("[transcribe] provedor", { name: (err as Error)?.name }); // sem áudio, sem texto
    return fail(code);
  }

  const parsed = parseWhisperVerbose(body, mediaSeconds);
  const latencyMs = Date.now() - started;
  if (!parsed.ok) {
    await finish("error", { latencyMs, code: parsed.code });
    return fail(parsed.code);
  }
  const { data: done, error: finErr } = await finish("ok", { segments: parsed.segments, durationMs: parsed.durationMs, latencyMs });
  const d = done as unknown as { ok: boolean; reason?: string; transcript_id?: string } | null;
  if (finErr || !d?.ok) return fail(d?.reason ?? "provider_error");
  return NextResponse.json(
    { ok: true, cached: false, transcript_id: d.transcript_id, segments: parsed.segments, duration_ms: parsed.durationMs },
    { headers: { "cache-control": "no-store" } },
  );
}
