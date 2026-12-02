import "server-only";
import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";

export type AuthBucket = "login" | "signup" | "forgot" | "resend";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** IP do visitante. Na Vercel, `x-forwarded-for` é definido pela borda (o primeiro valor é o cliente). */
export async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "").trim() || "desconhecido";
}

/** Chaves (só hashes) para cada bucket. O e-mail é normalizado (minúsculas, sem espaços). */
export function rateKeys(bucket: AuthBucket, ip: string, email?: string): string[] {
  const e = (email ?? "").trim().toLowerCase();
  const ipKey = `ip:${sha256(`ip|${ip}`)}`;
  if (bucket === "login") return e ? [ipKey, `ipemail:${sha256(`ipemail|${ip}|${e}`)}`] : [ipKey];
  if (bucket === "signup") return [ipKey];
  return e ? [ipKey, `email:${sha256(`email|${e}`)}`] : [ipKey];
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
      { p_bucket: bucket, p_keys: rateKeys(bucket, await clientIp(), email) },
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
