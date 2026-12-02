"use client";
import { useActionState, useEffect, useState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/form";
import { initialActionState } from "@/lib/action-state";
import { resendConfirmationAction } from "../actions";

/** Espera entre reenvios na mesma página (o Auth também limita no servidor). */
const COOLDOWN_SECONDS = 60;

export function ResendConfirmationForm() {
  const [state, action] = useActionState(resendConfirmationAction, initialActionState);
  const [left, setLeft] = useState(0);
  // Nova resposta da ação: inicia a espera só quando o pedido foi aceito (ajuste durante a renderização,
  // padrão recomendado pelo React em vez de setState síncrono num efeito).
  const [seen, setSeen] = useState(state);
  if (state !== seen) {
    setSeen(state);
    if (state.ok) setLeft(COOLDOWN_SECONDS);
  }
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);

  return (
    <form action={action} className="grid gap-3 text-left" noValidate aria-label="Reenviar e-mail de confirmação">
      <FormMessage state={state} />
      <Field label="E-mail do cadastro" name="email" type="email" autoComplete="email" required defaultValue={state.values?.email} error={state.fieldErrors?.email} />
      <SubmitButton pendingText="Enviando…" variant="outline" disabled={left > 0} aria-describedby={left > 0 ? "resend-wait" : undefined}>
        Reenviar e-mail de confirmação
      </SubmitButton>
      {left > 0 && (
        <p id="resend-wait" className="text-sm text-muted-foreground" aria-live="polite">
          Você pode pedir outro em {left} s.
        </p>
      )}
    </form>
  );
}
