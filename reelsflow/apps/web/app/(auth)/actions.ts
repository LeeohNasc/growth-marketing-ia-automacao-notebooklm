"use server";
import { redirect } from "next/navigation";
import { fieldErrors, forgotPasswordSchema, safeRedirectPath, signInSchema, signUpSchema } from "@reelsflow/domain";
import { formValues, type ActionState } from "@/lib/action-state";
import { checkAuthRate, rateLimitedMessage } from "@/lib/auth-rate-limit";
import { authError, translateFieldErrors } from "@/lib/i18n";
import { getT } from "@/lib/i18n/server";
import { siteUrl } from "@/lib/env";
import { isAuthUnavailable } from "@/lib/supabase/auth-timeout";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function signInAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t } = await getT();
  const values = formValues(formData, ["email"]);
  const parsed = signInSchema.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) return { fieldErrors: translateFieldErrors(fieldErrors(parsed.error), t), values };
  const rate = await checkAuthRate("login", parsed.data.email);
  if (!rate.allowed) return { message: rateLimitedMessage(rate.retryAfter, t), values };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { message: authError(t, error.code), values };

  redirect(safeRedirectPath(formData.get("next")?.toString(), "/w"));
}

export async function signUpAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t } = await getT();
  const values = formValues(formData, ["displayName", "email"]);
  const parsed = signUpSchema.safeParse({
    displayName: formData.get("displayName"),
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) return { fieldErrors: translateFieldErrors(fieldErrors(parsed.error), t), values };
  if (formData.get("terms") !== "on") {
    return { fieldErrors: { terms: t.auth.termsRequired }, values };
  }
  const rate = await checkAuthRate("signup");
  if (!rate.allowed) return { message: rateLimitedMessage(rate.retryAfter, t), values };

  // Beta fechada: o banco recusa cadastro sem convite (migration 52); aqui só damos a mensagem clara antes.
  // Revela apenas se o e-mail tem convite — aceito durante a beta (não revela se a conta existe).
  const admin = createAdminClient();
  if (admin) {
    const { data: allowed, error: gateError } = await (admin.rpc as unknown as (fn: string, args: object) => Promise<{ data: boolean | null; error: unknown }>)(
      "beta_signup_allowed",
      { p_email: parsed.data.email },
    );
    if (!gateError && allowed === false) return { message: t.auth.inviteOnly, values };
  }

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
  if (error) {
    if (!admin && /database error saving new user/i.test(error.message)) return { message: t.auth.inviteOnly, values };
    // Falha do SMTP do Auth: o usuário não é criado; dizer que o e-mail está indisponível (não "tente novamente" genérico).
    if (/error sending .*email/i.test(error.message)) return { message: t.auth.emailUnavailable, values };
    return { message: authError(t, error.code), values };
  }

  redirect(`/check-email?type=signup`);
}

export async function forgotPasswordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t } = await getT();
  const values = formValues(formData, ["email"]);
  const parsed = forgotPasswordSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) return { fieldErrors: translateFieldErrors(fieldErrors(parsed.error), t), values };
  // O limite vale igual exista ou não a conta: a resposta não revela cadastro.
  const rate = await checkAuthRate("forgot", parsed.data.email);
  if (!rate.allowed) return { message: rateLimitedMessage(rate.retryAfter, t), values };

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: siteUrl("/auth/confirm?next=/reset-password"),
  });
  if (error?.code === "over_email_send_rate_limit" || error?.code === "over_request_rate_limit") {
    return { message: authError(t, error.code), values };
  }
  // Mesma resposta exista ou não o e-mail.
  redirect(`/check-email?type=recovery`);
}

/* Mensagem única do reenvio (t.auth.resendGeneric): igual exista ou não um cadastro pendente com o e-mail (evita enumeração). */

export async function resendConfirmationAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t } = await getT();
  const values = formValues(formData, ["email"]);
  const parsed = forgotPasswordSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) return { fieldErrors: translateFieldErrors(fieldErrors(parsed.error), t), values };
  // Reenvio também passa pelo limite (bucket "resend"; igual exista ou não a conta).
  const rate = await checkAuthRate("resend", parsed.data.email);
  if (!rate.allowed) return { message: rateLimitedMessage(rate.retryAfter, t), values };

  const supabase = await createClient();
  const { error } = await supabase.auth.resend({
    type: "signup",
    email: parsed.data.email,
    options: { emailRedirectTo: siteUrl(`/auth/confirm?next=${encodeURIComponent("/onboarding")}`) },
  });
  // Exceções à mensagem genérica (nenhuma revela se o e-mail existe): limite de envio e Auth fora do ar.
  if (error?.code === "over_email_send_rate_limit" || error?.code === "over_request_rate_limit") {
    return { message: authError(t, error.code), values };
  }
  if (error && isAuthUnavailable(error)) {
    return { message: t.auth.emailUnavailable, values };
  }
  return { ok: true, message: t.auth.resendGeneric, values };
}
