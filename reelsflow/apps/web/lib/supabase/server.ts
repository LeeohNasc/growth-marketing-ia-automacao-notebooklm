import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies, headers } from "next/headers";
import type { Database } from "@/lib/database.types";
import { publicEnv } from "@/lib/env";
import { authTimeoutFetch } from "@/lib/supabase/auth-timeout";
import { authCookieOptions } from "@/lib/supabase/cookie-options";

/** Cliente para Server Components, Server Actions e Route Handlers (age como o usuário; RLS se aplica). */
export async function createClient() {
  const env = publicEnv();
  const cookieStore = await cookies();
  // IP do visitante para os limites por IP do próprio Supabase Auth. Só tem efeito com "IP Address Forwarding"
  // ligado no projeto (Authentication → Rate Limits); sem isso o Auth ignora o cabeçalho e usa o IP do servidor.
  const ip = await visitorIp();
  return createServerClient<Database>(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    global: { fetch: authTimeoutFetch(), ...(ip ? { headers: { "sb-forwarded-for": ip } } : {}) },
    cookieOptions: authCookieOptions(env.NEXT_PUBLIC_SITE_URL),
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {
          // Chamado a partir de Server Component (cookies somente leitura):
          // o proxy.ts já renova a sessão a cada navegação.
        }
      },
    },
  });
}

/** IP público do visitante. Na Vercel a borda sobrescreve `x-forwarded-for` (o 1º valor é o cliente). */
export async function visitorIp(): Promise<string | null> {
  try {
    const h = await headers();
    const raw = (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "").trim();
    return /^[0-9a-fA-F:.]{3,45}$/.test(raw) ? raw : null;
  } catch {
    return null; // fora de uma requisição (ex.: build)
  }
}
