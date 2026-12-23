import { createHash } from "node:crypto";
import { mediaIdsNeedingGrant, reserveEgress } from "@/lib/storage/egress";
import { buildPersonalDataExport, type ExportReader, type ReadQuery } from "@reelsflow/domain";
import { isAuthUnavailable } from "@/lib/supabase/auth-timeout";
import { createClient } from "@/lib/supabase/server";

/**
 * GET /account/export — arquivo JSON com os dados do titular (LGPD, art. 18, V).
 * Lê SEMPRE com a sessão do usuário (cliente com RLS), nunca com a chave de serviço: cada tabela devolve só o
 * que o titular já pode ver. O que entra no arquivo é definido em `@reelsflow/domain` (privacy/export).
 */
export const dynamic = "force-dynamic";

// Limites: (1) global entre instâncias, no banco (bucket "export": 5 por hora por usuário, migration 24);
// (2) por instância, 1 por minuto — vale sempre e cobre o caso de o limite global ainda não existir.
const lastExport = new Map<string, number>();
const MIN_INTERVAL_MS = 60_000;

type Q = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }> & {
  order(column: string, opts: { ascending: boolean }): Q;
  range(from: number, to: number): Q;
};
type Untyped = {
  from(table: string): { select(columns: string): { match(eq: Record<string, string>): Q } };
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string } | null }>;
};

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error && isAuthUnavailable(error)) {
    return Response.json({ error: "auth_unavailable" }, { status: 503, headers: { "retry-after": "60", "cache-control": "no-store" } });
  }
  if (error || !user) return Response.json({ error: "unauthorized" }, { status: 401, headers: { "cache-control": "no-store" } });

  const now = Date.now();
  const last = lastExport.get(user.id) ?? 0;
  if (now - last < MIN_INTERVAL_MS) {
    const wait = Math.ceil((MIN_INTERVAL_MS - (now - last)) / 1000);
    return Response.json({ error: "too_many_requests", retry_after_seconds: wait }, { status: 429, headers: { "retry-after": String(wait), "cache-control": "no-store" } });
  }
  lastExport.set(user.id, now);
  if (lastExport.size > 10_000) lastExport.clear();

  const db = supabase as unknown as Untyped;
  // Limite global (todas as instâncias). Se a função ainda não existir no banco, segue só com o limite local.
  const g = await db.rpc("auth_rate_check", { p_bucket: "export", p_keys: [`user:${createHash("sha256").update(`user|${user.id}`).digest("hex")}`] });
  if (!g.error && g.data && (g.data as { allowed: boolean }).allowed === false) {
    const wait = Math.max(60, (g.data as { retry_after: number }).retry_after);
    return Response.json({ error: "too_many_requests", retry_after_seconds: wait }, { status: 429, headers: { "retry-after": String(wait), "cache-control": "no-store" } });
  }
  const reader: ExportReader = {
    async read(q: ReadQuery) {
      let query = db.from(q.table).select(q.columns.join(",")).match(q.eq);
      for (const col of (q.order ?? "").split(",").filter(Boolean)) query = query.order(col, { ascending: true });
      const from = q.offset ?? 0;
      const { data, error } = await query.range(from, from + q.limit - 1);
      return error ? { rows: [], error: error.message } : { rows: (data ?? []) as Record<string, unknown>[] };
    },
    async signMedia(paths, ttlSeconds) {
      const out: Record<string, string> = {};
      // Vídeos: concessão de leitura + tráfego estimado (migrations 53/54), em lotes de até 100 por workspace.
      for (const [ws, ids] of mediaIdsNeedingGrant(paths)) {
        for (let i = 0; i < ids.length; i += 100) await reserveEgress(supabase, ws, ids.slice(i, i + 100), "export");
      }
      for (let i = 0; i < paths.length; i += 100) {
        const { data } = await supabase.storage.from("media").createSignedUrls(paths.slice(i, i + 100), ttlSeconds);
        for (const d of data ?? []) if (d.path && d.signedUrl && !d.error) out[d.path] = d.signedUrl;
      }
      return out;
    },
  };

  const file = await buildPersonalDataExport(reader, {
    id: user.id,
    email: user.email ?? null,
    created_at: user.created_at ?? null,
    last_sign_in_at: user.last_sign_in_at ?? null,
  });
  const day = new Date().toISOString().slice(0, 10);
  return new Response(JSON.stringify(file, null, 2), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="reelsflow-meus-dados-${day}.json"`,
      "x-export-complete": String(file.meta.complete),
      "cache-control": "no-store, private",
      "x-content-type-options": "nosniff",
    },
  });
}
