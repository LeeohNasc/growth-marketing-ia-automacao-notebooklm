/**
 * Limite de tempo para as chamadas ao Supabase Auth (getUser, renovação do token, chaves de assinatura).
 * Sem isso, uma queda do Auth deixava a página pendurada até o timeout padrão da plataforma (~60 s).
 *
 * Só as rotas /auth/v1/ recebem o limite: consultas ao banco (/rest/v1/) e ao Storage seguem como antes.
 * Regra de segurança: estourar o limite NUNCA libera acesso — o chamador recebe um erro de rede e trata
 * como "não foi possível confirmar o usuário" (bloqueia e oferece tentar de novo).
 */
export const AUTH_TIMEOUT_MS = 5_000;

export function authTimeoutFetch(timeoutMs = AUTH_TIMEOUT_MS): typeof fetch {
  return (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes("/auth/v1/")) return fetch(input, init);
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    return fetch(input, { ...init, signal });
  };
}

/**
 * O Auth não respondeu (rede, limite de tempo, 5xx) — diferente de "sessão inválida/revogada" (4xx).
 * Nesse caso não se desloga ninguém nem se libera nada: mostra-se "tente de novo".
 */
export function isAuthUnavailable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { name?: unknown; status?: unknown };
  if (e.name === "AuthRetryableFetchError") return true;
  const status = typeof e.status === "number" ? e.status : undefined;
  return status === undefined || status === 0 || status >= 500;
}

/** Caminho seguro para voltar depois (só caminhos internos; evita redirecionamento aberto). */
export function safeNext(next: string | null | undefined, fallback = "/w"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  return next;
}
