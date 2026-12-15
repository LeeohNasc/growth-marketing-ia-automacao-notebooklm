"use client";
import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/form";
import { useI18n } from "@/components/i18n-provider";
import { initialActionState } from "@/lib/action-state";
import { signUpAction } from "../actions";

export function SignUpForm({ next }: { next?: string }) {
  const [state, action] = useActionState(signUpAction, initialActionState);
  const { t, locale } = useI18n();
  return (
    <form action={action} className="grid gap-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="next" value={next ?? ""} />
      <Field label={t.auth.name} name="displayName" autoComplete="name" required defaultValue={state.values?.displayName} error={state.fieldErrors?.displayName} />
      <Field label={t.auth.email} name="email" type="email" autoComplete="email" required defaultValue={state.values?.email} error={state.fieldErrors?.email} />
      <Field
        label={t.auth.password}
        name="password"
        type="password"
        autoComplete="new-password"
        required
        hint={t.auth.passwordHint}
        error={state.fieldErrors?.password}
      />
      <div className="grid gap-1">
        <label className="flex items-start gap-2 text-sm text-muted-foreground">
          <input type="checkbox" name="terms" className="mt-0.5 size-4 accent-[var(--primary)]" aria-invalid={state.fieldErrors?.terms ? true : undefined} />
          <span>
            {t.auth.acceptA}{" "}
            <a href="/terms" target="_blank" className="underline" hrefLang="pt-BR">
              {t.auth.acceptTerms}
            </a>{" "}
            {t.auth.acceptAnd}{" "}
            <a href="/privacy" target="_blank" className="underline" hrefLang="pt-BR">
              {t.auth.acceptPrivacy}
            </a>
            .{locale !== "pt-BR" && <> {t.auth.legalPtOnly}</>}
          </span>
        </label>
        {state.fieldErrors?.terms && <p className="text-xs text-destructive">{state.fieldErrors.terms}</p>}
      </div>
      <SubmitButton pendingText={t.auth.creatingAccount}>{t.common.signUp}</SubmitButton>
    </form>
  );
}
