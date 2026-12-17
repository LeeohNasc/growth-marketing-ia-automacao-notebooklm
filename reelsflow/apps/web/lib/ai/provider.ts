import "server-only";

/**
 * Acesso HTTP ao provedor de IA com:
 * - leitura dos limites que o provedor informa em cada resposta (x-ratelimit-*), só números;
 * - UMA nova tentativa controlada, apenas para 429 (pedido recusado antes de processar: não há geração duplicada nem
 *   custo duplicado), respeitando Retry-After e somente se a espera cabe no tempo restante do pedido.
 * Erros 5xx e tempo esgotado NÃO são repetidos aqui (o provedor pode já ter gerado e cobrado). Use com maxRetries: 0
 * no AI SDK para não haver uma segunda camada de repetição.
 */

export type RateLimits = {
  limitRequests: number | null;
  remainingRequests: number | null;
  limitTokens: number | null;
  remainingTokens: number | null;
  resetTokensSec: number | null;
};

const int = (v: string | null) => {
  if (v == null || !/^\d{1,10}$/.test(v.trim())) return null;
  return Number(v.trim());
};

/** "7.66s", "2m59.56s", "1h2m3s", "250ms" → segundos. */
export function parseDuration(v: string | null): number | null {
  if (!v) return null;
  const s = v.trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const re = /(\d+(?:\.\d+)?)(ms|h|m|s)/g;
  let total = 0;
  let matched = "";
  for (const m of s.matchAll(re)) {
    const n = Number(m[1]);
    total += m[2] === "h" ? n * 3600 : m[2] === "m" ? n * 60 : m[2] === "s" ? n : n / 1000;
    matched += m[0];
  }
  return matched === s && matched ? total : null;
}

export function readRateLimits(h: Headers): RateLimits {
  return {
    limitRequests: int(h.get("x-ratelimit-limit-requests")),
    remainingRequests: int(h.get("x-ratelimit-remaining-requests")),
    limitTokens: int(h.get("x-ratelimit-limit-tokens")),
    remainingTokens: int(h.get("x-ratelimit-remaining-tokens")),
    resetTokensSec: parseDuration(h.get("x-ratelimit-reset-tokens")),
  };
}

/** Segundos de espera pedidos num 429 (Retry-After em segundos ou data HTTP; senão o reset de tokens). */
export function retryAfterSec(h: Headers): number | null {
  const ra = h.get("retry-after");
  if (ra) {
    const n = Number(ra);
    if (Number.isFinite(n) && n >= 0) return n;
    const at = Date.parse(ra);
    if (!Number.isNaN(at)) return Math.max(0, (at - Date.now()) / 1000);
  }
  return parseDuration(h.get("x-ratelimit-reset-tokens"));
}

export type ProviderFetchOptions = {
  /** Instante (Date.now()) até o qual o pedido inteiro precisa terminar. */
  deadline: number;
  /** Espera máxima aceitável num 429 (s). */
  maxWaitSec?: number;
  /** Margem mínima que precisa sobrar depois da espera (ms) para a nova chamada ter chance de concluir. */
  reserveMs?: number;
  onLimits?: (l: RateLimits) => void;
  /** Informado quando o 429 é devolvido sem nova tentativa (espera longa demais ou segunda recusa). */
  onRejected?: (retryAfter: number | null) => void;
  onRetry?: (waitSec: number) => void;
  /** Chamado antes de CADA pedido HTTP ao provedor (inclui a nova tentativa): conta pedidos/min por modelo. */
  onRequest?: () => void;
};

const sleep = (ms: number, signal?: AbortSignal | null) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

export function providerFetch(opts: ProviderFetchOptions, base: typeof fetch = fetch): typeof fetch {
  const maxWait = opts.maxWaitSec ?? 8;
  const reserve = opts.reserveMs ?? 6000;
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    for (let attempt = 0; ; attempt++) {
      opts.onRequest?.();
      const res = await base(input, init);
      const limits = readRateLimits(res.headers);
      if (limits.limitTokens != null || limits.limitRequests != null) opts.onLimits?.(limits);
      if (res.status !== 429) return res;
      const wait = retryAfterSec(res.headers);
      const fits = wait != null && wait <= maxWait && Date.now() + wait * 1000 + reserve < opts.deadline;
      if (attempt >= 1 || !fits || init?.signal?.aborted) {
        opts.onRejected?.(wait);
        return res;
      }
      await res.body?.cancel().catch(() => undefined);
      // Pequeno espalhamento para pedidos simultâneos não voltarem todos no mesmo instante.
      const ms = Math.ceil(wait * 1000) + 150 + Math.floor(Math.random() * 350);
      opts.onRetry?.(wait);
      await sleep(ms, init?.signal);
    }
  }) as typeof fetch;
}
