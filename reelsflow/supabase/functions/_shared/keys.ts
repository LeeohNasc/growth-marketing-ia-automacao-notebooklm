/**
 * Resolução das chaves de API do Supabase nas Edge Functions, durante a migração das chaves legadas
 * (`anon` / `service_role`, JWT) para as novas (`sb_publishable_…` / `sb_secret_…`).
 *
 * - Novas: `SUPABASE_SECRET_KEYS` e `SUPABASE_PUBLISHABLE_KEYS` são JSON `{ nome: chave }`; a padrão é `default`.
 * - Legadas: `SUPABASE_SERVICE_ROLE_KEY` e `SUPABASE_ANON_KEY` (texto), usadas só como fallback.
 *
 * Só APIs puras (o leitor de ambiente é injetado), para rodar igual no Deno e nos testes em Node.
 * Nunca registra o valor de uma chave: quem chama recebe apenas a origem (`source`) para log.
 */
export type KeyKind = "secret" | "publishable";
export type KeySource = "secret_keys" | "publishable_keys" | "legacy";
export type ResolvedKey = { key: string; source: KeySource; name: string };
type EnvGet = (name: string) => string | undefined;

const NEW_VAR: Record<KeyKind, string> = { secret: "SUPABASE_SECRET_KEYS", publishable: "SUPABASE_PUBLISHABLE_KEYS" };
const LEGACY_VAR: Record<KeyKind, string> = { secret: "SUPABASE_SERVICE_ROLE_KEY", publishable: "SUPABASE_ANON_KEY" };
const PREFIX: Record<KeyKind, string> = { secret: "sb_secret_", publishable: "sb_publishable_" };

/** Lê a chave `name` do JSON novo; inválido/ausente → null (sem lançar e sem expor conteúdo). */
function fromJson(raw: string | undefined, name: string, kind: KeyKind): string | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const v = (parsed as Record<string, unknown>)[name];
    return typeof v === "string" && v.startsWith(PREFIX[kind]) && v.length > PREFIX[kind].length ? v : null;
  } catch {
    return null;
  }
}

/**
 * Prefere a chave nova (`name`, padrão `default`); sem ela, usa a legada. Sem nenhuma → erro com o nome das
 * variáveis (nunca valores). `allowLegacy: false` serve para a fase final, após desativar as legadas.
 */
export function resolveKey(env: EnvGet, kind: KeyKind, opts: { name?: string; allowLegacy?: boolean } = {}): ResolvedKey {
  const name = opts.name ?? env(`SUPABASE_${kind.toUpperCase()}_KEY_NAME`) ?? "default";
  const fresh = fromJson(env(NEW_VAR[kind]), name, kind);
  if (fresh) return { key: fresh, source: kind === "secret" ? "secret_keys" : "publishable_keys", name };
  if (opts.allowLegacy !== false) {
    const legacy = env(LEGACY_VAR[kind]);
    if (legacy) return { key: legacy, source: "legacy", name: LEGACY_VAR[kind] };
  }
  throw new Error(`missing Supabase ${kind} key (${NEW_VAR[kind]}["${name}"]${opts.allowLegacy === false ? "" : ` or ${LEGACY_VAR[kind]}`})`);
}

/** Chaves novas não são JWT: vão só no cabeçalho `apikey` (Authorization: Bearer as rejeita). */
export const isJwtKey = (key: string) => key.split(".").length === 3 && key.startsWith("eyJ");

/**
 * Falha de AUTORIZAÇÃO (chave nova bem formada, mas recusada com 401/403) não é coberta por `resolveKey`, que só
 * trata ausência ou formato inválido. `probeStorageKey` testa a chave contra o Storage (leitura de metadados do
 * bucket, sem dados de clientes) e `chooseServiceKey` decide:
 *  - nova aceita → usa a nova;
 *  - nova recusada (401/403) e legada presente → usa a legada e marca `degraded` (quem chama registra alerta);
 *  - nova recusada e sem legada → mantém a nova e marca `rejected` (alerta crítico; o worker vai falhar);
 *  - erro de rede/5xx no teste → mantém a nova (não alterna por instabilidade) e marca `unverified`.
 */
export type ProbeResult = "ok" | "unauthorized" | "error";
export async function probeStorageKey(url: string, key: string, fetchFn: typeof fetch = fetch, bucket = "media"): Promise<ProbeResult> {
  try {
    // Mesmos cabeçalhos do cliente de Storage do worker (ver `apikeyOnlyFetch`): chave nova (sb_) SÓ em
    // `apikey`, como recomenda a documentação; chave legada (JWT) em `apikey` + Bearer, como sempre.
    const headers: Record<string, string> = isJwtKey(key) ? { apikey: key, authorization: `Bearer ${key}` } : { apikey: key };
    const res = await fetchFn(`${url.replace(/\/$/, "")}/storage/v1/bucket/${encodeURIComponent(bucket)}`, { headers, signal: AbortSignal.timeout(5000) });
    if (res.status === 401 || res.status === 403) {
      await res.body?.cancel().catch(() => {});
      return "unauthorized";
    }
    if (res.ok) {
      await res.body?.cancel().catch(() => {});
      return "ok";
    }
    // O Storage responde recusa de chave como HTTP 400 com {"statusCode":"403","error":"Unauthorized"}
    // (comprovado no Supabase local): o código HTTP sozinho não basta.
    const body = (await res.json().catch(() => null)) as { statusCode?: unknown; error?: unknown } | null;
    if (body && (["401", "403"].includes(String(body.statusCode)) || body.error === "Unauthorized")) return "unauthorized";
    return "error";
  } catch {
    return "error";
  }
}

export type KeyChoice = ResolvedKey & { status: "ok" | "degraded" | "rejected" | "unverified" | "legacy_only" };
/**
 * `SUPABASE_KEYS_ALLOW_LEGACY=false` (fase final, após desativar as legadas) proíbe qualquer uso da legada:
 * nem como fallback de ausência, nem como fallback de recusa.
 */
export async function chooseServiceKey(env: EnvGet, probe: (key: string) => Promise<ProbeResult>): Promise<KeyChoice> {
  const allowLegacy = env("SUPABASE_KEYS_ALLOW_LEGACY") !== "false";
  const resolved = resolveKey(env, "secret", { allowLegacy });
  if (resolved.source === "legacy") return { ...resolved, status: "legacy_only" };
  const r = await probe(resolved.key);
  if (r === "ok") return { ...resolved, status: "ok" };
  if (r === "error") return { ...resolved, status: "unverified" };
  const legacy = allowLegacy ? env(LEGACY_VAR.secret) : undefined;
  if (legacy) return { key: legacy, source: "legacy", name: LEGACY_VAR.secret, status: "degraded" };
  return { ...resolved, status: "rejected" };
}

/**
 * `fetch` para clientes supabase-js com chave nova: o supabase-js copia a chave em `Authorization: Bearer`
 * quando não há sessão. A documentação aceita isso só quando o valor é idêntico ao `apikey`; para não depender
 * dessa exceção, removemos o Bearer quando ele é a própria chave `sb_`. Tokens de usuário (JWT) e chaves legadas
 * passam intactos.
 */
export function apikeyOnlyFetch(base: typeof fetch = fetch): typeof fetch {
  return ((input: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const apikey = headers.get("apikey");
    if (apikey && apikey.startsWith("sb_") && headers.get("authorization") === `Bearer ${apikey}`) {
      headers.delete("authorization");
      return base(input, { ...init, headers });
    }
    return base(input, init);
  }) as typeof fetch;
}
