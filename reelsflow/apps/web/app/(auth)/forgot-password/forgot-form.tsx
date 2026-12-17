"use client";
import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/form";
import { useI18n } from "@/components/i18n-provider";
import { initialActionState } from "@/lib/action-state";
import { forgotPasswordAction } from "../actions";

export function ForgotForm() {
  const [state, action] = useActionState(forgotPasswordAction, initialActionState);
  const { t } = useI18n();
  return (
    <form action={action} className="grid gap-4" noValidate>
      <FormMessage state={state} />
      <Field label={t.auth.email} name="email" type="email" autoComplete="email" required defaultValue={state.values?.email} error={state.fieldErrors?.email} />
      <SubmitButton pendingText={t.auth.sending}>{t.auth.forgotSubmit}</SubmitButton>
    </form>
  );
}
