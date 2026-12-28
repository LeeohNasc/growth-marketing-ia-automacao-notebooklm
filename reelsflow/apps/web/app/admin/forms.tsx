"use client";

import { useActionState, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import type { ActionResult } from "./actions";
import { alertLevelsAction, fixedCostAddAction, fixedCostEndAction, holdCreateAction, holdReleaseAction, triageAction } from "./actions";
import { PRIORITY_LABEL, TRIAGE_LABEL, VENDOR_LABEL, type Priority, type TriageStatus } from "./v3";

type Act = (prev: ActionResult | null, f: FormData) => Promise<ActionResult>;

/**
 * Formulário de ação administrativa. Se o banco pedir segundo fator recente (ações sensíveis), mostra o campo do
 * código do autenticador; depois de verificado, reenvia o mesmo formulário. Nada é decidido aqui: o banco revalida tudo.
 */
function ActionForm({ action, label, danger, children, className }: { action: Act; label: string; danger?: boolean; children: React.ReactNode; className?: string }) {
  const form = useRef<HTMLFormElement>(null);
  const [state, run, pending] = useActionState(async (prev: ActionResult | null, f: FormData) => {
    const r = await action(prev, f);
    if (r.ok) form.current?.reset();
    return r;
  }, null);
  const [code, setCode] = useState("");
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  // resultado já tratado (o pedido de código some assim que o código é aceito e o envio é refeito)
  const [handled, setHandled] = useState<ActionResult | null>(null);
  const shown = state === handled ? null : state;

  async function verify() {
    setVerifying(true);
    setMfaError(null);
    const db = createClient();
    const { data } = await db.auth.mfa.listFactors();
    const factor = data?.totp[0];
    const res = factor ? await db.auth.mfa.challengeAndVerify({ factorId: factor.id, code }) : { error: { message: "sem fator" } };
    setVerifying(false);
    setCode("");
    if (res.error) return setMfaError("Código inválido ou expirado.");
    setHandled(state);
    form.current?.requestSubmit();
  }

  return (
    <div className={className}>
      <form ref={form} action={run} className="grid gap-2.5">
        {children}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm" variant={danger ? "destructive" : "default"} disabled={pending}>
            {pending ? "Enviando…" : label}
          </Button>
          {shown?.ok && (
            <span role="status" className="text-xs text-success">
              Feito e registrado na auditoria.
            </span>
          )}
          {shown && !shown.ok && !shown.reauth && (
            <span role="alert" className="text-xs text-destructive">
              {shown.error}
            </span>
          )}
        </div>
      </form>
      {shown && !shown.ok && shown.reauth && (
        <div className="mt-2.5 grid gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3">
          <p className="flex items-center gap-1.5 text-xs">
            <ShieldCheck className="size-4 text-warning" aria-hidden /> Ação sensível: confirme o código atual do aplicativo autenticador.
          </p>
          <div className="flex flex-wrap gap-2">
            <Input
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="000000"
              aria-label="Código de 6 números"
              className="h-9 w-32"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            />
            <Button type="button" size="sm" disabled={verifying || code.length !== 6} onClick={verify}>
              {verifying ? "Verificando…" : "Confirmar e continuar"}
            </Button>
          </div>
          {mfaError && (
            <p role="alert" className="text-xs text-destructive">
              {mfaError}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

const Field = ({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) => (
  <label className="grid gap-1 text-xs text-muted-foreground">
    {label}
    {children}
    {hint && <span className="text-[11px]">{hint}</span>}
  </label>
);
const Justification = ({ min = 15 }: { min?: number }) => (
  <Field label="Justificativa (obrigatória, fica registrada)" hint={`Mínimo de ${min} caracteres. Não escreva senhas, tokens ou dados pessoais.`}>
    <Textarea name="justification" required minLength={min} maxLength={1000} className="min-h-14" />
  </Field>
);
const Confirm = ({ word }: { word: string }) => (
  <Field label={`Digite ${word} para confirmar`}>
    <Input name="confirm" required autoComplete="off" pattern={word} className="h-9 w-40" />
  </Field>
);

export type HoldTargets = { workspaces: { id: string; name: string; accounts: { id: string; platform: string; paused: boolean }[] }[] };

/** Pausa de emergência: workspace, conta ou integração inteira. Só PAUSA o envio automático; nunca publica nem apaga. */
export function HoldCreateForm({ targets, platformLabel }: { targets: HoldTargets; platformLabel: Record<string, string> }) {
  const [scope, setScope] = useState<"workspace" | "account" | "provider">("workspace");
  const accounts = targets.workspaces.flatMap((w) => w.accounts.map((a) => ({ ...a, ws: w.name })));
  return (
    <ActionForm action={holdCreateAction} label="Pausar envios" danger>
      <div className="grid gap-2.5 sm:grid-cols-2">
        <Field label="Alcance">
          <NativeSelect name="scope" value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
            <option value="workspace">Workspace (toda a fila)</option>
            <option value="account">Conta social</option>
            <option value="provider">Integração inteira</option>
          </NativeSelect>
        </Field>
        <Field label="Alvo">
          <NativeSelect name="target" required key={scope} defaultValue="">
            <option value="" disabled>
              Escolha…
            </option>
            {scope === "workspace" && targets.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            {scope === "account" &&
              accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {platformLabel[a.platform] ?? a.platform} · {a.ws}
                  {a.paused ? " (já pausada)" : ""}
                </option>
              ))}
            {scope === "provider" && (
              <>
                <option value="zernio">Zernio (todas as contas conectadas por ela)</option>
                <option value="native">Conexão direta (todas as contas nativas)</option>
              </>
            )}
          </NativeSelect>
        </Field>
      </div>
      <Justification />
      <Confirm word="PAUSAR" />
    </ActionForm>
  );
}

export function HoldReleaseForm({ id }: { id: string }) {
  return (
    <details className="group">
      <summary className="cursor-pointer text-xs text-primary-on-tint hover:underline">Retomar envios…</summary>
      <ActionForm action={holdReleaseAction} label="Retomar" className="mt-2">
        <input type="hidden" name="id" value={id} />
        <p className="text-xs text-muted-foreground">
          Restaura só o que esta pausa pausou. Publicações que passaram do horário vão para revisão do cliente (não saem em rajada).
        </p>
        <Justification />
        <Confirm word="RETOMAR" />
      </ActionForm>
    </details>
  );
}

/** Classificação do feedback. O texto do cliente nunca é alterado. */
export function TriageForm({ source, id, status, priority }: { source: "rating" | "support" | "nps"; id: string; status: TriageStatus; priority: Priority }) {
  return (
    <ActionForm action={triageAction} label="Salvar">
      <input type="hidden" name="source" value={source} />
      <input type="hidden" name="id" value={id} />
      <div className="grid gap-2 sm:grid-cols-[1fr_8rem]">
        <NativeSelect name="status" defaultValue={status} aria-label="Situação">
          {Object.entries(TRIAGE_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect name="priority" defaultValue={priority} aria-label="Prioridade">
          {Object.entries(PRIORITY_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </NativeSelect>
      </div>
      <Input name="note" maxLength={1000} placeholder="Nota interna (opcional)" aria-label="Nota interna" className="h-9" />
    </ActionForm>
  );
}

export function AlertLevelsForm({ levels }: { levels: [number, number, number] }) {
  return (
    <ActionForm action={alertLevelsAction} label="Salvar limites">
      <div className="grid grid-cols-3 gap-2">
        {(["l1", "l2", "l3"] as const).map((k, i) => (
          <Field key={k} label={["Atenção", "Alerta", "Crítico"][i]!}>
            <Input name={k} type="number" min={1} max={100} required defaultValue={levels[i]} className="h-9" />
          </Field>
        ))}
      </div>
      <Justification min={5} />
    </ActionForm>
  );
}

export function FixedCostForm() {
  return (
    <ActionForm action={fixedCostAddAction} label="Registrar custo">
      <div className="grid gap-2.5 sm:grid-cols-2">
        <Field label="Fornecedor">
          <NativeSelect name="vendor" required defaultValue="">
            <option value="" disabled>
              Escolha…
            </option>
            {Object.entries(VENDOR_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Descrição">
          <Input name="description" required minLength={2} maxLength={120} className="h-9" placeholder="Ex.: plano mensal" />
        </Field>
        <Field label="Valor mensal">
          <Input name="amount" required inputMode="decimal" className="h-9" placeholder="0,00" />
        </Field>
        <Field label="Moeda">
          <NativeSelect name="currency" defaultValue="usd">
            <option value="usd">Dólar (USD)</option>
            <option value="brl">Real (BRL)</option>
          </NativeSelect>
        </Field>
        <Field label="Origem do valor">
          <NativeSelect name="confirmed" defaultValue="0">
            <option value="1">Confirmado (fatura ou contrato)</option>
            <option value="0">Estimativa</option>
          </NativeSelect>
        </Field>
        <Field label="Referência (opcional)">
          <Input name="source" maxLength={200} className="h-9" placeholder="Ex.: fatura de dezembro" />
        </Field>
      </div>
      <Justification min={5} />
    </ActionForm>
  );
}

export function FixedCostEndForm({ id }: { id: string }) {
  return (
    <details>
      <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">Encerrar…</summary>
      <ActionForm action={fixedCostEndAction} label="Encerrar custo" className="mt-2">
        <input type="hidden" name="id" value={id} />
        <Justification min={5} />
      </ActionForm>
    </details>
  );
}
