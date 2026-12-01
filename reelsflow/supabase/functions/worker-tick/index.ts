// ReelsFlow · worker como Edge Function. Disparado a cada minuto pelo pg_cron (pg_net).
// Proteção: verify_jwt desligado + segredo compartilhado no cabeçalho x-worker-secret.
// O segredo é gerado DENTRO do banco (Vault, nome "worker_tick_secret") e nunca sai dele:
// o cron o lê de vault.decrypted_secrets e a função o lê pela própria conexão ao banco.
import postgres from "npm:postgres@3.4.9";
import { runEdgeTick } from "./worker.bundle.js";
import { resolveKey } from "../_shared/keys.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

function safeEqual(a: string, b: string) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i]! ^ y[i]!;
  return d === 0;
}

let cachedSecret: string | null = null;
let keySourceLogged = false;
async function tickSecret(dbUrl: string): Promise<string | null> {
  if (cachedSecret) return cachedSecret;
  const sql = postgres(dbUrl, { prepare: false, max: 1 });
  try {
    const rows = await sql`select decrypted_secret from vault.decrypted_secrets where name = 'worker_tick_secret' limit 1`;
    cachedSecret = (rows[0]?.decrypted_secret as string | undefined) ?? null;
    return cachedSecret;
  } finally {
    await sql.end({ timeout: 2 });
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST" || !req.headers.get("x-worker-secret")) return new Response("forbidden", { status: 403 });
  const dbUrl = Deno.env.get("SUPABASE_DB_URL");
  if (!dbUrl) return new Response("missing runtime env", { status: 500 });
  const secret = await tickSecret(dbUrl);
  if (!secret || secret.length < 32) return new Response("worker not configured", { status: 503 });
  if (!safeEqual(req.headers.get("x-worker-secret") ?? "", secret)) {
    return new Response("forbidden", { status: 403 });
  }
  let serviceKey: ReturnType<typeof resolveKey> | null = null;
  try {
    serviceKey = resolveKey((n) => Deno.env.get(n), "secret");
  } catch {
    serviceKey = null;
  }
  const env = {
    databaseUrl: dbUrl,
    supabaseUrl: Deno.env.get("SUPABASE_URL")!,
    // Chave nova (SUPABASE_SECRET_KEYS["default"]) com fallback para a legada durante a migração.
    serviceRoleKey: serviceKey?.key ?? "",
    tokenEncryptionKey: Deno.env.get("TOKEN_ENCRYPTION_KEY") || undefined,
    graphVersion: Deno.env.get("META_GRAPH_VERSION") || undefined,
    simulatedAccounts: Deno.env.get("ENABLE_SIMULATED_ACCOUNTS") !== "false",
    // Segredo da Edge Function (Supabase → Edge Functions → Secrets). Nunca no código nem no navegador.
    zernioApiKey: Deno.env.get("ZERNIO_API_KEY") || undefined,
    // Avisos por e-mail (opcionais): sem estes segredos, os avisos ficam só dentro do sistema.
    resendApiKey: Deno.env.get("RESEND_API_KEY") || undefined,
    emailFrom: Deno.env.get("EMAIL_FROM") || undefined,
    appUrl: Deno.env.get("APP_URL") || undefined,
  };
  if (!env.databaseUrl || !env.supabaseUrl || !env.serviceRoleKey) {
    return new Response("missing runtime env", { status: 500 });
  }
  const id = crypto.randomUUID();
  // Só a ORIGEM da chave (secret_keys | legacy), nunca o valor; uma vez por instância.
  if (!keySourceLogged) {
    keySourceLogged = true;
    console.log(JSON.stringify({ level: "info", msg: "tick key source", invocation: id, key_source: serviceKey?.source }));
  }
  const work = runEdgeTick(env, postgres, id).catch((e) => {
    console.error(JSON.stringify({ level: "error", msg: "tick failed", invocation: id, error: String(e) }));
  });
  // Responde já (o pg_net tem timeout curto) e segue processando em segundo plano.
  if (typeof EdgeRuntime !== "undefined") {
    EdgeRuntime.waitUntil(work);
    return Response.json({ accepted: true, invocation: id }, { status: 202 });
  }
  await work;
  return Response.json({ done: true, invocation: id });
});
