"use server";
import { cookies } from "next/headers";
import { siteUrl } from "@/lib/env";
import { secureCookie } from "@/lib/supabase/cookie-options";
import { isLocale, LOCALE_COOKIE } from "./config";

/** Grava o idioma escolhido (1 ano). Valor fora da lista é ignorado: o cookie só aceita pt-BR, en ou es. */
export async function setLocaleAction(locale: string): Promise<void> {
  if (!isLocale(locale)) return;
  (await cookies()).set(LOCALE_COOKIE, locale, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    // Mesma regra dos cookies de sessão: Secure em HTTPS e em qualquer implantação da Vercel; desligado só em http:// local.
    secure: secureCookie({ siteUrl: siteUrl(), vercelEnv: process.env.VERCEL_ENV }),
  });
}
