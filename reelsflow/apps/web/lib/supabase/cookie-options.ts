import type { CookieOptionsWithName } from "@supabase/ssr";

/**
 * Opções dos cookies de sessão do Supabase, iguais no servidor, no proxy e no navegador.
 *
 * - `secure`: ligado sempre que o site é servido por HTTPS (NEXT_PUBLIC_SITE_URL com https://). O padrão do
 *   `@supabase/ssr` não marca `Secure`; sem a flag, o cookie poderia ir num pedido http:// (o HSTS mitigava, mas
 *   não no 1º acesso de um navegador sem a lista de pré-carga). Em desenvolvimento local (http://) fica desligado,
 *   senão o navegador recusaria o cookie e o login não funcionaria.
 * - `httpOnly` continua DESLIGADO de propósito: o cliente do navegador (`createBrowserClient`) lê a sessão pelo
 *   `document.cookie`. Proteção equivalente vem da CSP e do `sameSite: lax`.
 * - Demais valores = padrão da biblioteca (path "/", sameSite "lax", maxAge de 400 dias).
 */
export function authCookieOptions(siteUrl: string): CookieOptionsWithName {
  let secure = false;
  try {
    secure = new URL(siteUrl).protocol === "https:";
  } catch {
    secure = false;
  }
  return { path: "/", sameSite: "lax", secure };
}
