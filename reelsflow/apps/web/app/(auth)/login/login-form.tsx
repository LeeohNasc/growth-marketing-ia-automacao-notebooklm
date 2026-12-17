"use client";
import Link from "next/link";
import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/form";
import { useI18n } from "@/components/i18n-provider";
import { initialActionState } from "@/lib/action-state";
import { signInAction } from "../actions";

export function LoginForm({ next }: { next?: string }) {
  const [state, action] = useActionState(signInAction, initialActionState);
  const { t } = useI18n();
  return (
    <form action={action} className="grid gap-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="next" value={next ?? ""} />
      <Field
        label={t.auth.email}
        name="email"
        type="email"
        autoComplete="email"
        required
        defaultValue={state.values?.email}
        error={state.fieldErrors?.email}
      />
      <Field label={t.auth.password} name="password" type="password" autoComplete="current-password" required error={state.fieldErrors?.password} />
      <div className="-mt-2 text-right">
        <Link href="/forgot-password" className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          {t.auth.forgotLink}
        </Link>
      </div>
      <SubmitButton pendingText={t.auth.signingIn}>{t.common.signIn}</SubmitButton>
    </form>
  );
}
