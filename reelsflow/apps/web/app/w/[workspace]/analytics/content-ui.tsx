import Link from "next/link";
import { PERFORMANCE_RULE, type MetricTotal, type PerformanceLabel } from "@reelsflow/domain";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SYNC_STATUS_TEXT, type Period, type SyncState } from "@/lib/content-analytics";

/** Formatação e estados de dado ausente compartilhados pelas telas de analytics de conteúdo. */

export const UNAVAILABLE_HINT = "A rede ou a integração não informou este dado para o vídeo. Não é zero; é desconhecido.";

export const fmtInt = (v: number | null) => (v === null ? null : Math.round(v).toLocaleString("pt-BR"));
export const fmtPct = (v: number | null) => (v === null ? null : `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`);
export const fmtSecs = (ms: number | null) => (ms === null ? null : `${(ms / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`);

/** Valor ou "Indisponível" (com explicação acessível). */
export function Metric({ value, className }: { value: string | null; className?: string }) {
  if (value === null)
    return (
      <span className={`text-muted-foreground ${className ?? ""}`} title={UNAVAILABLE_HINT}>
        Indisponível
      </span>
    );
  return <span className={`tabular-nums ${className ?? ""}`}>{value}</span>;
}

/** Total + cobertura ("de 8 vídeos com o dado"). */
export function TotalTile({ label, total, hint, tag }: { label: string; total: MetricTotal; hint?: string; tag?: string }) {
  const all = total.withData + total.withoutData;
  return (
    <div className="rounded-xl border bg-card p-4 shadow-card">
      <p className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-sm text-muted-foreground">
        {label}
        {tag && <span className="rounded-full bg-muted px-2 py-0.5 text-[0.6875rem] font-medium">{tag}</span>}
      </p>
      <p className="mt-1 text-2xl font-semibold">
        <Metric value={fmtInt(total.value)} />
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        {all === 0 ? "Nenhum vídeo no período." : total.withoutData > 0 ? `${total.withData} de ${all} vídeos com o dado.` : `${all} ${all === 1 ? "vídeo" : "vídeos"}.`}
        {hint ? ` ${hint}` : ""}
      </p>
    </div>
  );
}

const PERF: Record<PerformanceLabel, { text: string; variant: "success" | "secondary" | "warning" | "outline" }> = {
  above: { text: "Acima da média", variant: "success" },
  within: { text: "Dentro da média", variant: "secondary" },
  below: { text: "Abaixo da média", variant: "warning" },
  insufficient: { text: "Dados insuficientes", variant: "outline" },
};
export function PerformanceBadge({ label }: { label: PerformanceLabel }) {
  return (
    <Badge variant={PERF[label].variant} title={PERFORMANCE_RULE.description}>
      {PERF[label].text}
    </Badge>
  );
}

/** Aviso do estado da sincronização (escopo ausente, erro, nunca sincronizado). */
export function SyncNotice({ sync, slug }: { sync: SyncState[]; slug: string }) {
  const problems = sync.filter((s) => s.status !== "ok");
  if (sync.length === 0)
    return (
      <Alert>
        Nenhuma conta com métricas sincronizadas ainda. As métricas são lidas das redes pela integração Zernio, a cada 3 horas, para contas conectadas por ela.
      </Alert>
    );
  if (problems.length === 0) return null;
  return (
    <div className="grid gap-2">
      {problems.map((s) => (
        <Alert key={s.socialAccountId} variant={s.status === "needs_analytics_scope" ? "warning" : undefined}>
          <strong>{s.accountName ?? "Conta"}:</strong> {SYNC_STATUS_TEXT[s.status]}{" "}
          {s.status === "needs_analytics_scope" && (
            <Link href={`/w/${slug}/accounts`} className="underline">
              Ver contas
            </Link>
          )}
        </Alert>
      ))}
    </div>
  );
}

