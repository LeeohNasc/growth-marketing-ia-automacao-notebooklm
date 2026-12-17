"use client";
import * as React from "react";
import { AlertTriangle, Gauge } from "lucide-react";
import { cn } from "@/lib/utils";
import { Label } from "@/components/ui/label";
import type { AiUsage } from "./client";

/** Peças visuais compartilhadas pelas telas de IA (mesmo visual dos formulários do app). */

export function Field({ id, label, children, hint }: { id: string; label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

const control =
  "w-full min-w-0 rounded-md border border-input bg-transparent px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";

export function Select({ className, ...props }: React.ComponentProps<"select">) {
  return <select className={cn(control, "h-10 bg-card", className)} {...props} />;
}

export function TextInput({ className, ...props }: React.ComponentProps<"input">) {
  return <input className={cn(control, "h-10", className)} {...props} />;
}

export function TextArea({ className, ...props }: React.ComponentProps<"textarea">) {
  return <textarea className={cn(control, "py-2 leading-relaxed", className)} {...props} />;
}

export function AiError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      {message}
    </p>
  );
}

/** Indicador de limite do Beta: uso de hoje (pessoa) e do mês (workspace). */
export function AiUsageBadge({ usage }: { usage: AiUsage | null }) {
  if (!usage?.ok || usage.user_day_limit == null) return null;
  const left = Math.max(0, usage.user_day_limit - (usage.user_day_used ?? 0));
  return (
    <p className={cn("inline-flex items-center gap-1.5 text-xs", left === 0 ? "text-destructive" : "text-muted-foreground")} aria-live="polite">
      <Gauge className="size-3.5" aria-hidden />
      Beta: {left} de {usage.user_day_limit} usos hoje
      {usage.workspace_month_limit != null && (
        <span className="hidden sm:inline"> · workspace {usage.workspace_month_used ?? 0}/{usage.workspace_month_limit} no mês</span>
      )}
    </p>
  );
}

export function AiNotice() {
  return <p className="text-xs text-muted-foreground">Sugestões geradas por IA: revise antes de usar. Nada é publicado ou agendado sem a sua confirmação.</p>;
}

export function AiUnavailable({ usage }: { usage: AiUsage | null }) {
  if (!usage) return null;
  if (usage.ok && usage.configured === false) return <AiError message="A IA ainda não está configurada neste ambiente." />;
  if (usage.ok && usage.enabled === false) return <AiError message="A IA está desligada neste workspace." />;
  if (usage.ok && usage.can_use === false) return <AiError message="Seu papel neste workspace não permite usar a IA (é preciso ser editor ou administrador)." />;
  return null;
}

export const aiReady = (usage: AiUsage | null) => Boolean(usage?.ok && usage.configured !== false && usage.enabled !== false && usage.can_use !== false);
