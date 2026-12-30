import { createHash } from "node:crypto";
import { readObjectBytes } from "@/lib/storage/object-store";
import { reserveEgress } from "@/lib/storage/egress";
import { playbackErrorMessage } from "@/lib/media/playback-errors";
import { NextResponse, type NextRequest } from "next/server";
import { TRANSCRIBE_SPOKEN, hasWordTimes, parseWhisperVerbose, transcriptLanguageMismatch, whisperLanguageCode, type TranscribeLanguage, type TranscribeSpoken, type TranscriptSegment } from "@reelsflow/domain";
import { sameOrigin } from "@/lib/billing/server";
import { aiServerKey } from "@/lib/ai/server-key";
import { createClient } from "@/lib/supabase/server";
import { isPlanLimitError } from "@/lib/ai/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST JSON {workspace, media, language} → {ok, transcript_id, segments, cached} | {ok:false, code}.
 *
 * DESLIGADA por duas chaves independentes, as duas precisam estar ligadas:
 *   1. ambiente: TRANSCRIBE_ENABLED=1 (sem ela a rota responde 503 antes de ler o corpo);
 *   2. banco: transcribe_settings.enabled = true (migration 43; padrão false).
 *
 * IDENTIDADE DO CONTEÚDO: o navegador NÃO envia áudio. A rota lê o arquivo da mídia direto do Storage, pelo
 * storage_path registrado no banco e com a sessão do usuário (RLS do Storage), e confere o sha256 dos bytes com
 * media_assets.sha256 — a mesma versão que entra na chave do cache. Divergência → recusa, nada é enviado nem gravado.
 * PRIVILÉGIO MÍNIMO (migration 44): begin e finish rodam com a sessão do usuário + AI_SERVER_KEY (prova de que o pedido
 * veio deste servidor). Sem service_role. Um usuário chamando as RPCs direto pela API não tem a chave: não gasta o teto
 * acumulado nem grava texto no cache. O dono do job no fechamento é auth.uid(), não um parâmetro.
 *
 * Fluxo: sessão + mesma origem → mídia (RLS) → transcribe_begin com a sessão do usuário (papel de editor, cache, teto
 * acumulado, cotas, orçamento, com trava) → download + sha256 → Groq com a chave do servidor, sem nova tentativa (o
 * provedor pode já ter cobrado) → transcribe_finish (sessão + chave). Os bytes só existem na memória deste pedido.
 * Só roda por clique do usuário.
 */