/** Métricas sem leitura bem-sucedida há mais de 6 h (a sincronização normal é a cada 3 h). Só usa datas reais do banco. */
export function StaleNotice({ sync, tz }: { sync: SyncState[]; tz: string }) {
  const last = sync.reduce<string | null>((acc, s) => (s.lastSuccessAt && (!acc || s.lastSuccessAt > acc) ? s.lastSuccessAt : acc), null);
  if (!last) return null;
  // eslint-disable-next-line react-hooks/purity -- componente de servidor: o "agora" é o momento da requisição
  const hours = Math.floor((Date.now() - new Date(last).getTime()) / 3_600_000);
  if (hours < 6) return null;
  return (
    <Alert variant="warning" data-testid="stale-notice">
      <strong>Dados desatualizados.</strong> A última leitura bem-sucedida das métricas foi em {fmtDateTime(last, tz)} (há {hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} dias`}). Os números abaixo são dessa leitura; a sincronização normal é a cada 3 horas.
    </Alert>
  );
}

/** Como ler os números: zero, indisponível, acumulado e simulado não se confundem. */
export function MetricLegend() {
  const items = [
    ["0", "a rede informou zero"],
    ["Indisponível", "a rede não informou; não é zero"],
    ["Acumulado", "total desde a publicação"],
    ["No período", "ganho dentro das datas escolhidas"],
    ["Simulado", "conta de teste; fica fora dos números"],
  ] as const;
  return (
    <ul aria-label="Como ler os números" className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground" data-testid="metric-legend">
      {items.map(([k, v]) => (
        <li key={k} className="flex items-center gap-1.5">
          <span className="rounded-md border bg-card px-1.5 py-0.5 font-medium text-foreground">{k}</span> {v}
        </li>
      ))}
    </ul>
  );
}

/** Filtro por rede (links GET). Só aparece com conteúdos de mais de uma rede. */
export function NetworkFilter({ base, current, networks, extra, labels }: { base: string; current: string; networks: string[]; extra: Record<string, string>; labels: Record<string, string> }) {
  if (networks.length < 2) return null;
  const href = (v: string) => `${base}?${new URLSearchParams({ ...extra, ...(v === "all" ? {} : { rede: v }) }).toString()}`;
  return (
    <div className="flex max-w-full flex-wrap rounded-md border p-0.5" role="group" aria-label="Rede">
      {["all", ...networks].map((k) => (
        <Button key={k} asChild size="sm" variant={k === current ? "secondary" : "ghost"} className="h-8">
          <Link href={href(k)} aria-current={k === current}>
            {k === "all" ? "Todas as redes" : (labels[k] ?? k)}
          </Link>
        </Button>
      ))}
    </div>
  );
}

export const PERIOD_OPTIONS = [
  { key: "1", label: "24 h" },
  { key: "7", label: "7 dias" },
  { key: "30", label: "30 dias" },
  { key: "90", label: "90 dias" },
] as const;

/** Seletor de período (links + intervalo personalizado via GET, sem JavaScript). */
export function PeriodPicker({ base, period, extra = {} }: { base: string; period: Period; extra?: Record<string, string> }) {
  const qs = (o: Record<string, string>) => new URLSearchParams({ ...extra, ...o }).toString();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex rounded-md border p-0.5" role="group" aria-label="Período">
        {PERIOD_OPTIONS.map((p) => (
          <Button key={p.key} asChild size="sm" variant={p.key === period.key ? "secondary" : "ghost"} className="h-8">
            <Link href={`${base}?${qs({ days: p.key })}`} aria-current={p.key === period.key}>
              {p.label}
            </Link>
          </Button>
        ))}
      </div>
      <form action={base} method="get" className="flex flex-wrap items-center gap-1 text-sm" aria-label="Período personalizado">
        {Object.entries(extra).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <label className="sr-only" htmlFor="pf">De</label>
        <input id="pf" name="from" type="date" defaultValue={period.key === "custom" ? period.fromDay : ""} required className="h-8 w-[8.75rem] min-w-0 rounded-md border bg-background px-2" />
        <span aria-hidden>–</span>
        <label className="sr-only" htmlFor="pt">Até</label>
        <input id="pt" name="to" type="date" defaultValue={period.key === "custom" ? period.toDay : ""} required className="h-8 w-[8.75rem] min-w-0 rounded-md border bg-background px-2" />
        <Button type="submit" size="sm" variant={period.key === "custom" ? "secondary" : "outline"} className="h-8">
          Aplicar
        </Button>
      </form>
    </div>
  );
}

export const fmtDateTime = (iso: string | null, tz: string) =>
  iso ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: tz }).format(new Date(iso)) : null;
