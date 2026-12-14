import type { CookieOptionsWithName } from "@supabase/ssr";

/**
 * Opções dos cookies de sessão do Supabase, iguais no servidor, no proxy e no navegador.
 *
 * - `secure`: ligado quando o site é servido por HTTPS. O padrão do `@supabase/ssr` não marca `Secure`; sem a flag, o
 *   cookie poderia ir num pedido http:// (o HSTS mitigava, mas não no 1º acesso de um navegador sem a lista de
 *   pré-carga). Em desenvolvimento local (http://) fica desligado, senão o navegador recusaria o cookie e o login não
 *   funcionaria.
 *   Achado R7 (revisão do PR #35): antes dependia SÓ de NEXT_PUBLIC_SITE_URL; uma SITE_URL errada (http:// ou vazia)
 *   em produção desligava a flag sem aviso. Agora também liga em qualquer implantação da Vercel (VERCEL_ENV, no
 *   servidor) e em página servida por HTTPS (no navegador). Só fica desligado em http:// local.
 * - `httpOnly` continua DESLIGADO de propósito: o cliente do navegador (`createBrowserClient`) lê a sessão pelo
 *   `document.cookie`. Proteção equivalente vem da CSP e do `sameSite: lax`.
 * - Demais valores = padrão da biblioteca (path "/", sameSite "lax", maxAge de 400 dias).
 */
export function secureCookie(input: { siteUrl: string; vercelEnv?: string; pageProtocol?: string }): boolean {
  try {
    if (new URL(input.siteUrl).protocol === "https:") return true;
  } catch {
    /* SITE_URL vazia ou inválida: decide pelos demais sinais */
  }
  if (input.vercelEnv === "production" || input.vercelEnv === "preview") return true;
  return input.pageProtocol === "https:";
}

export function authCookieOptions(siteUrl: string): CookieOptionsWithName {
  const secure = secureCookie({
    siteUrl,
    vercelEnv: typeof process !== "undefined" ? process.env.VERCEL_ENV : undefined,
    pageProtocol: typeof window !== "undefined" ? window.location?.protocol : undefined,
  });
  return { path: "/", sameSite: "lax", secure };
}
