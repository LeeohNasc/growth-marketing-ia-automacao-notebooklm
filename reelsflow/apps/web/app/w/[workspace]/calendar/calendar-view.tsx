"use client";
import type * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { NetworkIcon } from "@/components/network-icon";
import { useMemo, useState, useTransition } from "react";
import { Temporal } from "temporal-polyfill";
import { CalendarDays, ChevronLeft, ChevronRight, Filter, Layers, Megaphone, Plus, X } from "lucide-react";
import {
  EDITABLE_STATUSES,
  JOB_STATUS_LABELS,
  JOB_STATUS_TONE,
  SOCIAL_PLATFORM_LABELS,
  type JobStatus,
  type SocialPlatform,
} from "@reelsflow/domain";
import { cancelJobsAction, rescheduleJobAction } from "@/app/w/[workspace]/queue/actions";
import { plannedContentAction, type PlanAction } from "@/app/w/[workspace]/create/quick/actions";
import Link from "next/link";
import { JobSheet } from "@/components/job-sheet";
import { JobStatusBadge } from "@/components/job-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { useConfirm } from "@/components/ui/confirm";

export type CalendarJob = {
  id: string;
  date: string;
  time: string;
  jobLocalTime: string;
  status: JobStatus;
  media: string | null;
  account: string | null;
  platform: string | null;
  campaign: string | null;
  campaignId: string | null;
  /** Estado editorial enquanto não agendado: planejado (aguarda aprovação) ou aprovado (pronto para agendar). */
  editorial: "planned" | "approved" | null;
  thumbUrl: string | null;
  mediaKind: "video" | "image";
  /** Item de um lote planejado (campanha com vários conteúdos): aprovar/agendar valem para o lote inteiro. */
  batchSize: number;
};

/** Rascunho de campanha aprovada ainda NÃO vai ao ar: mesmo termo da fila e do detalhe da campanha ("Rascunho"). */
const EDITORIAL_LABEL = { planned: "Planejado", approved: "Rascunho" } as const;

type Props = {
  slug: string;
  view: "month" | "week" | "day" | "list";
  anchor: string;
  today: string;
  start: string;
  days: number;
  jobs: CalendarJob[];
  campaigns: { id: string; name: string }[];
  accounts: { id: string; display_name: string }[];
  networks: string[];
  filters: { campaign: string; account: string; status: string; network: string; format: string };
  canEdit: boolean;
  canApprove: boolean;
  tz: string;
};

/** Filtros de situação (mesmos grupos da Lista; "canceladas" fica só na Lista). */
const CALENDAR_STATUS_FILTERS = [
  ["planned", "Planejadas (não agendadas)"],
  ["upcoming", "Agendadas"],
  ["active", "Em andamento"],
  ["problems", "Com problema"],
  ["published", "Publicadas"],
] as const;

const VIEWS = [
  ["day", "Dia"],
  ["week", "Semana"],
  ["month", "Mês"],
  ["list", "Lista"],
] as const;
const WEEK = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

/**
 * Cor do cartão pela situação (protótipo do redesign): planejado tracejado (não vai ao ar), agendado em roxo claro,
 * em andamento, publicado em verde, problema em vermelho/âmbar. A situação também vai no texto acessível e na dica.
 */
type Tone = "plan" | "approved" | "scheduled" | "progress" | "ok" | "warn" | "bad" | "off";
function toneOf(j: CalendarJob): Tone {
  if (j.editorial === "planned") return "plan";
  if (j.editorial === "approved") return "approved";
  if (j.status === "draft") return "plan";
  if (j.status === "cancelled") return "off";
  if (j.status === "scheduled") return "scheduled";
  const t = JOB_STATUS_TONE[j.status];
  return t === "progress" ? "progress" : t === "success" ? "ok" : t === "danger" ? "bad" : t === "warning" ? "warn" : "scheduled";
}
const TONE_CLS: Record<Tone, string> = {
  plan: "border-dashed border-border-strong bg-card text-muted-foreground",
  approved: "border-dashed border-success/50 bg-card text-success",
  scheduled: "border-transparent bg-primary-soft text-primary-on-tint",
  progress: "border-transparent bg-processing/10 text-processing",
  ok: "border-transparent bg-success/10 text-success",
  warn: "border-transparent bg-warning/12 text-warning",
  bad: "border-transparent bg-destructive/10 text-destructive",
  off: "border-transparent bg-muted text-muted-foreground line-through",
};
const LEGEND: [string, string][] = [
  ["border border-dashed border-border-strong bg-card", "Planejado (não vai ao ar)"],
  ["bg-primary-soft", "Agendado"],
  ["bg-processing/15", "Em andamento"],
  ["bg-success/15", "Publicado"],
  ["bg-destructive/15", "Com problema"],
];