const MAX_FILE = 24 * 1024 * 1024; // abaixo dos 25 MB do plano gratuito do provedor
const MAX_BODY = 4 * 1024;
// Tempo limite do provedor: 45 s; pode ser REDUZIDO por ambiente (testes), nunca aumentado.
const providerTimeoutMs = () => Math.min(45_000, Math.max(100, Number(process.env.TRANSCRIBE_PROVIDER_TIMEOUT_MS) || 45_000));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// formatos aceitos pelo provedor (docs Groq Speech to Text): flac, mp3, mp4, mpeg, mpga, m4a, ogg, wav, webm
const EXT: Record<string, string> = {
  "video/mp4": "mp4", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/m4a": "m4a", "video/webm": "webm", "audio/webm": "webm",
  "audio/mpeg": "mp3", "audio/ogg": "ogg", "audio/wav": "wav", "audio/x-wav": "wav", "audio/flac": "flac",
};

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
  global_monthly_limit: "A transcrição atingiu o limite de uso deste mês. Ela volta no início do próximo mês.",
  total_limit: "O limite total de transcrição deste ambiente de teste foi atingido.",
  budget_exhausted: "O orçamento de IA de hoje acabou.",
  timeout: "O serviço de transcrição demorou demais.",
  provider_busy: "O serviço de transcrição está ocupado agora.",
  provider_error: "O serviço de transcrição não respondeu como esperado.",
  duration_mismatch: "A transcrição não corresponde à duração do vídeo.",
  content_mismatch: "O arquivo armazenado não corresponde à versão registrada do vídeo.",
  file_too_large: "Este vídeo passa de 24 MB; a transcrição de arquivos maiores ainda não está disponível.",
  unsupported_format: "Formato de vídeo ainda não suportado para transcrição.",
  no_audio: "Este vídeo não tem áudio.",
  invalid_output: "A transcrição voltou incompleta.",
  plan_limit: "Seu plano atingiu o limite mensal de minutos de transcrição.",
  language_mismatch: "A fala deste vídeo não está no idioma escolhido.",
  egress_limit: playbackErrorMessage("limit"),
  egress_capacity: playbackErrorMessage("capacity"),
  egress_rate: playbackErrorMessage("rate"),
};
const STATUS: Record<string, number> = {
  disabled: 503, not_configured: 503, invalid_input: 400, forbidden: 403, media_unavailable: 409, too_long: 413,
  rate_limited: 429, busy: 429, user_daily_limit: 429, workspace_daily_limit: 429, workspace_monthly_limit: 429,
  global_limit: 429, global_monthly_limit: 429, total_limit: 429, budget_exhausted: 429, timeout: 504, provider_busy: 503, provider_error: 502,
  duration_mismatch: 422, invalid_output: 502, content_mismatch: 409, file_too_large: 413, unsupported_format: 415, no_audio: 409, plan_limit: 402, language_mismatch: 422,
  egress_limit: 402, egress_capacity: 503, egress_rate: 429,
};
const LANG_NAME: Record<TranscribeLanguage, string> = { pt: "português", en: "inglês", es: "espanhol" };
/** Explica que a transcrição é da fala original (não traduz) e o que fazer. */
const languageMismatchMessage = (detected: string, asked: TranscribeLanguage) =>
  `A fala deste vídeo parece estar em ${detected}, não em ${LANG_NAME[asked]}. A transcrição usa o idioma da fala ` +
  `original. Escolha "Detectar automaticamente" em Idioma falado e o idioma desejado em Idioma das legendas para traduzir.`;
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
  if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY) return fail("invalid_input");
  const raw = await request.text();
  if (raw.length > MAX_BODY) return fail("invalid_input");
  let body: { workspace?: unknown; media?: unknown; language?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return fail("invalid_input");
  }
  const workspace = String(body.workspace ?? "");
  const mediaId = String(body.media ?? "");
  // "auto": o provedor detecta o idioma falado (sem checagem de idioma errado); o idioma detectado volta em `detected`
  const language = String(body.language ?? "") as TranscribeSpoken;
  if (!UUID.test(workspace) || !UUID.test(mediaId) || !TRANSCRIBE_SPOKEN.includes(language)) return fail("invalid_input");

  const { apiKey, url } = providerConfig();
  const serverKey = aiServerKey();
  if (!apiKey || !serverKey) return fail("not_configured");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return fail("forbidden");

  // Mídia lida com a sessão do usuário (RLS): só membros a enxergam. Duração, caminho e versão vêm do banco.
  const { data: media } = await supabase
    .from("media_assets")
    .select("id, duration_ms, storage_path, sha256, size_bytes, mime_type")
    .eq("id", mediaId)
    .eq("workspace_id", workspace)
    .is("deleted_at", null)
    .maybeSingle();
  if (!media?.duration_ms) return fail("media_unavailable");
  const ext = EXT[(media.mime_type ?? "").toLowerCase()];
  if (!ext) return fail("unsupported_format");
  if (media.size_bytes > MAX_FILE) return fail("file_too_large");
  const mediaSeconds = media.duration_ms / 1000;

  const { data: begin, error: beginErr } = await supabase.rpc("transcribe_begin", {
    p_workspace: workspace,
    p_media: mediaId,
    p_language: language,
    p_audio_seconds: mediaSeconds,
    p_server_key: serverKey,
  });
  if (isPlanLimitError(beginErr)) return fail("plan_limit");
  if (beginErr || !begin) return fail("provider_error");
  const b = begin as unknown as { ok: boolean; reason?: string; cached?: boolean; transcript_id?: string; job_id?: string; token?: string; model?: string; limit?: number; used?: number; retry_after?: number };
  if (!b.ok) return fail(b.reason ?? "invalid_input", { limit: b.limit, used: b.used, retryAfter: b.retry_after });

  if (b.cached) {
    const { data: t } = await supabase.from("studio_transcripts").select("id, segments, duration_ms, detected_language").eq("id", b.transcript_id!).maybeSingle();
    if (!t) return fail("media_unavailable");
    // cache gravado antes desta verificação pode estar no idioma errado: não vira legenda
    if (language !== "auto") {
      const wrong = transcriptLanguageMismatch((t.segments ?? []) as TranscriptSegment[]);
      if (wrong.mismatch) return fail("language_mismatch", { detected: wrong.detected, message: languageMismatchMessage(wrong.detected, language) });
    }
    const detected = language === "auto" ? ((t as { detected_language?: string | null }).detected_language ?? null) : language;
    const wordTimes = hasWordTimes((t.segments ?? []) as TranscriptSegment[]) ? "real" : "none";
    return NextResponse.json({ ok: true, cached: true, transcript_id: t.id, segments: t.segments, duration_ms: t.duration_ms, detected, wordTimes }, { headers: { "cache-control": "no-store" } });
  }

  const started = Date.now();
  const finish = (status: "ok" | "error", extra: { segments?: unknown; durationMs?: number; code?: string }) =>
    supabase.rpc("transcribe_finish", {
      p_job: b.job_id!,
      p_token: b.token!,
      p_status: status,
      p_segments: (extra.segments ?? null) as never,
      p_duration_ms: extra.durationMs ?? null,
      p_latency_ms: Math.min(600_000, Date.now() - started),
      p_error_code: extra.code ?? null,
      p_server_key: serverKey,
    });

  // Bytes do Storage com a sessão do usuário (RLS do bucket) + conferência da versão. Nada chegou ao provedor ainda.
  // Leitura do vídeo pelo servidor também passa pelo controle de tráfego (concessão, migration 54).
  const egress = await reserveEgress(supabase, workspace, [media.id], "process");
  if (egress === "limit" || egress === "capacity" || egress === "rate") {
    await finish("error", { code: "egress_" + egress });
    return fail("egress_" + egress);
  }
  // Supabase (padrão) ou S3/R2 conforme o workspace (mig 56); sempre com a autorização do usuário.
  const stored = await readObjectBytes(supabase, media.storage_path);
  if (!stored || stored.byteLength > MAX_FILE) {
    await finish("error", { code: !stored ? "storage_read" : "file_too_large" });
    return fail(!stored ? "media_unavailable" : "file_too_large");
  }
  const bytes = new Uint8Array(stored);
  if (createHash("sha256").update(bytes).digest("hex") !== media.sha256) {
    await finish("error", { code: "content_mismatch" });
    return fail("content_mismatch");
  }

  let out: unknown;
  try {
    const send = (withWords: boolean) => {
      const fd = new FormData();
      fd.append("file", new Blob([bytes], { type: media.mime_type ?? "application/octet-stream" }), `media.${ext}`);
      fd.append("model", b.model ?? "whisper-large-v3-turbo");
      if (language !== "auto") fd.append("language", language);
      fd.append("response_format", "verbose_json");
      fd.append("temperature", "0");
      if (withWords) {
        // V4: tempos reais por palavra (o provedor devolve `words` além de `segments`; cobrança por duração do áudio)
        fd.append("timestamp_granularities[]", "word");
        fd.append("timestamp_granularities[]", "segment");
      }
      return fetch(url, { method: "POST", headers: { authorization: `Bearer ${apiKey}` }, body: fd, signal: AbortSignal.timeout(providerTimeoutMs()) });
    };
    let res = await send(true);
    // Pedido recusado por parâmetro (400/422, antes de processar o áudio): tenta uma vez sem palavras, no mesmo job.
    if (res.status === 400 || res.status === 422) res = await send(false);
    if (!res.ok) {
      await finish("error", { code: `http_${res.status}` });
      return fail(res.status === 429 ? "provider_busy" : "provider_error");
    }
    out = await res.json();
  } catch (err) {
    const code = (err as Error)?.name === "TimeoutError" ? "timeout" : "provider_error";
    await finish("error", { code });
    console.error("[transcribe] provedor", { name: (err as Error)?.name }); // sem áudio, sem texto
    return fail(code);
  }

  const parsed = parseWhisperVerbose(out, mediaSeconds);
  if (!parsed.ok) {
    await finish("error", { code: parsed.code });
    return fail(parsed.code);
  }
  const detected = language === "auto" ? whisperLanguageCode((out as { language?: unknown } | null)?.language) : language;
  const wrong = language === "auto" ? ({ mismatch: false } as const) : transcriptLanguageMismatch(parsed.segments);
  if (wrong.mismatch) {
    await finish("error", { code: "language_mismatch" }); // não grava cache nem legenda
    return fail("language_mismatch", { detected: wrong.detected, message: languageMismatchMessage(wrong.detected, language as TranscribeLanguage) });
  }
  const { data: done, error: finErr } = await finish("ok", { segments: parsed.segments, durationMs: parsed.durationMs });
  const d = done as unknown as { ok: boolean; reason?: string; transcript_id?: string } | null;
  if (finErr || !d?.ok) return fail(d?.reason ?? "provider_error");
  if (language === "auto" && detected) {
    // grava o idioma detectado no cache (para reaproveitar sem custo); falha aqui não invalida a transcrição
    await supabase.rpc("transcribe_set_detected_language", { p_job: b.job_id!, p_language: detected, p_server_key: serverKey }).then(() => undefined, () => undefined);
  }
  return NextResponse.json(
    { ok: true, cached: false, transcript_id: d.transcript_id, segments: parsed.segments, duration_ms: parsed.durationMs, detected, wordTimes: parsed.words },
    { headers: { "cache-control": "no-store" } },
  );
}
