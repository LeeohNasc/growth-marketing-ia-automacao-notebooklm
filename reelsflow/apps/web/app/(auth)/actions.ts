"use server";
import { redirect } from "next/navigation";
import { fieldErrors, forgotPasswordSchema, safeRedirectPath, signInSchema, signUpSchema } from "@reelsflow/domain";
import { formValues, type ActionState } from "@/lib/action-state";
import { authErrorMessage } from "@/lib/auth-errors";
import { checkAuthRate, rateLimitedMessage } from "@/lib/auth-rate-limit";
import { siteUrl } from "@/lib/env";
import { isAuthUnavailable } from "@/lib/supabase/auth-timeout";
import { createClient } from "@/lib/supabase/server";

export async function signInAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const values = formValues(formData, ["email"]);
  const parsed = signInSchema.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error), values };
  const rate = await checkAuthRate("login", parsed.data.email);
  if (!rate.allowed) return { message: rateLimitedMessage(rate.retryAfter), values };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { message: authErrorMessage(error.code), values };

  redirect(safeRedirectPath(formData.get("next")?.toString(), "/w"));
}

export async function signUpAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const values = formValues(formData, ["displayName", "email"]);
  const parsed = signUpSchema.safeParse({
    displayName: formData.get("displayName"),
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error), values };
  if (formData.get("terms") !== "on") {
    return { fieldErrors: { terms: "É necessário aceitar os termos para continuar." }, values };
  }
  const rate = await checkAuthRate("signup");
  if (!rate.allowed) return { message: rateLimitedMessage(rate.retryAfter), values };

  const supabase = await createClient();
  const { error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: { display_name: parsed.data.displayName },
      emailRedirectTo: siteUrl(`/auth/confirm?next=${encodeURIComponent(safeRedirectPath(formData.get("next")?.toString(), "/onboarding"))}`),
    },
  });
  // E-mail já cadastrado não gera erro (o Supabase responde igual) — evita enumeração.
  if (error) return { message: authErrorMessage(error.code), values };

  redirect(`/check-email?type=signup`);
}

export async function forgotPasswordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const values = formValues(formData, ["email"]);
  const parsed = forgotPasswordSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error), values };
  // O limite vale igual exista ou não a conta: a resposta não revela cadastro.
  const rate = await checkAuthRate("forgot", parsed.data.email);
  if (!rate.allowed) return { message: rateLimitedMessage(rate.retryAfter), values };

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: siteUrl("/auth/confirm?next=/reset-password"),
  });
  if (error?.code === "over_email_send_rate_limit" || error?.code === "over_request_rate_limit") {
    return { message: authErrorMessage(error.code), values };
  }
  // Mesma resposta exista ou não o e-mail.
  redirect(`/check-email?type=recovery`);
}

/** Mensagem única do reenvio: igual exista ou não um cadastro pendente com o e-mail (evita enumeração). */
const RESEND_GENERIC_MESSAGE =
  "Se houver um cadastro aguardando confirmação com esse e-mail, enviamos um novo link. Pode levar alguns minutos; confira também o spam.";

export async function resendConfirmationAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const values = formValues(formData, ["email"]);
  const parsed = forgotPasswordSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error), values };
  // Integração #12 × #18: o reenvio também passa pelo limite (bucket "resend"; igual exista ou não a conta).
  const rate = await checkAuthRate("resend", parsed.data.email);
  if (!rate.allowed) return { message: rateLimitedMessage(rate.retryAfter), values };

  const supabase = await createClient();
  const { error } = await supabase.auth.resend({
    type: "signup",
    email: parsed.data.email,
    options: { emailRedirectTo: siteUrl(`/auth/confirm?next=${encodeURIComponent("/onboarding")}`) },
  });
  // Exceções à mensagem genérica (nenhuma revela se o e-mail existe): limite de envio e Auth fora do ar.
  if (error?.code === "over_email_send_rate_limit" || error?.code === "over_request_rate_limit") {
    return { message: authErrorMessage(error.code), values };
  }
  if (error && isAuthUnavailable(error)) {
    return { message: "O envio de e-mails está indisponível agora. Tente de novo em alguns minutos.", values };
  }
  return { ok: true, message: RESEND_GENERIC_MESSAGE, values };
}