export function CalendarView(p: Props) {
  const router = useRouter();
  const sp = useSearchParams();
  const [openId, setOpenId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string>(() =>
    Temporal.PlainDate.compare(
      Temporal.PlainDate.from(p.today),
      Temporal.PlainDate.from(p.start),
    ) >= 0 &&
    Temporal.PlainDate.compare(
      Temporal.PlainDate.from(p.today),
      Temporal.PlainDate.from(p.start).add({ days: p.days - 1 }),
    ) <= 0
      ? p.today
      : p.anchor,
  );
  const [dragId, setDragId] = useState<string | null>(null);
  const [overDate, setOverDate] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [pending, start] = useTransition();
  const ask = useConfirm();
  const anchor = Temporal.PlainDate.from(p.anchor);
  const byDate = useMemo(() => {
    const m = new Map<string, CalendarJob[]>();
    for (const j of p.jobs) m.set(j.date, [...(m.get(j.date) ?? []), j]);
    for (const list of m.values())
      list.sort((a, b) => a.time.localeCompare(b.time));
    return m;
  }, [p.jobs]);
  const days = Array.from({ length: p.days }, (_, i) =>
    Temporal.PlainDate.from(p.start).add({ days: i }),
  );

  const go = (patch: Record<string, string | null>) => {
    const n = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) n.set(k, v);
      else n.delete(k);
    }
    router.push(`/w/${p.slug}/calendar?${n.toString()}`);
  };
  const step = (dir: -1 | 1) => {
    const unit =
      p.view === "month"
        ? { months: dir }
        : p.view === "week"
          ? { weeks: dir }
          : p.view === "list"
            ? { days: 30 * dir }
            : { days: dir };
    go({ date: anchor.add(unit).toString() });
  };
  const title =
    p.view === "month"
      ? new Intl.DateTimeFormat("pt-BR", {
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        }).format(new Date(`${anchor.with({ day: 1 })}T12:00:00Z`))
      : p.view === "day"
        ? new Intl.DateTimeFormat("pt-BR", {
            dateStyle: "full",
            timeZone: "UTC",
          }).format(new Date(`${p.anchor}T12:00:00Z`))
        : `${fmtShort(days[0]!)} – ${fmtShort(days.at(-1)!)}`;

  const PLAN_DONE: Record<PlanAction, string> = {
    approve: "Conteúdo aprovado. Agora ele pode ser agendado.",
    unapprove: "Conteúdo voltou para planejado.",
    schedule: "Conteúdo agendado: entra na fila no horário marcado.",
    cancel: "Conteúdo cancelado.",
  };
  const plan = async (campaignId: string, action: PlanAction, scope?: { total: number; here: number }) => {
    // A confirmação fica fora da transição: dentro dela o diálogo só abriria depois da própria ação terminar.
    // Lote: aprovar/agendar valem para TODOS os itens do lote, não só os visíveis neste dia — o escopo é confirmado.
    if (
      scope &&
      scope.total > 1 &&
      (action === "approve" || action === "schedule") &&
      !(await ask({
        title: action === "approve" ? `Aprovar o lote inteiro (${scope.total} itens)?` : `Agendar o lote inteiro (${scope.total} itens)?`,
        description:
          scope.here < scope.total
            ? `Este dia mostra ${scope.here} ${scope.here === 1 ? "item" : "itens"}, mas a ação vale para os ${scope.total} itens do lote, em todas as datas.`
            : `A ação vale para os ${scope.total} itens do lote.`,
        confirmLabel: action === "approve" ? `Aprovar ${scope.total} itens` : `Agendar ${scope.total} itens`,
        cancelLabel: "Voltar",
      }))
    )
      return;
    if (
      action === "cancel" &&
      !(await ask({
        title: "Cancelar este conteúdo?",
        description: "Todas as publicações dele (em todos os perfis) serão canceladas.",
        confirmLabel: "Cancelar conteúdo",
        cancelLabel: "Voltar",
        destructive: true,
      }))
    )
      return;
    start(async () => {
      const r = await plannedContentAction(p.slug, campaignId, action);
      setMsg({ ok: r.ok, text: r.ok ? PLAN_DONE[action] : r.message });
      router.refresh();
    });
  };

  /** Em um lote, cancelar remove só este item (as outras publicações do lote ficam como estão). */
  const removeItem = async (jobId: string) => {
    if (
      !(await ask({
        title: "Remover este item do lote?",
        description: "Só esta publicação será cancelada. O restante do lote não muda.",
        confirmLabel: "Remover item",
        cancelLabel: "Voltar",
        destructive: true,
      }))
    )
      return;
    start(async () => {
      const r = await cancelJobsAction(p.slug, [jobId]);
      setMsg({ ok: r.ok, text: r.ok ? "Item removido do lote." : (r.message ?? "Não foi possível remover.") });
      router.refresh();
    });
  };

  const drop = (date: string) => {
    const job = p.jobs.find((j) => j.id === dragId);
    setDragId(null);
    setOverDate(null);
    if (!job || job.date === date) return;
    start(async () => {
      let r = await rescheduleJobAction(p.slug, job.id, date, job.jobLocalTime);
      if (
        !r.ok &&
        r.conflict &&
        (await ask({
          title: "Conflito de horário",
          description: r.message,
          confirmLabel: "Mover mesmo assim",
        }))
      )
        r = await rescheduleJobAction(
          p.slug,
          job.id,
          date,
          job.jobLocalTime,
          true,
        );
      setMsg(r.message ? { ok: r.ok, text: r.message } : null);
      router.refresh();
    });
  };

  const chip = (j: CalendarJob, compact = false) => {
    const draggable = p.canEdit && EDITABLE_STATUSES.includes(j.status);
    const label = j.editorial ? EDITORIAL_LABEL[j.editorial] : JOB_STATUS_LABELS[j.status];
    return (
      <button
        key={j.id}
        type="button"
        draggable={draggable}
        onDragStart={(e) => {
          setDragId(j.id);
          e.dataTransfer.effectAllowed = "move";
        }}
        onDragEnd={() => setDragId(null)}
        onClick={() => setOpenId(j.id)}
        title={`${j.time} · ${j.mediaKind === "image" ? "Imagem" : "Vídeo"} · ${j.media ?? "—"} · ${j.account ?? "—"} · ${label}`}
        className={cn(
          "flex w-full min-w-0 items-center gap-1.5 rounded-md border text-left text-xs transition-[filter,border-color] hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          compact ? "px-1.5 py-0.5" : "rounded-lg px-1.5 py-1",
          TONE_CLS[toneOf(j)],
          draggable && "cursor-grab active:cursor-grabbing",
          dragId === j.id && "opacity-50",
        )}
      >
        {/* Nome acessível = situação + texto visível. */}
        <span className="sr-only">{label}: </span>
        {!compact &&
          (j.thumbUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- URL assinada temporária
            <img src={j.thumbUrl} alt="" className="h-8 w-6 shrink-0 rounded object-cover" />
          ) : (
            <span className="h-8 w-6 shrink-0 rounded bg-muted" />
          ))}
        <NetworkIcon platform={j.platform} className="size-3.5 shrink-0" decorative />
        {compact ? (
          <>
            <span className="shrink-0 font-mono text-[0.6875rem] tabular-nums opacity-85">{j.time}</span>
            <span className="min-w-0 truncate">{j.media ?? "—"}</span>
          </>
        ) : (
          <span className="grid min-w-0 flex-1">
            <span className="flex min-w-0 gap-1.5">
              <span className="shrink-0 font-mono text-[0.6875rem] tabular-nums opacity-85">{j.time}</span>
              <span className="truncate font-medium">{j.media ?? "—"}</span>
            </span>
            <span className="truncate text-[0.6875rem] opacity-80">{j.account ?? "—"}</span>
          </span>
        )}
      </button>
    );
  };

  // Agenda do celular: só os dias do período (sem os de fora do mês) que têm publicações.
  const agendaDays = days.filter(
    (d) =>
      byDate.has(d.toString()) &&
      !(p.view === "month" && d.month !== anchor.month),
  );

  const dayCell = (
    d: Temporal.PlainDate,
    opts: { maxItems?: number; compact?: boolean; minH: string },
  ) => {
    const key = d.toString();
    const list = byDate.get(key) ?? [];
    const outside = p.view === "month" && d.month !== anchor.month;
    const past =
      Temporal.PlainDate.compare(d, Temporal.PlainDate.from(p.today)) < 0;
    const shown = opts.maxItems ? list.slice(0, opts.maxItems) : list;
    return (
      <div
        key={key}
        onDragOver={(e) => {
          if (!dragId || past) return;
          e.preventDefault();
          setOverDate(key);
        }}
        onDragLeave={() => setOverDate((o) => (o === key ? null : o))}
        onDrop={(e) => {
          e.preventDefault();
          if (!past) drop(key);
        }}
        className={cn(
          "group/cell grid min-w-0 content-start gap-1 border-b border-r bg-card p-1.5",
          opts.minH,
          outside && "bg-surface-2 text-muted-foreground",
          selected === key &&
            p.view !== "day" &&
            "ring-2 ring-inset ring-primary",
          overDate === key && "bg-info/10 ring-2 ring-inset ring-ring",
        )}
      >
        <div className="flex h-6 items-center justify-between">
          <button
            type="button"
            onClick={() => setSelected(key)}
            aria-pressed={selected === key}
            aria-label={`Ver publicações de ${d.day}/${d.month}`}
            className={cn(
              "rounded-full text-xs font-semibold tabular-nums hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              key === p.today ? "inline-grid size-6 place-items-center bg-primary text-primary-foreground hover:text-primary-foreground" : "px-1",
            )}
          >
            {d.day}
          </button>
          {p.canEdit && !past && !outside && (
            <Link
              href={`/w/${p.slug}/create/quick?date=${key}`}
              aria-label={`Criar conteúdo em ${d.day}/${d.month}`}
              title="Criar conteúdo neste dia"
              className="inline-grid size-6 place-items-center rounded-full text-muted-foreground opacity-0 transition-opacity group-hover/cell:opacity-100 hover:bg-accent hover:text-primary focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:opacity-60"
            >
              <Plus className="size-3.5" aria-hidden />
            </Link>
          )}
        </div>
        {shown.map((j) => chip(j, opts.compact))}
        {opts.maxItems && list.length > opts.maxItems && (
          <button
            type="button"
            className="pl-1 text-left text-xs font-semibold text-primary hover:underline"
            onClick={() => go({ view: "day", date: key })}
          >
            +{list.length - opts.maxItems} mais
          </button>
        )}
      </div>
    );
  };

  const selDate = Temporal.PlainDate.from(selected);
  const selJobs = byDate.get(selected) ?? [];
  const selTitle = new Intl.DateTimeFormat("pt-BR", {
    weekday: "short",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  })
    .format(new Date(`${selected}T12:00:00Z`))
    .replace(".", "");

  // Resumo do dia com números reais (só as partes que existem).
  const count = (pred: (j: CalendarJob) => boolean) => selJobs.filter(pred).length;
  const summary = [
    [count((j) => toneOf(j) === "ok"), "publicado", "publicados"],
    [count((j) => toneOf(j) === "plan" || toneOf(j) === "approved"), "planejado", "planejados"],
    [count((j) => toneOf(j) === "scheduled"), "agendado", "agendados"],
    [count((j) => toneOf(j) === "progress"), "em andamento", "em andamento"],
    [count((j) => toneOf(j) === "warn" || toneOf(j) === "bad"), "com problema", "com problema"],
  ]
    .filter(([n]) => (n as number) > 0)
    .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);

  // Itens do dia agrupados por campanha/lote (ordem do primeiro horário).
  const groups: { key: string; name: string; campaignId: string | null; items: CalendarJob[] }[] = [];
  for (const j of selJobs) {
    const key = j.campaignId ?? "__none";
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push((g = { key, name: j.campaign ?? "Sem campanha", campaignId: j.campaignId, items: [] }));
    g.items.push(j);
  }
  const GROUP_PREVIEW = 3;

  // Filtros ativos viram etiquetas removíveis (os mesmos filtros da URL de antes).
  const statusLabel = Object.fromEntries(CALENDAR_STATUS_FILTERS) as Record<string, string>;
  const active: { key: keyof Props["filters"]; label: React.ReactNode }[] = [];
  if (p.filters.status) active.push({ key: "status", label: statusLabel[p.filters.status] ?? p.filters.status });
  if (p.filters.campaign) active.push({ key: "campaign", label: p.campaigns.find((c) => c.id === p.filters.campaign)?.name ?? "Campanha" });
  if (p.filters.account) active.push({ key: "account", label: p.accounts.find((a) => a.id === p.filters.account)?.display_name ?? "Conta" });
  if (p.filters.network)
    active.push({
      key: "network",
      label: (
        <>
          <NetworkIcon platform={p.filters.network} className="size-3.5" decorative />
          {SOCIAL_PLATFORM_LABELS[p.filters.network as SocialPlatform] ?? p.filters.network}
        </>
      ),
    });
  if (p.filters.format) active.push({ key: "format", label: p.filters.format === "image" ? "Imagem" : "Vídeo (Reel)" });
  const filtersOpen = showFilters;
  const hasSimulated = p.jobs.some((j) => j.platform === "mock");

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_21.25rem]">
      <div className="grid min-w-0 gap-3">
        {/* Barra do período: navegação, título, filtros e visualização (protótipo do redesign). */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <Button size="icon-sm" variant="outline" onClick={() => step(-1)} aria-label="Anterior">
              <ChevronLeft />
            </Button>
            <Button size="xs" variant="outline" className="h-8 px-3 text-sm" onClick={() => go({ date: p.today })}>
              Hoje
            </Button>
            <Button size="icon-sm" variant="outline" onClick={() => step(1)} aria-label="Próximo">
              <ChevronRight />
            </Button>
          </div>
          <h2 className="mx-1.5 text-[1.0625rem] font-semibold">{title.charAt(0).toUpperCase() + title.slice(1)}</h2>
          <Button
            size="xs"
            variant="outline"
            className="h-8 px-3 text-sm"
            aria-expanded={filtersOpen}
            aria-controls="cal-filters"
            onClick={() => setShowFilters((v) => !v)}
          >
            <Filter aria-hidden /> Filtros
            {active.length > 0 && <span className="rounded-full bg-primary px-1.5 text-[0.6875rem] font-semibold text-primary-foreground">{active.length}</span>}
          </Button>
          {active.map((f) => (
            <span key={f.key} className="inline-flex h-8 max-w-56 items-center gap-1.5 rounded-full border border-primary/30 bg-primary-soft pl-3 pr-1 text-sm text-primary-on-tint">
              <span className="flex min-w-0 items-center gap-1.5 truncate">{f.label}</span>
              <button
                type="button"
                onClick={() => go({ [f.key]: null })}
                aria-label="Remover filtro"
                className="grid size-6 shrink-0 place-items-center rounded-full hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </span>
          ))}
          {active.length > 1 && (
            <Button size="xs" variant="ghost" className="h-8 text-sm" onClick={() => go({ status: null, campaign: null, account: null, network: null, format: null })}>
              Limpar filtros
            </Button>
          )}
          <div className="ml-auto flex rounded-xl bg-secondary p-1" role="group" aria-label="Visualização">
            {VIEWS.map(([v, l]) => (
              <Button
                key={v}
                size="sm"
                variant="ghost"
                className={cn("h-8 rounded-lg px-3", p.view === v && "bg-card font-semibold text-primary-on-tint shadow-xs hover:bg-card")}
                aria-pressed={p.view === v}
                onClick={() => go({ view: v })}
              >
                {l}
              </Button>
            ))}
          </div>
        </div>

        {filtersOpen && (
          <div id="cal-filters" className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3 shadow-xs" role="group" aria-label="Filtros">
            <div className="grid gap-1">
              <Label htmlFor="cal-status" className="sr-only">
                Situação
              </Label>
              <NativeSelect id="cal-status" value={p.filters.status} onChange={(e) => go({ status: e.target.value })} className="h-9 w-auto">
                <option value="">Todas as situações</option>
                {CALENDAR_STATUS_FILTERS.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="cal-campaign" className="sr-only">
                Campanha
              </Label>
              <NativeSelect id="cal-campaign" value={p.filters.campaign} onChange={(e) => go({ campaign: e.target.value })} className="h-9 w-auto max-w-full">
                <option value="">Todas as campanhas</option>
                {p.campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="cal-account" className="sr-only">
                Conta
              </Label>
              <NativeSelect id="cal-account" value={p.filters.account} onChange={(e) => go({ account: e.target.value })} className="h-9 w-auto max-w-full">
                <option value="">Todas as contas</option>
                {p.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.display_name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="cal-network" className="sr-only">
                Rede
              </Label>
              <NativeSelect id="cal-network" value={p.filters.network} onChange={(e) => go({ network: e.target.value })} className="h-9 w-auto">
                <option value="">Todas as redes</option>
                {p.networks.map((n) => (
                  <option key={n} value={n}>
                    {SOCIAL_PLATFORM_LABELS[n as SocialPlatform] ?? n}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="cal-format" className="sr-only">
                Formato
              </Label>
              <NativeSelect id="cal-format" value={p.filters.format} onChange={(e) => go({ format: e.target.value })} className="h-9 w-auto">
                <option value="">Todos os formatos</option>
                <option value="video">Vídeo (Reel)</option>
                <option value="image">Imagem</option>
              </NativeSelect>
            </div>
          </div>
        )}

        <p className="text-sm" role="status">
          {pending ? (
            <span className="text-muted-foreground">Salvando…</span>
          ) : (
            msg && <span className={msg.ok ? "text-success" : "text-destructive"}>{msg.text}</span>
          )}
        </p>

        <div className="grid min-w-0 gap-3 rounded-2xl border bg-card p-3 shadow-card">
          {/* Celular: mês e semana viram agenda (lista por dia); a grade de 7 colunas não cabe em 390 px. */}
          {(p.view === "month" || p.view === "week") && (
            <div className="grid gap-4 sm:hidden">
              {agendaDays.length === 0 && (
                <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">Nenhuma publicação neste período.</p>
              )}
              {agendaDays.map((d) => (
                <section key={d.toString()} className="grid gap-2">
                  <h3 className="text-sm font-medium first-letter:uppercase">
                    {new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`))}
                    {d.toString() === p.today && <span className="ml-2 text-xs font-normal text-primary">hoje</span>}
                  </h3>
                  <div className="grid gap-1">{byDate.get(d.toString())!.map((j) => chip(j))}</div>
                </section>
              ))}
            </div>
          )}

          {p.view === "month" && (
            <div className="relative hidden overflow-x-auto rounded-xl border-l border-t sm:block" tabIndex={0} role="region" aria-label="Calendário do mês">
              <div className="grid min-w-[720px] grid-cols-[repeat(7,minmax(0,1fr))]">
                {WEEK.map((w) => (
                  <div key={w} className="border-b border-r bg-surface-2 px-2.5 py-2 text-xs font-semibold text-muted-foreground">
                    {w}
                  </div>
                ))}
                {days.map((d) => dayCell(d, { maxItems: 3, compact: true, minH: "min-h-28" }))}
              </div>
            </div>
          )}

          {p.view === "week" && (
            <div className="relative hidden overflow-x-auto rounded-xl border-l border-t sm:block" tabIndex={0} role="region" aria-label="Calendário da semana">
              <div className="grid min-w-[840px] grid-cols-[repeat(7,minmax(0,1fr))]">
                {days.map((d, i) => (
                  <div key={d.toString()} className="border-b border-r bg-surface-2 px-2.5 py-2 text-xs font-semibold text-muted-foreground">
                    {WEEK[i]} {d.day}/{d.month}
                  </div>
                ))}
                {days.map((d) => dayCell(d, { minH: "min-h-80" }))}
              </div>
            </div>
          )}

          {p.view === "day" && <div className="overflow-hidden rounded-xl border-l border-t">{dayCell(days[0]!, { minH: "min-h-40" })}</div>}

          {p.view === "list" && (
            <div className="grid gap-4">
              {days.filter((d) => byDate.has(d.toString())).length === 0 && (
                <p className="rounded-xl border border-dashed p-10 text-center text-muted-foreground">Nenhuma publicação nos próximos 30 dias.</p>
              )}
              {days
                .filter((d) => byDate.has(d.toString()))
                .map((d) => (
                  <section key={d.toString()} className="grid gap-2">
                    <h3 className="text-sm font-medium first-letter:uppercase">
                      {new Intl.DateTimeFormat("pt-BR", { dateStyle: "full", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`))}
                    </h3>
                    <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">{byDate.get(d.toString())!.map((j) => chip(j))}</div>
                  </section>
                ))}
            </div>
          )}

          <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-xs text-muted-foreground" aria-label="Legenda das situações">
            {LEGEND.map(([cls, l]) => (
              <li key={l} className="flex items-center gap-1.5">
                <span className={cn("size-3 rounded", cls)} aria-hidden />
                {l}
              </li>
            ))}
            {hasSimulated && (
              <li className="flex items-center gap-1.5 sm:ml-auto">
                <NetworkIcon platform="mock" className="size-3.5" decorative /> = conta simulada
              </li>
            )}
          </ul>
        </div>
      </div>

      {/* Painel do dia selecionado: itens agrupados por campanha/lote, com as ações permitidas ao papel. */}
      <aside aria-labelledby="cal-day-title" className="grid gap-3 rounded-2xl border bg-card p-4 shadow-card xl:sticky xl:top-[4.75rem]">
        <div>
          <h2 id="cal-day-title" className="text-base font-semibold first-letter:uppercase">
            {selTitle}
          </h2>
          <p className="text-sm text-muted-foreground">
            {selJobs.length === 0 ? "Nenhuma publicação" : `${selJobs.length} ${selJobs.length === 1 ? "item" : "itens"}`}
            {summary.length > 0 && ` · ${summary.join(" · ")}`}
            {selDate.equals(Temporal.PlainDate.from(p.today)) && " · hoje"}
          </p>
        </div>
        {p.canEdit && Temporal.PlainDate.compare(selDate, Temporal.PlainDate.from(p.today)) >= 0 && (
          <Button asChild size="sm" variant="secondary" className="w-full bg-primary-soft text-primary-on-tint hover:bg-primary-soft/70">
            <Link href={`/w/${p.slug}/create/quick?date=${selected}`}>
              <Plus aria-hidden /> Criar conteúdo neste dia
            </Link>
          </Button>
        )}
        {selJobs.length === 0 && (
          <p className="grid place-items-center gap-2 rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            <CalendarDays className="size-5" aria-hidden />
            Nada marcado para este dia.
          </p>
        )}
        {groups.map((g) => {
          const first = g.items[0]!;
          const batch = !!(p.canEdit && first.editorial && g.campaignId && first.batchSize > 1);
          const open = expanded.has(g.key);
          const shown = open ? g.items : g.items.slice(0, GROUP_PREVIEW);
          return (
            <section key={g.key} className="overflow-hidden rounded-xl border" aria-label={g.name}>
              <div className="flex items-center gap-2 bg-surface-2 px-2.5 py-2 text-[0.8125rem] font-semibold">
                {first.batchSize > 1 ? <Layers className="size-3.5 shrink-0" aria-hidden /> : <Megaphone className="size-3.5 shrink-0" aria-hidden />}
                <div className="min-w-0 flex-1">
                  <div className="truncate">{g.name}</div>
                  <div className="font-normal text-muted-foreground">
                    {g.items.length} {g.items.length === 1 ? "item" : "itens"} neste dia
                    {first.batchSize > 1 && ` · lote de ${first.batchSize}`}
                  </div>
                </div>
                {batch && first.editorial === "planned" && p.canApprove && (
                  <Button size="xs" disabled={pending} onClick={() => plan(g.campaignId!, "approve", { total: first.batchSize, here: g.items.length })}>
                    Aprovar lote ({first.batchSize})
                  </Button>
                )}
                {batch && first.editorial === "approved" && p.canApprove && (
                  <Button size="xs" disabled={pending} onClick={() => plan(g.campaignId!, "schedule", { total: first.batchSize, here: g.items.length })}>
                    Agendar lote ({first.batchSize})
                  </Button>
                )}
              </div>
              <ul>
                {shown.map((j) => (
                  <li key={j.id} className="border-t">
                    <button
                      type="button"
                      onClick={() => setOpenId(j.id)}
                      className="flex w-full min-w-0 items-center gap-2.5 px-2.5 py-2 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <span className="h-[2.375rem] w-[1.875rem] shrink-0 overflow-hidden rounded-md bg-muted">
                        {j.thumbUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element -- URL assinada temporária
                          <img src={j.thumbUrl} alt="" className="size-full object-cover" />
                        ) : null}
                      </span>
                      <span className="grid min-w-0 flex-1">
                        <span className="truncate text-[0.8125rem] font-medium">{j.media ?? "—"}</span>
                        <span className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground">
                          <span className="font-mono tabular-nums">{j.time}</span>·
                          <NetworkIcon platform={j.platform} className="size-3 shrink-0" decorative />
                          <span className="truncate">{j.account ?? "—"}</span>
                        </span>
                      </span>
                      {j.editorial ? (
                        <Badge variant={j.editorial === "planned" ? "outline" : "secondary"} className={cn(j.editorial === "planned" && "border-dashed text-muted-foreground")}>
                          {EDITORIAL_LABEL[j.editorial]}
                        </Badge>
                      ) : (
                        <JobStatusBadge status={j.status} />
                      )}
                    </button>
                    {p.canEdit && j.editorial && j.campaignId && (
                      <div className="flex flex-wrap gap-1.5 px-2.5 pb-2 pl-[3.25rem]">
                        {!batch && j.editorial === "planned" && p.canApprove && (
                          <Button size="xs" variant="outline" disabled={pending} onClick={() => plan(j.campaignId!, "approve")}>
                            Aprovar
                          </Button>
                        )}
                        {!batch && j.editorial === "approved" && p.canApprove && (
                          <Button size="xs" disabled={pending} onClick={() => plan(j.campaignId!, "schedule")}>
                            Agendar
                          </Button>
                        )}
                        {j.batchSize > 1 ? (
                          <Button size="xs" variant="ghost" disabled={pending} onClick={() => removeItem(j.id)}>
                            Remover do lote
                          </Button>
                        ) : (
                          <Button size="xs" variant="ghost" disabled={pending} onClick={() => plan(j.campaignId!, "cancel")}>
                            Cancelar
                          </Button>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {g.items.length > GROUP_PREVIEW && (
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() =>
                    setExpanded((s) => {
                      const n = new Set(s);
                      if (n.has(g.key)) n.delete(g.key);
                      else n.add(g.key);
                      return n;
                    })
                  }
                  className="w-full border-t py-2 text-center text-[0.8125rem] font-semibold text-primary hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  {open ? "Mostrar menos" : `Mostrar mais ${g.items.length - GROUP_PREVIEW}`}
                </button>
              )}
            </section>
          );
        })}
      </aside>

      <JobSheet slug={p.slug} jobId={openId} onClose={() => setOpenId(null)} canEdit={p.canEdit} displayTz={p.tz} />
    </div>
  );
}

function fmtShort(d: Temporal.PlainDate) {
  return `${String(d.day).padStart(2, "0")}/${String(d.month).padStart(2, "0")}`;
}
