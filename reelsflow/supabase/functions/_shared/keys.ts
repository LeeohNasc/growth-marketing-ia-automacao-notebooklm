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
