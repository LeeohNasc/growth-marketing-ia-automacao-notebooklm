"use client";
import { AlertTriangle, CheckCircle2, Loader2, ShieldAlert, XCircle } from "lucide-react";
import { useState } from "react";
import { CONFIRM_PHRASE } from "@reelsflow/domain";
import { cn } from "@/lib/utils";

export type PreparedActionView = {
  id: string;
  hash: string;
  kind: string;
  level: "B" | "C";
  expires_at: string;
  summary: { title: string; lines: string[]; changes?: { label: string; before?: string; after?: string }[]; warnings?: string[] };
};
type Outcome = { ok: boolean; message: string; verified?: boolean; details?: string[]; link?: string };
type State = { phase: "idle" } | { phase: "running" } | { phase: "done"; outcome: Outcome } | { phase: "error"; message: string } | { phase: "cancelled" };

/**
 * Cartão de confirmação: mostra exatamente o que vai mudar. Nível B = botão Confirmar; nível C = digitar CONFIRMAR.
 * O resultado exibido é o que o servidor verificou no banco depois de executar (nunca o que o modelo disse).
 */
export function ActionCard({ action, slug, onNavigate }: { action: PreparedActionView; slug: string; onNavigate: (href: string) => void }) {
  const [state, setState] = useState<State>({ phase: "idle" });
  const [phrase, setPhrase] = useState("");
  const [expired] = useState(() => Date.parse(action.expires_at) < Date.now());
  const needsPhrase = action.level === "C";
  const ready = !needsPhrase || phrase.trim().toUpperCase() === CONFIRM_PHRASE;

  const call = async (op: "confirm" | "cancel") => {
    setState({ phase: "running" });
    try {
      const res = await fetch(`/api/assistant/actions/${action.id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(op === "confirm" ? { op, hash: action.hash, confirmText: needsPhrase ? phrase.trim().toUpperCase() : null } : { op }),
      });
      const body = (await res.json()) as { ok: boolean; message?: string; result?: Outcome; status?: string };
      if (op === "cancel") return setState(body.ok ? { phase: "cancelled" } : { phase: "error", message: body.message ?? "Não foi possível cancelar (talvez já tenha sido executada)." });
      if (body.result) return setState({ phase: "done", outcome: body.result });
      setState({ phase: "error", message: body.message ?? "Não foi possível executar." });
    } catch {
      setState({ phase: "error", message: "Sem conexão. Nada foi confirmado; tente de novo (não duplica)." });
    }
  };

  const s = action.summary;
  return (
    <div className="w-full rounded-xl border bg-card p-3 text-sm shadow-sm" data-testid="assistant-action" data-level={action.level}>
      <div className="mb-1.5 flex items-start gap-2">
        {action.level === "C" ? <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />}
        <div className="min-w-0">
          <p className="font-medium">{s.title}</p>
          <p className="text-[11px] text-muted-foreground">
            {action.level === "C" ? "Confirmação reforçada (efeito real)" : "Precisa da sua confirmação"} · nada foi feito ainda
          </p>
        </div>
      </div>
      <ul className="mb-2 space-y-0.5 text-xs text-muted-foreground">
        {s.lines.map((l, i) => (
          <li key={i}>{l}</li>
        ))}
      </ul>
      {!!s.changes?.length && (
        <ul className="mb-2 max-h-40 space-y-1 overflow-y-auto rounded-lg bg-muted/60 p-2 text-xs">
          {s.changes.map((c, i) => (
            <li key={i} className="break-words">
              <span className="font-medium">{c.label}:</span> {c.before && <span className="text-muted-foreground line-through">{c.before}</span>}
              {c.before && c.after && " → "}
              {c.after}
            </li>
          ))}
        </ul>
      )}
      {!!s.warnings?.length && (
        <ul className="mb-2 space-y-0.5 text-xs text-amber-700 dark:text-amber-400">
          {s.warnings.map((w, i) => (
            <li key={i}>⚠ {w}</li>
          ))}
        </ul>
      )}

      {state.phase === "done" && (
        <div className={cn("rounded-lg px-2 py-1.5 text-xs", state.outcome.ok ? "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300" : "bg-destructive/10 text-destructive")} role="status">
          <p className="flex items-start gap-1.5">
            {state.outcome.ok ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" aria-hidden /> : <XCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />}
            {state.outcome.message}
          </p>
          {state.outcome.details?.map((d, i) => (
            <p key={i} className="mt-0.5 pl-5">
              {d}
            </p>
          ))}
          {state.outcome.link?.startsWith(`/w/${slug}/`) && (
            <button type="button" className="mt-1 pl-5 font-medium underline" onClick={() => onNavigate(state.outcome.link!)}>
              Ver na tela
            </button>
          )}
        </div>
      )}
      {state.phase === "cancelled" && <p className="text-xs text-muted-foreground">Cancelada. Nada foi alterado.</p>}
      {state.phase === "error" && (
        <p className="mb-2 text-xs text-destructive" role="alert">
          {state.message}
        </p>
      )}

      {(state.phase === "idle" || state.phase === "error" || state.phase === "running") &&
        (expired ? (
          <p className="text-xs text-muted-foreground">Proposta expirada. Peça de novo ao assistente.</p>
        ) : (
          <div className="space-y-2">
            {needsPhrase && (
              <label className="block text-xs">
                Digite <strong>{CONFIRM_PHRASE}</strong> para executar
                <input
                  value={phrase}
                  onChange={(e) => setPhrase(e.target.value.slice(0, 20))}
                  autoComplete="off"
                  spellCheck={false}
                  className="mt-1 block w-full rounded-md border bg-background px-2 py-1 text-sm uppercase focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={`Digite ${CONFIRM_PHRASE} para executar`}
                />
              </label>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                disabled={!ready || state.phase === "running"}
                onClick={() => call("confirm")}
                className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50"
              >
                {state.phase === "running" && <Loader2 className="size-3 animate-spin" aria-hidden />}
                Confirmar
              </button>
              <button
                type="button"
                disabled={state.phase === "running"}
                onClick={() => call("cancel")}
                className="rounded-md border px-3 py-1.5 text-xs hover:bg-accent disabled:opacity-50"
              >
                Cancelar
              </button>
            </div>
          </div>
        ))}
    </div>
  );
}
