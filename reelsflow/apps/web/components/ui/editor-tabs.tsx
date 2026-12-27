"use client";
import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Abas dos painéis de edição (Tela dividida, Card Editorial). Padrão WAI-ARIA de abas com setas/Home/End.
 * Os painéis usam `hidden` (não desmontam): valores e estados dos controles continuam intactos ao trocar de aba.
 * Em painéis estreitos as abas quebram linha (nunca ficam escondidas atrás de uma rolagem horizontal).
 */
export function EditorTabs<K extends string>({
  tabs,
  value,
  onChange,
  label,
  idPrefix,
  className,
}: {
  tabs: { key: K; label: string; badge?: React.ReactNode }[];
  value: K;
  onChange: (k: K) => void;
  label: string;
  idPrefix: string;
  className?: string;
}) {
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const move = (i: number) => {
    const n = (i + tabs.length) % tabs.length;
    onChange(tabs[n]!.key);
    refs.current[n]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className={cn("flex min-h-10 shrink-0 flex-wrap gap-1 rounded-xl border bg-muted/60 p-1", className)}>
      {tabs.map((t, i) => {
        const on = t.key === value;
        return (
          <button
            key={t.key}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${t.key}`}
            aria-selected={on}
            aria-controls={`${idPrefix}-panel-${t.key}`}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(t.key)}
            onKeyDown={(e) => {
              const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
              if (to === null) return;
              e.preventDefault();
              move(to);
            }}
            className={cn(
              "inline-flex h-8 flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              on ? "bg-card font-medium text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
            {t.badge}
          </button>
        );
      })}
    </div>
  );
}

export function EditorTabPanel({ idPrefix, tab, current, className, children }: { idPrefix: string; tab: string; current: string; className?: string; children: React.ReactNode }) {
  return (
    <div role="tabpanel" id={`${idPrefix}-panel-${tab}`} aria-labelledby={`${idPrefix}-tab-${tab}`} hidden={tab !== current} className={cn("grid content-start gap-4", className)}>
      {children}
    </div>
  );
}
