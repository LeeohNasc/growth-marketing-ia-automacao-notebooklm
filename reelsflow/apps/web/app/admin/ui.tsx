import Link from "next/link";
import { AlertTriangle, CheckCircle2, CircleHelp, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Level } from "./overview";
import { LEVEL_LABEL } from "./overview";

const int = new Intl.NumberFormat("pt-BR");
export const n = (v: number | null | undefined) => (v === null || v === undefined ? "—" : int.format(Number(v)));
export const pct = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`);

/** Cabeçalho de cada área: título, subtítulo e a hora real da leitura. */
export function PageHead({ title, subtitle, updated, children }: { title: string; subtitle: string; updated?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-page-title">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {subtitle}
          {updated && <> · atualizado em {updated} (Brasília)</>}
        </p>
      </div>
      {children}
    </div>
  );
}

/** Bloco de conteúdo com borda discreta. */
export function Panel({ title, hint, action, children, className }: { title: string; hint?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("min-w-0 rounded-xl border bg-card p-4 sm:p-5", className)} aria-label={title}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[0.95rem] font-semibold">{title}</h2>
          {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Número em destaque. `unavailable` mostra "Não disponível" em vez de zero. */
export function Kpi({ label, value, hint, icon: Icon, unavailable }: { label: string; value: React.ReactNode; hint?: React.ReactNode; icon?: React.ComponentType<{ className?: string }>; unavailable?: boolean }) {
  return (
    <div className="flex min-w-0 items-start gap-3 rounded-xl border bg-card p-3.5 sm:p-4">
      {Icon && (
        <span className="hidden size-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-on-tint sm:grid" aria-hidden>
          <Icon className="size-[18px]" />
        </span>
      )}
      <div className="min-w-0">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className={cn("mt-0.5 font-semibold tabular-nums tracking-tight", unavailable ? "text-base text-muted-foreground" : "text-2xl")}>{unavailable ? "Não disponível" : value}</div>
        {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
      </div>
    </div>
  );
}

const LEVEL_STYLE: Record<Level, { cls: string; Icon: React.ComponentType<{ className?: string }> }> = {
  ok: { cls: "bg-success/12 text-success", Icon: CheckCircle2 },
  warn: { cls: "bg-warning/12 text-warning", Icon: AlertTriangle },
  crit: { cls: "bg-destructive/12 text-destructive", Icon: XCircle },
  unknown: { cls: "bg-secondary text-muted-foreground", Icon: CircleHelp },
};

/** Estado com ícone + texto (cor nunca sozinha). */
export function LevelChip({ level, label }: { level: Level; label?: string }) {
  const { cls, Icon } = LEVEL_STYLE[level];
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", cls)}>
      <Icon className="size-3.5" aria-hidden />
      {label ?? LEVEL_LABEL[level]}
    </span>
  );
}

/** Faixa de situação geral. */
export function HealthBanner({ level, title, detail }: { level: Level; title: string; detail: React.ReactNode }) {
  const { cls, Icon } = LEVEL_STYLE[level];
  return (
    <div className={cn("flex items-start gap-3 rounded-xl px-4 py-3", cls)} role="status">
      <Icon className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div className="min-w-0">
        <div className="font-semibold">{title}</div>
        <div className="text-sm opacity-90">{detail}</div>
      </div>
    </div>
  );
}

/** Lista chave → valor. */
export function Rows({ rows, empty = "Sem registros." }: { rows: [React.ReactNode, React.ReactNode][]; empty?: string }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <dl className="divide-y text-sm">
      {rows.map(([k, v], i) => (
        <div key={i} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
          <dt className="min-w-0 text-muted-foreground">{k}</dt>
          <dd className="ml-auto min-w-0 text-right tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Barras horizontais de uma série (magnitude): uma cor, valor sempre escrito ao lado, escala comum.
 * A tabela é a própria lista (rótulo + número), então a leitura não depende da cor.
 */
export function Bars({ items, unit = "" }: { items: { label: string; value: number }[]; unit?: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="grid gap-2.5">
      {items.map((i) => (
        <li key={i.label} className="grid grid-cols-[minmax(6.5rem,9rem)_1fr_auto] items-center gap-3 text-sm" title={`${i.label}: ${n(i.value)}${unit}`}>
          <span className="truncate text-muted-foreground">{i.label}</span>
          <span className="h-3 rounded-r-[4px] bg-secondary/60" aria-hidden>
            {i.value > 0 && <span className="block h-full rounded-r-[4px] bg-primary" style={{ width: `${Math.max(1.5, (i.value / max) * 100)}%` }} />}
          </span>
          <span className="min-w-8 text-right font-medium tabular-nums">
            {n(i.value)}
            {unit}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Colunas no tempo (uma série), com o maior valor e as datas das pontas escritos, e a tabela completa ao lado. */
export function Columns({ items, label }: { items: { key: string; label: string; value: number }[]; label: string }) {
  const max = Math.max(...items.map((i) => i.value), 0);
  const peak = items.find((i) => i.value === max && max > 0);
  return (
    <div>
      <div className="flex h-28 items-end gap-[2px]" role="img" aria-label={`${label}: ${items.map((i) => `${i.label} ${i.value}`).join(", ")}`}>
        {items.map((i) => (
          <span key={i.key} className="group relative flex h-full flex-1 items-end" title={`${i.label}: ${n(i.value)}`}>
            <span className={cn("w-full rounded-t-[4px]", i.value > 0 ? "bg-primary" : "bg-secondary")} style={{ height: i.value > 0 ? `${Math.max(4, (i.value / Math.max(1, max)) * 100)}%` : "2px" }} />
          </span>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground tabular-nums">
        <span>{items[0]?.label}</span>
        {peak && (
          <span>
            pico {n(peak.value)} em {peak.label}
          </span>
        )}
        <span>{items.at(-1)?.label}</span>
      </div>
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Ver tabela</summary>
        <div className="mt-2 grid max-h-48 grid-cols-2 gap-x-6 overflow-auto sm:grid-cols-3">
          {items.map((i) => (
            <div key={i.key} className="flex justify-between border-b py-1 tabular-nums">
              <span className="text-muted-foreground">{i.label}</span>
              <span>{n(i.value)}</span>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

/** Filtro de período por link (funciona sem JavaScript e pelo teclado). */
export function PeriodFilter({ base, current }: { base: string; current: 1 | 7 | 30 }) {
  const opts: [1 | 7 | 30, string][] = [[1, "24 h"], [7, "7 dias"], [30, "30 dias"]];
  return (
    <nav aria-label="Período" className="inline-flex rounded-lg border bg-card p-0.5 text-sm">
      {opts.map(([v, l]) => (
        <Link
          key={v}
          href={`${base}?periodo=${v}`}
          aria-current={v === current ? "page" : undefined}
          className={cn("rounded-md px-3 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring", v === current ? "bg-primary-soft font-medium text-primary-on-tint" : "text-muted-foreground hover:text-foreground")}
        >
          {l}
        </Link>
      ))}
    </nav>
  );
}

/** Item de lista de atenção. */
export function AttentionItem({ label, value, level, href }: { label: string; value: number; level: Level; href: string }) {
  return (
    <li>
      <Link href={href} className="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-sm outline-none hover:bg-secondary/60 focus-visible:ring-2 focus-visible:ring-ring">
        <span className="flex min-w-0 items-center gap-2">
          <LevelChip level={value > 0 ? level : "ok"} label={value > 0 ? (level === "crit" ? "Crítico" : "Atenção") : "OK"} />
          <span className="truncate">{label}</span>
        </span>
        <span className="font-semibold tabular-nums">{n(value)}</span>
      </Link>
    </li>
  );
}

/** Filtro por link genérico: preserva os outros parâmetros (`keep`). Funciona sem JavaScript. */
export function LinkFilter({ label, base, param, current, options, keep = {} }: { label: string; base: string; param: string; current: string; options: [string, string][]; keep?: Record<string, string | null> }) {
  const href = (v: string) => {
    const q = new URLSearchParams();
    for (const [k, val] of Object.entries(keep)) if (val) q.set(k, val);
    if (v) q.set(param, v);
    const s = q.toString();
    return s ? `${base}?${s}` : base;
  };
  return (
    <nav aria-label={label} className="flex max-w-full flex-wrap gap-0.5 rounded-lg border bg-card p-0.5 text-sm">
      {options.map(([v, l]) => (
        <Link
          key={v || "all"}
          href={href(v)}
          aria-current={v === current ? "page" : undefined}
          className={cn("rounded-md px-2.5 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring", v === current ? "bg-primary-soft font-medium text-primary-on-tint" : "text-muted-foreground hover:text-foreground")}
        >
          {l}
        </Link>
      ))}
    </nav>
  );
}

/** Explicação curta para um indicador que ainda não pode ser calculado com dados confiáveis. */
export function NotYet({ children }: { children: React.ReactNode }) {
  return <span className="text-muted-foreground">{children}</span>;
}
