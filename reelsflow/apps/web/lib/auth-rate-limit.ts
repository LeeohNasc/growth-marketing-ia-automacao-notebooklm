import "server-only";
import { createHash, createHmac } from "node:crypto";
import { createClient, visitorIp } from "@/lib/supabase/server";

export type AuthBucket = "login" | "signup" | "forgot" | "resend";

/**
 * Hash das chaves. Com AUTH_RATE_SECRET (≥ 32 caracteres, só servidor) usa HMAC: quem chama a função do banco
 * direto não consegue calcular a chave de um e-mail e, portanto, não consegue esgotar o limite de outra pessoa.
 * Sem o segredo, usa SHA-256 simples e DESLIGA o limite só-por-e-mail (que seria abusável).
 */
function keyed(): { hash: (s: string) => string; protectedIdentity: boolean } {
  const secret = process.env.AUTH_RATE_SECRET ?? "";
  if (secret.length >= 32) return { hash: (s) => createHmac("sha256", secret).update(s).digest("hex"), protectedIdentity: true };
  return { hash: (s) => createHash("sha256").update(s).digest("hex"), protectedIdentity: false };
}

/** Chaves (só hashes) para cada bucket. O e-mail é normalizado (minúsculas, sem espaços). */
export function rateKeys(bucket: AuthBucket, ip: string, email?: string, k = keyed()): string[] {
  const e = (email ?? "").trim().toLowerCase();
  const ipKey = `ip:${k.hash(`ip|${ip}`)}`;
  if (bucket === "login") return e ? [ipKey, `ipemail:${k.hash(`ipemail|${ip}|${e}`)}`] : [ipKey];
  if (bucket === "signup") return [ipKey];
  // recuperação/reenvio: o limite por e-mail (protege a caixa da pessoa contra enxurrada) só com HMAC.
  return e && k.protectedIdentity ? [ipKey, `email:${k.hash(`email|${e}`)}`] : [ipKey];
}

/**
 * Conta a tentativa e diz se pode seguir. Se o banco não responder (ou a função ainda não existir),
 * LIBERA: um problema no limitador não pode impedir todo mundo de entrar. O Auth ainda tem os próprios limites.
 */
export async function checkAuthRate(bucket: AuthBucket, email?: string): Promise<{ allowed: true } | { allowed: false; retryAfter: number }> {
  try {
    const supabase = await createClient();
    const { data, error } = await (supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string } | null }>)(
      "auth_rate_check",
      { p_bucket: bucket, p_keys: rateKeys(bucket, (await visitorIp()) ?? "desconhecido", email) },
    );
    if (error || !data) {
      console.warn("[auth-rate] indisponível, liberando", { bucket, code: error?.code });
      return { allowed: true };
    }
    const r = data as { allowed: boolean; retry_after: number };
    return r.allowed ? { allowed: true } : { allowed: false, retryAfter: Math.max(1, r.retry_after) };
  } catch {
    console.warn("[auth-rate] falha, liberando", { bucket });
    return { allowed: true };
  }
}

export function rateLimitedMessage(retryAfter: number): string {
  const min = Math.ceil(retryAfter / 60);
  return `Muitas tentativas seguidas. Aguarde ${min <= 1 ? "1 minuto" : `${min} minutos`} e tente de novo.`;
}
