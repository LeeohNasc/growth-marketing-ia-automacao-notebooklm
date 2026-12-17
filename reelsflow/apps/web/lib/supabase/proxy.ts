import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { publicEnv } from "@/lib/env";
import { authTimeoutFetch, isAuthUnavailable } from "@/lib/supabase/auth-timeout";
import { authCookieOptions } from "@/lib/supabase/cookie-options";

const PROTECTED_PREFIXES = ["/w", "/onboarding", "/account", "/reset-password"];
const GUEST_ONLY = ["/login", "/signup", "/forgot-password"];

function matches(path: string, prefixes: string[]) {
  return prefixes.some((p) => path === p || path.startsWith(`${p}/`));
}

/** Renova a sessão (cookies) e aplica redirecionamentos de acesso. */
export async function updateSession(request: NextRequest) {
  // Página de "login indisponível": não consulta o Auth de novo (seria mais uma espera de até 5 s).
  if (request.nextUrl.pathname === "/auth/indisponivel") return NextResponse.next({ request });
  const env = publicEnv();
  // Caminho pedido, para as páginas poderem oferecer "tentar novamente" no mesmo lugar (só uso interno;
  // qualquer valor vindo do cliente é sobrescrito aqui).
  request.headers.set("x-rf-path", request.nextUrl.pathname + request.nextUrl.search);
  let response = NextResponse.next({ request });

  const supabase = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    global: { fetch: authTimeoutFetch() },
    cookieOptions: authCookieOptions(env.NEXT_PUBLIC_SITE_URL),
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        for (const [k, v] of Object.entries(headers ?? {})) response.headers.set(k, v);
      },
    },
  });

  // Não inserir código entre a criação do cliente e getClaims(): é aqui que a
  // sessão é validada/renovada.
  const { data, error } = await supabase.auth.getClaims();
  const isAuthenticated = Boolean(data?.claims?.sub);
  const path = request.nextUrl.pathname;
  // O Auth não respondeu (rede, limite de tempo, 5xx) numa página protegida: NÃO libera e NÃO desloga.
  // Leva para "tente de novo" em vez de /login (que daria a impressão de sessão perdida).
  const authDown = !isAuthenticated && Boolean(error) && isAuthUnavailable(error) && request.cookies.getAll().some((c) => c.name.startsWith("sb-"));

  const redirectTo = (target: string) => {
    const url = request.nextUrl.clone();
    url.pathname = target;
    url.search = "";
    if (target === "/login" && path !== "/") url.searchParams.set("next", path + request.nextUrl.search);
    const r = NextResponse.redirect(url);
    for (const c of response.cookies.getAll()) r.cookies.set(c);
    return r;
  };

  if (authDown && matches(path, PROTECTED_PREFIXES)) {
    const url = request.nextUrl.clone();
    url.pathname = "/auth/indisponivel";
    url.search = "";
    url.searchParams.set("next", path + request.nextUrl.search);
    return NextResponse.redirect(url);
  }
  if (!isAuthenticated && matches(path, PROTECTED_PREFIXES)) return redirectTo("/login");
  if (isAuthenticated && matches(path, GUEST_ONLY)) return redirectTo("/w");
  return response;
}
