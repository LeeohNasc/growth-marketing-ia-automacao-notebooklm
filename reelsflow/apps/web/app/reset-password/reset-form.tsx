"use client";
import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/form";
import { useI18n } from "@/components/i18n-provider";
import { initialActionState } from "@/lib/action-state";
import { resetPasswordAction } from "./actions";

export function ResetForm() {
  const [state, action] = useActionState(resetPasswordAction, initialActionState);
  const { t } = useI18n();
  return (
    <form action={action} className="grid gap-4" noValidate>
      <FormMessage state={state} />
      <Field label={t.auth.newPassword} name="password" type="password" autoComplete="new-password" required hint={t.auth.passwordHint} error={state.fieldErrors?.password} />
      <Field label={t.auth.confirmPassword} name="confirm" type="password" autoComplete="new-password" required error={state.fieldErrors?.confirm} />
      <SubmitButton pendingText={t.auth.saving}>{t.auth.savePassword}</SubmitButton>
    </form>
  );
}
