import { NextResponse, type NextRequest } from "next/server";
import { safeNext } from "@/lib/supabase/auth-timeout";

/**
 * Página mostrada quando o serviço de login não respondeu a tempo. Não desloga ninguém e não libera
 * nada: só explica e oferece tentar de novo (no caminho de origem, se for interno).
 */
export function GET(request: NextRequest) {
  const next = safeNext(request.nextUrl.searchParams.get("next"));
  const href = next.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const html =
    `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="robots" content="noindex"><title>Login temporariamente indisponível</title></head>` +
    `<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;line-height:1.5">` +
    `<h1 style="font-size:1.25rem">Não conseguimos confirmar seu acesso agora</h1>` +
    `<p>O serviço de login demorou para responder. Por segurança, nenhuma página protegida é aberta sem essa confirmação.</p>` +
    `<p>Seus dados e publicações agendadas não foram afetados.</p>` +
    `<p><a href="${href}" style="display:inline-block;padding:.5rem 1rem;border-radius:.375rem;background:#D92332;color:#fff;text-decoration:none">Tentar novamente</a></p>` +
    `</body></html>`;
  return new NextResponse(html, {
    status: 503,
    headers: { "content-type": "text/html; charset=utf-8", "retry-after": "10", "cache-control": "no-store" },
  });
}
