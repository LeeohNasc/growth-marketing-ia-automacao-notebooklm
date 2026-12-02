import { buildPersonalDataExport, type ExportReader, type ReadQuery } from "@reelsflow/domain";
import { isAuthUnavailable } from "@/lib/supabase/auth-timeout";
import { createClient } from "@/lib/supabase/server";

/**
 * GET /account/export — arquivo JSON com os dados do titular (LGPD, art. 18, V).
 * Lê SEMPRE com a sessão do usuário (cliente com RLS), nunca com a chave de serviço: cada tabela devolve só o
 * que o titular já pode ver. O que entra no arquivo é definido em `@reelsflow/domain` (privacy/export).
 */
export const dynamic = "force-dynamic";

// Limite simples por instância: 1 exportação por minuto por usuário (evita cliques repetidos).
// Não é um limite global entre instâncias; ver docs/EXPORTACAO_DADOS.md.
const lastExport = new Map<string, number>();
const MIN_INTERVAL_MS = 60_000;

type Untyped = {
  from(table: string): {
    select(columns: string): { match(eq: Record<string, string>): { limit(n: number): PromiseLike<{ data: unknown[] | null; error: { message: string } | null }> } };
  };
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

  const db = supabase as unknown as Untyped;
  const reader: ExportReader = {
    async read(q: ReadQuery) {
      const { data, error } = await db.from(q.table).select(q.columns.join(",")).match(q.eq).limit(q.limit);
      return error ? { rows: [], error: error.message } : { rows: (data ?? []) as Record<string, unknown>[] };
    },
    async signMedia(paths, ttlSeconds) {
      const out: Record<string, string> = {};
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
      "cache-control": "no-store, private",
      "x-content-type-options": "nosniff",
    },
  });
}
