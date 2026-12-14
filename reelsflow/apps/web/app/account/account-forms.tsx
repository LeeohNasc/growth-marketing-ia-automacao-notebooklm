"use client";
import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/form";
import { TimezoneSelect } from "@/components/timezone-select";
import { initialActionState } from "@/lib/action-state";
import { formatPaidUntil, type PaidPeriod } from "@/lib/paid-period";
import { deleteAccountAction, updateProfileAction } from "./actions";

export function ProfileForm({ displayName, timezone }: { displayName: string; timezone: string }) {
  const [state, action] = useActionState(updateProfileAction, initialActionState);
  return (
    <form action={action} className="grid gap-4" noValidate>
      <FormMessage state={state} />
      <Field label="Nome" name="displayName" autoComplete="name" required defaultValue={state.values?.displayName ?? displayName} error={state.fieldErrors?.displayName} />
      <TimezoneSelect defaultValue={state.values?.timezone ?? timezone} error={state.fieldErrors?.timezone} />
      <SubmitButton className="justify-self-start" pendingText="Salvando…">
        Salvar perfil
      </SubmitButton>
    </form>
  );
}

export function DeleteAccountForm({ email, paidPeriods = [] }: { email: string; paidPeriods?: PaidPeriod[] }) {
  const [state, action] = useActionState(deleteAccountAction, initialActionState);
  const askAck = paidPeriods.length > 0 || Boolean(state.fieldErrors?.acknowledgePaidPeriod);
  const ackError = state.fieldErrors?.acknowledgePaidPeriod;
  return (
    <form action={action} className="grid gap-3" noValidate>
      <FormMessage state={state} />
      {paidPeriods.length > 0 && (
        <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm" data-periodo-pago>
          Assinatura cancelada com acesso pago até{" "}
          {paidPeriods.map((p) => `${formatPaidUntil(p.paidUntil)} (${p.name})`).join(", ")}. Ao excluir a conta agora,
          esse acesso termina na hora e não há reembolso automático do período restante. Não haverá novas cobranças.
        </p>
      )}
      <Field label={`Digite seu e-mail (${email}) para confirmar`} name="confirmEmail" type="email" autoComplete="off" error={state.fieldErrors?.confirmEmail} />
      {askAck && (
        <div className="grid gap-1">
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              name="acknowledgePaidPeriod"
              className="mt-0.5 size-4"
              aria-invalid={ackError ? true : undefined}
              aria-describedby={ackError ? "acknowledgePaidPeriod-error" : undefined}
            />
            <span>Entendo que perco o acesso pago restante e que não há reembolso automático.</span>
          </label>
          {ackError && (
            <p id="acknowledgePaidPeriod-error" className="text-sm text-destructive">
              {ackError}
            </p>
          )}
        </div>
      )}
      <SubmitButton variant="destructive" className="justify-self-start" pendingText="Excluindo…">
        Excluir minha conta
      </SubmitButton>
    </form>
  );
}
