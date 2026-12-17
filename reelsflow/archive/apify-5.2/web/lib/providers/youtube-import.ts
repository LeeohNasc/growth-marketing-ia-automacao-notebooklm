import "server-only";
import { timingSafeEqual } from "node:crypto";
import { aiServerKey } from "@/lib/ai/server-key";
import { abortRun, ApifyError, datasetItems, getRun, isFailed, startRun, type ApifyConfig, type ApifyRun } from "./apify";
import { authorizationOf, findActor, type ProviderActor } from "./registry";

/**
 * Orquestração da importação por provedor (Apify) para o Auto Clips:
 *   pedido (orçamento/idempotência no banco) → execução assíncrona no provedor (webhook + consulta de reserva)
 *   → resultado validado (vídeo certo, link https em host permitido) → transferência pelo Long Video Engine
 *   (partes, SSRF, limite efetivo de tamanho, validação MP4) → mídia na Biblioteca.
 * Desligado por padrão. Só liga com TODAS as condições: APIFY_ENABLED=true, token, Actor listado E aprovado no
 * registro, segredo do webhook, teto por execução > 0, chave do servidor e URL do site.
 */

type Sb = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export type Availability =
  | { available: true; actor: ProviderActor; cfg: ApifyConfig; maxCost: number; secret: string; site: string; key: string }
  | { available: false; reason: "disabled" | "not_configured" | "actor_not_allowed" | "not_authorized" };

export function availability(): Availability {
  if (process.env.APIFY_ENABLED !== "true") return { available: false, reason: "disabled" };
  const token = process.env.APIFY_API_TOKEN?.trim() ?? "";
  const secret = process.env.APIFY_WEBHOOK_SECRET?.trim() ?? "";
  const maxCost = Number(process.env.APIFY_MAX_COST_USD);
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "";
  const key = aiServerKey();
  if (!token || secret.length < 32 || !(maxCost > 0 && maxCost <= 100) || !site.startsWith("https://") || !key) return { available: false, reason: "not_configured" };
  const actor = findActor(process.env.APIFY_ACTOR_ID);
  if (!actor || !actor.sources.includes("youtube")) return { available: false, reason: "actor_not_allowed" };
  if (authorizationOf(actor) !== "approved") return { available: false, reason: "not_authorized" };
  return { available: true, actor, cfg: { token, actorId: process.env.APIFY_ACTOR_ID!.trim(), base: process.env.APIFY_API_BASE || undefined, requestTimeoutMs: Number(process.env.APIFY_REQUEST_TIMEOUT_MS) || 15_000 }, maxCost, secret, site, key };
}

export const RUN_TIMEOUT_SECS = Math.min(Math.max(Number(process.env.APIFY_RUN_TIMEOUT_SECS) || 900, 60), 3600);
const FILE_HOSTS = (process.env.APIFY_FILE_HOSTS ?? "api.apify.com").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);

