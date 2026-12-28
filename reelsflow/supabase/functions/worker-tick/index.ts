// Zellon AI · worker como Edge Function. Disparado a cada minuto pelo pg_cron (pg_net).
// Proteção: verify_jwt desligado + segredo compartilhado no cabeçalho x-worker-secret.
// O segredo é gerado DENTRO do banco (Vault, nome "worker_tick_secret") e nunca sai dele:
// o cron o lê de vault.decrypted_secrets e a função o lê pela própria conexão ao banco.
import postgres from "npm:postgres@3.4.9";
import { runEdgeTick } from "./worker.bundle.js";
import { chooseServiceKey, type KeyChoice, probeStorageKey } from "../_shared/keys.ts";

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
let keyChoice: KeyChoice | null = null;

/**
 * Escolhe a chave de serviço uma vez por instância: a nova (SUPABASE_SECRET_KEYS) se o Storage a aceitar;
 * se for RECUSADA (401/403) e a legada ainda existir, usa a legada e abre um alerta operacional — assim uma
 * chave nova com problema de autorização não derruba links de vídeo nem publicações. Nunca registra valores.
 */
async function serviceKeyFor(dbUrl: string, supabaseUrl: string): Promise<KeyChoice | null> {
  if (keyChoice) return keyChoice;
  try {
    keyChoice = await chooseServiceKey((n) => Deno.env.get(n), (k) => probeStorageKey(supabaseUrl, k));
  } catch {
    return null;
  }
  const sql = postgres(dbUrl, { prepare: false, max: 1 });
  try {
    if (keyChoice.status === "degraded" || keyChoice.status === "rejected") {
      await sql`select app.raise_ops_alert('supabase_key_rejected', ${keyChoice.status === "rejected" ? "critical" : "error"}, null,
        ${keyChoice.status === "rejected"
          ? "A chave secreta nova do Supabase foi recusada e não há chave legada: o worker não acessa o Storage."
          : "A chave secreta nova do Supabase foi recusada (401/403); o worker voltou a usar a chave legada."},
        ${JSON.stringify({ status: keyChoice.status })}::jsonb, 'supabase_key_rejected')`;
    } else if (keyChoice.status === "ok") {
      await sql`select app.resolve_ops_alert('supabase_key_rejected')`;
    }
  } catch {
    // alerta é melhor esforço; o log abaixo registra a situação
  } finally {
    await sql.end({ timeout: 2 });
  }
  console.log(JSON.stringify({ level: keyChoice.status === "degraded" || keyChoice.status === "rejected" ? "error" : "info", msg: "tick key choice", key_source: keyChoice.source, key_status: keyChoice.status }));
  return keyChoice;
}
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

function s3Env() {
  if ((Deno.env.get("STORAGE_DRIVER") ?? "").trim().toLowerCase() !== "s3") return undefined;
  const endpoint = Deno.env.get("S3_ENDPOINT"), accessKeyId = Deno.env.get("S3_ACCESS_KEY_ID"), secretAccessKey = Deno.env.get("S3_SECRET_ACCESS_KEY");
  if (!endpoint || !/^https:\/\//.test(endpoint) || !accessKeyId || !secretAccessKey) {
    console.error(JSON.stringify({ level: "error", msg: "STORAGE_DRIVER=s3 sem configuração S3 completa; usando só o Supabase Storage" }));
    return undefined;
  }
  return { endpoint, accessKeyId, secretAccessKey, bucket: Deno.env.get("S3_BUCKET") || "media", region: Deno.env.get("S3_REGION") || "auto" };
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
  // Ajustes de vazão: corpo da chamada autenticada (pg_cron) tem prioridade; depois variáveis de ambiente.
  const tune = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const num = (k: string, envName: string) => {
    const v = typeof tune[k] === "number" ? (tune[k] as number) : Number(Deno.env.get(envName) ?? "");
    return Number.isFinite(v) && v !== 0 ? v : (tune[k] === 0 ? 0 : undefined);
  };
  const serviceKey = await serviceKeyFor(dbUrl, Deno.env.get("SUPABASE_URL") ?? "");
  const env = {
    databaseUrl: dbUrl,
    supabaseUrl: Deno.env.get("SUPABASE_URL")!,
    // Chave nova (SUPABASE_SECRET_KEYS["default"]) com fallback para a legada (ausente, inválida ou recusada).
    serviceRoleKey: serviceKey?.key ?? "",
    tokenEncryptionKey: Deno.env.get("TOKEN_ENCRYPTION_KEY") || undefined,
    graphVersion: Deno.env.get("META_GRAPH_VERSION") || undefined,
    // Contas simuladas: padrão DESLIGADO; só com ENABLE_SIMULATED_ACCOUNTS=true (testes/homologação).
    simulatedAccounts: (Deno.env.get("ENABLE_SIMULATED_ACCOUNTS") ?? "").trim().toLowerCase() === "true",
    // Segredo da Edge Function (Supabase → Edge Functions → Secrets). Nunca no código nem no navegador.
    zernioApiKey: Deno.env.get("ZERNIO_API_KEY") || undefined,
    // Avisos por e-mail (opcionais): sem estes segredos, os avisos ficam só dentro do sistema.
    resendApiKey: Deno.env.get("RESEND_API_KEY") || undefined,
    emailFrom: Deno.env.get("EMAIL_FROM") || undefined,
    appUrl: Deno.env.get("APP_URL") || undefined,
    // S3/R2 (preparado, mig 56): só com STORAGE_DRIVER=s3 e os quatro segredos S3_*. Sem eles, só Supabase Storage.
    s3: s3Env(),
    // Paralelismo por execução (1–10, padrão 3). Não é segredo; ver docs/ESCALA_10K.md.
    concurrency: num("concurrency", "WORKER_CONCURRENCY"),
    pollBudgetMs: num("poll_budget_ms", "WORKER_POLL_BUDGET_MS"),
    tickBudgetMs: num("tick_budget_ms", "WORKER_TICK_BUDGET_MS"),
  };
  if (!env.databaseUrl || !env.supabaseUrl || !env.serviceRoleKey) {
    return new Response("missing runtime env", { status: 500 });
  }
  const id = crypto.randomUUID();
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
