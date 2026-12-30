"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2 } from "lucide-react";
import { GOAL_HINT, GOAL_LABEL, USER_GOALS, type UserGoal } from "@reelsflow/domain";
import { Button } from "@/components/ui/button";
import { saveGoalsAction } from "@/lib/experience/goals-actions";
import { cn } from "@/lib/utils";

/** Escolha (opcional) de um ou mais objetivos. Mesma peça no Início, no diálogo "Personalizar" e em Minha conta. */
export function GoalsPicker({ initial, allowDismiss = false, onDone, compact = false }: { initial: UserGoal[]; allowDismiss?: boolean; onDone?: () => void; compact?: boolean }) {
  const router = useRouter();
  const [sel, setSel] = useState<UserGoal[]>(initial);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toggle = (g: UserGoal) => setSel((s) => (s.includes(g) ? s.filter((x) => x !== g) : [...s, g]));
  const send = (mode: "save" | "dismiss") =>
    start(async () => {
      const r = await saveGoalsAction(sel, mode);
      if (!r.ok) return setMsg(r.message ?? "Não foi possível salvar.");
      setMsg(mode === "save" ? (sel.length ? "Pronto: atalhos ajustados." : "Pronto: atalhos padrão.") : null);
      router.refresh();
      onDone?.();
    });
  return (
    <div className="grid gap-3" data-testid="goals-picker">
      <ul className={cn("grid gap-2", compact ? "sm:grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-4")} aria-label="Objetivos de uso">
        {USER_GOALS.map((g) => {
          const on = sel.includes(g);
          return (
            <li key={g}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => toggle(g)}
                disabled={pending}
                className={cn(
                  "flex min-h-14 w-full items-start gap-2 rounded-xl border p-2.5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  on && "border-primary bg-primary-soft/60",
                )}
                data-testid={`goal-${g}`}
              >
                <span className={cn("mt-0.5 grid size-4 shrink-0 place-items-center rounded border", on ? "border-primary bg-primary text-primary-foreground" : "border-border-strong")} aria-hidden>
                  {on && <Check className="size-3" />}
                </span>
                <span className="grid min-w-0">
                  <span className="text-sm font-medium">{GOAL_LABEL[g]}</span>
                  <span className="text-xs text-muted-foreground">{GOAL_HINT[g]}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={() => send("save")} disabled={pending} data-testid="goals-save">
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {sel.length ? `Salvar (${sel.length})` : "Salvar sem objetivo"}
        </Button>
        {allowDismiss && (
          <Button type="button" variant="ghost" onClick={() => send("dismiss")} disabled={pending} data-testid="goals-dismiss">
            Agora não
          </Button>
        )}
        <span className="text-xs text-muted-foreground" role="status">
          {msg ?? "Opcional. Só muda a ordem dos atalhos; todas as ferramentas continuam no menu."}
        </span>
      </div>
    </div>
  );
}