export function secretOk(got: string | null, want: string): boolean {
  if (!got) return false;
  const a = Buffer.from(got), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Link do arquivo devolvido pelo provedor: só https, porta padrão, host da lista permitida, sem credenciais. */
export function fileUrlOk(raw: string | null): string | null {
  if (!raw || raw.length > 4096) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.port || u.username || u.password) return null;
    return FILE_HOSTS.includes(u.hostname.toLowerCase()) ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Lê o resultado de uma execução bem-sucedida e o valida contra o vídeo pedido. */
async function resultOf(av: Extract<Availability, { available: true }>, run: ApifyRun): Promise<{ videoId: string | null; fileUrl: string | null }> {
  if (!run.defaultDatasetId) return { videoId: null, fileUrl: null };
  const items = await datasetItems(av.cfg, run.defaultDatasetId, 5);
  // um pedido = um vídeo: mais de um resultado com arquivo é tratado como resposta inválida
  const parsed = items.map((i) => av.actor.parse(i)).filter((x) => x.fileUrl);
  if (parsed.length !== 1) return { videoId: null, fileUrl: null };
  return { videoId: parsed[0]!.videoId, fileUrl: fileUrlOk(parsed[0]!.fileUrl) };
}

/** Relê a execução NO PROVEDOR (nunca confia no corpo do webhook) e grava o estado no banco. */
export async function syncRun(sb: Sb, av: Extract<Availability, { available: true }>, runId: string): Promise<string> {
  const run = await getRun(av.cfg, runId);
  const cost = run.usageTotalUsd ?? null;
  let status: "running" | "succeeded" | "failed" = "running";
  let file: string | null = null, err: string | null = null, vid: string | null = null;
  if (run.status === "SUCCEEDED") {
    const r = await resultOf(av, run);
    if (r.fileUrl && r.videoId) { status = "succeeded"; file = r.fileUrl; vid = r.videoId; }
    else { status = "failed"; err = "invalid_result"; }
  } else if (isFailed(run.status)) {
    status = "failed";
    err = run.status === "TIMED-OUT" ? "provider_timeout" : run.status === "ABORTED" ? "provider_aborted" : "provider_failed";
  }
  const { data, error } = await sb.rpc("provider_import_sync", { p_run_id: run.id, p_status: status, p_cost: cost, p_file_url: file, p_error: err, p_video_id: vid, p_server_key: av.key });
  if (error) throw new ApifyError("bad_response");
  return String(data);
}

export type StartResult = { ok: true; id: string; status: string } | { ok: false; code: string; status: number };

export async function startProviderImport(sb: Sb, av: Extract<Availability, { available: true }>, ws: string, videoId: string, url: string): Promise<StartResult> {
  const { data, error } = await sb.rpc("provider_import_begin", { p_workspace: ws, p_source: "youtube", p_video_id: videoId, p_url: url, p_max_cost: av.maxCost, p_server_key: av.key });
  if (error) {
    const m = String(error.message ?? "");
    if (/permission/.test(m)) return { ok: false, code: "forbidden", status: 403 };
    if (/budget/.test(m)) return { ok: false, code: "budget", status: 402 };
    if (/too many active/.test(m)) return { ok: false, code: "busy", status: 429 };
    if (/daily/.test(m)) return { ok: false, code: "daily_limit", status: 429 };
    return { ok: false, code: "failed", status: 500 };
  }
  const row = data as { id: string; status: string; run_id: string | null; max_cost_usd: number };
  if (row.status !== "starting" || row.run_id) return { ok: true, id: row.id, status: row.status }; // idempotente
  const hook = new URL("/api/integrations/apify/webhook", av.site);
  try {
    const run = await startRun(av.cfg, av.actor.input(url), {
      timeoutSecs: RUN_TIMEOUT_SECS,
      maxTotalChargeUsd: Number(row.max_cost_usd),
      webhooks: [{
        eventTypes: ["ACTOR.RUN.SUCCEEDED", "ACTOR.RUN.FAILED", "ACTOR.RUN.ABORTED", "ACTOR.RUN.TIMED_OUT"],
        requestUrl: hook.toString(),
        headersTemplate: JSON.stringify({ "x-zellon-webhook-secret": av.secret }),
      }],
    });
    const { error: e2 } = await sb.rpc("provider_import_set_run", { p_id: row.id, p_run_id: run.id, p_server_key: av.key });
    if (e2) {
      await abortRun(av.cfg, run.id).catch(() => null); // não deixa execução órfã gastando
      throw new ApifyError("bad_response");
    }
    return { ok: true, id: row.id, status: "running" };
  } catch (e) {
    await sb.rpc("provider_import_cancel", { p_id: row.id }).then(() => undefined, () => undefined); // libera o orçamento reservado
    return { ok: false, code: e instanceof ApifyError ? `provider_${e.code}` : "failed", status: 502 };
  }
}

export async function cancelProviderImport(sb: Sb, av: Availability, id: string): Promise<boolean> {
  const { data, error } = await sb.rpc("provider_import_cancel", { p_id: id });
  if (error) return false;
  const runId = data as string | null;
  if (runId && av.available) await abortRun(av.cfg, runId).catch(() => null);
  return true;
}
