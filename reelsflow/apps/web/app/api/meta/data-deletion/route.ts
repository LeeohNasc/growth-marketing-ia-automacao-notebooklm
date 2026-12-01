import { NextResponse, type NextRequest } from "next/server";
import { publicEnv, siteUrl } from "@/lib/env";

/**
 * Callback de exclusão de dados da Meta (obrigatório para o App Review). URL pública mantida.
 *
 * O processamento roda na Edge Function `meta-data-deletion` do Supabase, que guarda o segredo do app
 * (META_APP_SECRET) e executa a exclusão pela conexão do próprio banco. Esta rota só repassa o corpo
 * (o signed_request é conferido lá) e monta a URL pública de status — assim a Vercel não precisa da
 * chave de serviço nem do segredo da Meta. Nada do corpo é registrado em log.
 */
const TIMEOUT_MS = 10_000;

export async function POST(request: NextRequest) {
  const body = await request.text().catch(() => null);
  if (body === null || body.length > 16 * 1024) return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  let res: Response;
  try {
    res = await fetch(`${publicEnv().NEXT_PUBLIC_SUPABASE_URL}/functions/v1/meta-data-deletion`, {
      method: "POST",
      // A função não exige JWT (verify_jwt: false); a chave pública só identifica o projeto no gateway.
      headers: { "content-type": request.headers.get("content-type") ?? "application/x-www-form-urlencoded", apikey: publicEnv().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 503, headers: { "retry-after": "60" } });
  }
  const data = (await res.json().catch(() => null)) as { confirmation_code?: unknown; error?: unknown } | null;
  if (res.ok && typeof data?.confirmation_code === "string" && /^[0-9a-f]{24}$/.test(data.confirmation_code)) {
    const code = data.confirmation_code;
    return NextResponse.json({ url: siteUrl(`/data-deletion/${code}`), confirmation_code: code });
  }
  // Função ainda não implantada (404 do gateway): "indisponível, tente depois" — nunca "pedido inválido".
  if (res.status === 404) return NextResponse.json({ error: "unavailable" }, { status: 503, headers: { "retry-after": "60" } });
  // Repassa só códigos e mensagens conhecidos (nada do corpo original).
  const status = [400, 405, 413, 503].includes(res.status) ? res.status : res.ok ? 502 : res.status >= 500 ? 502 : 400;
  const error = typeof data?.error === "string" && /^[a-z_]{1,40}$/.test(data.error) ? data.error : "failed";
  return NextResponse.json({ error }, { status });
}
