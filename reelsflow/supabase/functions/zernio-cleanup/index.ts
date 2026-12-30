// Edge Function `zernio-cleanup`: limpeza agendada (pg_cron → pg_net, a cada 30 min) dos perfis da Zernio
// criados por tentativas de conexão encerradas. Independe de acessos de clientes.
// Proteção: verify_jwt desligado + segredo de servidor no cabeçalho x-cleanup-secret. O segredo é gerado DENTRO do
// banco (Vault, "zernio_cleanup_secret") e nunca sai dele: o cron o lê de vault.decrypted_secrets e esta função o
// confere pela própria conexão ao banco. Não aceita chamadas do navegador (sem CORS) nem devolve dados de clientes.
import postgres from "npm:postgres@3.4.9";
import { ZernioClient } from "../zernio-connect/connect.bundle.js";
import { runCleanup, type Deps } from "../zernio-connect/index.ts";

export type CleanupDeps = Pick<Deps, "sql" | "zernio"> & { env: (n: string) => string | undefined };

/** Comparação em tempo constante (sem vazar o tamanho do prefixo correto). */
export function safeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0 && x.length > 0;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export async function handleCleanup(req: Request, deps: CleanupDeps): Promise<Response> {
  const given = req.headers.get("x-cleanup-secret") ?? "";
  if (req.method !== "POST" || !given) return json(403, { error: "forbidden" });
  const sql = deps.sql();
  let secret = "";
  try {
    const rows = await sql<{ s: string }[]>`select decrypted_secret as s from vault.decrypted_secrets where name = 'zernio_cleanup_secret' limit 1`;
    secret = rows[0]?.s ?? "";
  } catch {
    secret = "";
  } finally {
    await sql.end({ timeout: 2 });
  }
  if (!secret || !safeEqual(given, secret)) return json(403, { error: "forbidden" });
  // Sem chave da Zernio, nada a fazer (a fila espera e o painel mostra o alerta de rotina parada).
  if (!deps.env("ZERNIO_API_KEY")) return json(503, { error: "not_configured" });
  const r = await runCleanup(deps, 5, "cron");
  // Só contagens: nenhum identificador de cliente, perfil ou conta sai daqui.
  return json(200, { claimed: r.claimed, done: r.done, kept: r.kept, retry: r.retry, skipped: r.skipped ?? null });
}

if (import.meta.main) {
  Deno.serve((req) =>
    handleCleanup(req, {
      env: (n) => Deno.env.get(n),
      sql: () => postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1 }),
      zernio: () => new ZernioClient({ apiKey: Deno.env.get("ZERNIO_API_KEY")!, baseUrl: Deno.env.get("ZERNIO_BASE_URL") || undefined }),
    }),
  );
}
