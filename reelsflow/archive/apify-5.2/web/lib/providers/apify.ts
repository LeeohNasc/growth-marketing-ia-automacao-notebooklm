import "server-only";
import { z } from "zod";

/**
 * Cliente mínimo da API v2 da Apify (somente servidor). Endpoints e campos conforme a documentação oficial
 * (docs.apify.com/api/v2, consultada em 2026-12):
 *  - POST /v2/actors/:actorId/runs          → inicia (query: timeout, memory, maxTotalChargeUsd, webhooks[base64]); 201 + { data: Run }
 *  - GET  /v2/actor-runs/:runId             → estado (status, defaultDatasetId, usageTotalUsd)
 *  - POST /v2/actor-runs/:runId/abort       → cancela
 *  - GET  /v2/datasets/:datasetId/items     → resultados (query: clean, limit, fields, format)
 * Token sempre no cabeçalho `Authorization: Bearer` (nunca na URL, para não ir parar em logs).
 * Toda resposta é validada (zod) antes de ser usada; erros viram ApifyError com código estável.
 */

export const RUN_STATUSES = ["READY", "RUNNING", "SUCCEEDED", "FAILED", "TIMING-OUT", "TIMED-OUT", "ABORTING", "ABORTED"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
const TERMINAL_FAIL: RunStatus[] = ["FAILED", "TIMED-OUT", "ABORTED"];

const RunSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9]{6,40}$/),
  status: z.enum(RUN_STATUSES),
  defaultDatasetId: z.string().regex(/^[A-Za-z0-9]{6,40}$/).nullish(),
  usageTotalUsd: z.number().nonnegative().nullish(),
  startedAt: z.string().nullish(),
  finishedAt: z.string().nullish(),
});
export type ApifyRun = z.infer<typeof RunSchema>;
const Envelope = z.object({ data: RunSchema });

export class ApifyError extends Error {
  constructor(readonly code: "not_configured" | "auth" | "rate_limited" | "timeout" | "bad_response" | "provider_error" | "not_found", readonly status?: number) {
    super(code);
  }
}

export type ApifyConfig = { token: string; actorId: string; base?: string; fetchImpl?: typeof fetch; requestTimeoutMs?: number };

function base(cfg: ApifyConfig) {
  return (cfg.base ?? "https://api.apify.com").replace(/\/+$/, "");
}

async function call(cfg: ApifyConfig, method: "GET" | "POST", path: string, query: Record<string, string | number | undefined> = {}, body?: unknown): Promise<unknown> {
  if (!cfg.token) throw new ApifyError("not_configured");
  const u = new URL(base(cfg) + path);
  for (const [k, v] of Object.entries(query)) if (v !== undefined) u.searchParams.set(k, String(v));
  let res: Response;
  try {
    res = await (cfg.fetchImpl ?? fetch)(u, {
      method,
      headers: { authorization: `Bearer ${cfg.token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(cfg.requestTimeoutMs ?? 15_000),
    });
  } catch (e) {
    throw new ApifyError((e as { name?: string }).name === "TimeoutError" ? "timeout" : "provider_error");
  }
  if (res.status === 401 || res.status === 403) throw new ApifyError("auth", res.status);
  if (res.status === 404) throw new ApifyError("not_found", 404);
  if (res.status === 429) throw new ApifyError("rate_limited", 429);
  if (!res.ok) throw new ApifyError("provider_error", res.status);
  const text = await res.text();
  if (text.length > 2_000_000) throw new ApifyError("bad_response");
  try {
    return JSON.parse(text);
  } catch {
    throw new ApifyError("bad_response");
  }
}

function parseRun(json: unknown): ApifyRun {
  const r = Envelope.safeParse(json);
  if (!r.success) throw new ApifyError("bad_response");
  return r.data.data;
}

export type Webhook = { eventTypes: string[]; requestUrl: string; headersTemplate?: string; payloadTemplate?: string };

/** Inicia uma execução assíncrona do Actor configurado. */
export async function startRun(cfg: ApifyConfig, input: unknown, opts: { timeoutSecs: number; memoryMb?: number; maxTotalChargeUsd: number; webhooks?: Webhook[] }): Promise<ApifyRun> {
  if (!cfg.actorId) throw new ApifyError("not_configured");
  const json = await call(cfg, "POST", `/v2/actors/${encodeURIComponent(cfg.actorId.replace("/", "~"))}/runs`, {
    timeout: opts.timeoutSecs,
    memory: opts.memoryMb,
    maxTotalChargeUsd: opts.maxTotalChargeUsd,
    webhooks: opts.webhooks?.length ? Buffer.from(JSON.stringify(opts.webhooks)).toString("base64") : undefined,
  }, input);
  return parseRun(json);
}

export async function getRun(cfg: ApifyConfig, runId: string): Promise<ApifyRun> {
  if (!/^[A-Za-z0-9]{6,40}$/.test(runId)) throw new ApifyError("bad_response");
  return parseRun(await call(cfg, "GET", `/v2/actor-runs/${runId}`));
}

export async function abortRun(cfg: ApifyConfig, runId: string): Promise<ApifyRun | null> {
  if (!/^[A-Za-z0-9]{6,40}$/.test(runId)) return null;
  try {
    return parseRun(await call(cfg, "POST", `/v2/actor-runs/${runId}/abort`));
  } catch (e) {
    if (e instanceof ApifyError && e.code === "not_found") return null;
    throw e;
  }
}

export async function datasetItems(cfg: ApifyConfig, datasetId: string, limit = 5): Promise<unknown[]> {
  if (!/^[A-Za-z0-9]{6,40}$/.test(datasetId)) throw new ApifyError("bad_response");
  const json = await call(cfg, "GET", `/v2/datasets/${datasetId}/items`, { clean: "true", format: "json", limit });
  if (!Array.isArray(json)) throw new ApifyError("bad_response");
  return json.slice(0, limit);
}

export const isTerminal = (s: RunStatus) => s === "SUCCEEDED" || TERMINAL_FAIL.includes(s);
export const isFailed = (s: RunStatus) => TERMINAL_FAIL.includes(s);
