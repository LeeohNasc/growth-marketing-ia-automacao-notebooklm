import * as React from "react";
import Link from "next/link";
import { Check, Layers, Lock, Send } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Peças visuais do Composer (redesign, Fase 4): alternância Publicação rápida × Planejar em lote,
 * seções numeradas com estado de conclusão e a barra fixa de ações no rodapé.
 * Só apresentação: nenhuma regra de publicação vive aqui.
 */

export function ComposerModeSwitch({ slug, current }: { slug: string; current: "quick" | "batch" }) {
  const items = [
    { key: "quick", href: `/w/${slug}/create/quick`, label: "Publicação rápida", icon: Send },
    { key: "batch", href: `/w/${slug}/create/batch`, label: "Planejar em lote", icon: Layers },
  ] as const;
  return (
    <nav aria-label="Tipo de criação" className="inline-flex rounded-xl border bg-card p-1 shadow-xs">
      {items.map(({ key, href, label, icon: Icon }) => (
        <Link
          key={key}
          href={href}
          aria-current={current === key ? "page" : undefined}
          className={cn(
            "inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            current === key ? "bg-primary-soft text-primary-on-tint" : "text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
        >
          <Icon className="size-4" aria-hidden />
          {label}
        </Link>
      ))}
    </nav>
  );
}

export function ComposerSection({
  n,
  id,
  title,
  done = false,
  hint,
  className,
  children,
}: {
  n: number;
  id: string;
  title: React.ReactNode;
  done?: boolean;
  hint?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className={cn("grid min-w-0 gap-4 rounded-2xl border bg-card p-4 shadow-card sm:p-5", className)}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
        <span
          aria-hidden
          className={cn(
            "grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold",
            done ? "bg-success text-white dark:text-background" : "bg-primary text-primary-foreground",
          )}
        >
          {done ? <Check className="size-3.5" /> : n}
        </span>
        <h2 id={id} className="text-[0.9375rem] font-semibold">
          {title}
          <span className="sr-only">{done ? " (concluído)" : ""}</span>
        </h2>
        {hint && <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

/**
 * Barra de ações no pé da página: resumo do que já está pronto + botões. Fixa (sticky) a partir de 640 px; no celular
 * fica no fim do formulário, porque fixa ocuparia quase metade da tela com o teclado aberto e cobriria a legenda.
 */
export function ComposerFooter({ checks, note, children }: { checks: { label: string; ok: boolean }[]; note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="z-20 rounded-2xl sm:sticky sm:bottom-3 border bg-card/95 px-4 py-3 shadow-[0_-8px_24px_-16px_rgb(17_21_44/0.25),var(--shadow-card)] backdrop-blur-md sm:px-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <ul className="hidden min-w-0 flex-wrap gap-x-4 gap-y-1 text-[0.8125rem] sm:flex" aria-label="O que já está pronto">
          {checks.map((c) => (
            <li key={c.label} className={cn("flex items-center gap-1.5", c.ok ? "text-success" : "text-muted-foreground")}>
              <span aria-hidden className={cn("grid size-4 place-items-center rounded-full border", c.ok ? "border-success bg-success text-white dark:text-background" : "border-border-strong")}>
                {c.ok && <Check className="size-3" />}
              </span>
              {c.label}
              <span className="sr-only">{c.ok ? ": pronto" : ": pendente"}</span>
            </li>
          ))}
        </ul>
        {note && <p className="min-w-0 text-[0.8125rem] text-muted-foreground">{note}</p>}
        <div className="flex w-full flex-wrap gap-2 sm:ml-auto sm:w-auto">{children}</div>
      </div>
    </div>
  );
}

/**
 * Indicador de etapas (Composer, Auto Clips, Planejar em lote). Cada etapa é um botão: dá para voltar a qualquer etapa
 * já liberada. No celular mostra só "Etapa X de N · nome" para não estourar a largura.
 */
export function Stepper({
  steps,
  current,
  onSelect,
  label,
}: {
  steps: { label: string; done: boolean; enabled: boolean }[];
  current: number;
  onSelect: (i: number) => void;
  label: string;
}) {
  return (
    <nav aria-label={label} className="min-w-0">
      <p className="text-sm font-medium sm:hidden" aria-hidden>
        Etapa {current + 1} de {steps.length} · {steps[current]?.label}
      </p>
      <ol className="mt-2 flex items-center gap-1.5 sm:mt-0 sm:gap-2">
        {steps.map((s, i) => {
          const active = i === current;
          return (
            <li key={s.label} className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2 last:flex-none">
              <button
                type="button"
                disabled={!s.enabled}
                aria-current={active ? "step" : undefined}
                onClick={() => onSelect(i)}
                className={cn(
                  "group flex min-w-0 items-center gap-2 rounded-lg py-1 pr-1 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed",
                  active ? "font-semibold text-foreground" : s.done ? "text-foreground hover:text-primary-on-tint" : "text-muted-foreground",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "grid size-7 shrink-0 place-items-center rounded-full border text-xs font-semibold transition-colors",
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : s.done
                        ? "border-primary bg-primary-soft text-primary-on-tint"
                        : "border-border-strong bg-card text-muted-foreground",
                  )}
                >
                  {s.done && !active ? <Check className="size-3.5" /> : !s.enabled && !active ? <Lock className="size-3.5" /> : i + 1}
                </span>
                <span className="sr-only sm:not-sr-only sm:truncate">{s.label}</span>
                <span className="sr-only">{s.done ? " (concluída)" : !s.enabled ? " (bloqueada)" : ""}</span>
              </button>
              {i < steps.length - 1 && <span aria-hidden className={cn("h-px min-w-3 flex-1", s.done ? "bg-primary/50" : "bg-border")} />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
