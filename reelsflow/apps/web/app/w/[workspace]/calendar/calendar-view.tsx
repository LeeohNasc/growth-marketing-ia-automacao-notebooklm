"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { NetworkIcon } from "@/components/network-icon";
import { PlatformLabel } from "@/components/platform-label";
import { useMemo, useState, useTransition } from "react";
import { Temporal } from "temporal-polyfill";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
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
import { JobStatusBadge, STATUS_DOT } from "@/components/job-status";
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

const EDITORIAL_LABEL = { planned: "Planejado", approved: "Aprovado" } as const;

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
  ["active", "Saindo agora"],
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

/** Cor do cartão por rede (referências 02/03), só com tons já existentes no tema. */
const NET_TINT: Record<string, string> = {
  instagram: "bg-tint-pink/70 border-tint-pink",
  facebook: "bg-tint-blue/70 border-tint-blue",
  tiktok: "bg-secondary border-border",
  youtube: "bg-destructive/8 border-destructive/15",
};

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
  const plan = async (campaignId: string, action: PlanAction) => {
    // A confirmação fica fora da transição: dentro dela o diálogo só abriria depois da própria ação terminar.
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
        title={`${j.time} · ${j.mediaKind === "image" ? "Imagem" : "Vídeo"} · ${j.media ?? "—"} · ${j.account ?? "—"} · ${j.editorial ? EDITORIAL_LABEL[j.editorial] : JOB_STATUS_LABELS[j.status]}`}
        className={cn(
          "flex w-full min-w-0 items-center gap-1.5 rounded-lg border px-1.5 py-1 text-left text-xs transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          compact
            ? (NET_TINT[j.platform ?? ""] ?? "border-border bg-card")
            : "bg-card shadow-xs hover:bg-accent",
          draggable && "cursor-grab active:cursor-grabbing",
          j.editorial === "planned" && "border-dashed",
          dragId === j.id && "opacity-50",
        )}
      >
        {compact ? (
          <NetworkIcon platform={j.platform} className="size-4" decorative />
        ) : (
          <span
            className={cn(
              "size-2 shrink-0 rounded-full",
              STATUS_DOT[JOB_STATUS_TONE[j.status]],
            )}
            aria-hidden
          />
        )}
        {/* Nome acessível = texto visível + situação (antes um aria-label que não batia com o texto exibido). */}
        <span className="sr-only">
          {j.editorial ? EDITORIAL_LABEL[j.editorial] : JOB_STATUS_LABELS[j.status]}:{" "}
        </span>
        {!compact &&
          (j.thumbUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- URL assinada temporária
            <img
              src={j.thumbUrl}
              alt=""
              className="h-8 w-5 shrink-0 rounded object-cover"
            />
          ) : (
            <span className="h-8 w-5 shrink-0 rounded bg-muted" />
          ))}
        <span className="min-w-0 flex-1">
          {compact ? (
            <>
              <span className="block truncate font-medium">
                {j.media ?? "—"}
              </span>
              <span className="flex items-center gap-1 text-[0.6875rem] text-muted-foreground">
                <span
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    STATUS_DOT[JOB_STATUS_TONE[j.status]],
                  )}
                  aria-hidden
                />
                <span className="tabular-nums">{j.time}</span>
              </span>
            </>
          ) : (
            <span className="flex min-w-0 gap-1">
              <span className="shrink-0 font-medium text-tech">{j.time}</span>{" "}
              <span className="truncate">{j.media ?? "—"}</span>
            </span>
          )}
          {!compact && (
            <span className="flex min-w-0 items-center gap-1 text-muted-foreground">
              <span className="truncate">{j.account}</span>
              {j.platform && (
                <PlatformLabel platform={j.platform} className="shrink-0" />
              )}
            </span>
          )}
        </span>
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
          "grid min-w-0 content-start gap-1 border-b border-r p-1.5",
          opts.minH,
          outside && "bg-muted/40 text-muted-foreground",
          selected === key &&
            p.view !== "day" &&
            "bg-primary-soft/40 ring-2 ring-inset ring-primary/60",
          overDate === key && "bg-info/10 ring-2 ring-inset ring-ring",
        )}
      >
        <button
          type="button"
          onClick={() => setSelected(key)}
          aria-pressed={selected === key}
          aria-label={`Ver publicações de ${d.day}/${d.month}`}
          className={cn(
            "justify-self-end rounded-full text-xs tabular-nums hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            key === p.today
              ? "inline-grid size-6 place-items-center bg-primary font-semibold text-primary-foreground hover:text-primary-foreground"
              : "px-1",
          )}
        >
          {d.day}
        </button>
        {p.canEdit && !past && !outside && (
          <Link
            href={`/w/${p.slug}/create/quick?date=${key}`}
            aria-label={`Criar conteúdo em ${d.day}/${d.month}`}
            title="Criar conteúdo neste dia"
            className="-mt-7 inline-grid size-6 place-items-center justify-self-start rounded-full text-muted-foreground opacity-60 hover:bg-accent hover:text-primary hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Plus className="size-3.5" aria-hidden />
          </Link>
        )}
        {shown.map((j) => chip(j, opts.compact))}
        {opts.maxItems && list.length > opts.maxItems && (
          <button
            type="button"
            className="text-left text-xs font-medium text-primary-on-tint hover:underline"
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
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${selected}T12:00:00Z`));

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="grid min-w-0 gap-3 rounded-2xl border bg-card p-4 shadow-card sm:p-5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1">
            <Button
              size="icon"
              variant="outline"
              onClick={() => step(-1)}
              aria-label="Anterior"
            >
              <ChevronLeft />
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => go({ date: p.today })}
            >
              Hoje
            </Button>
            <Button
              size="icon"
              variant="outline"
              onClick={() => step(1)}
              aria-label="Próximo"
            >
              <ChevronRight />
            </Button>
          </div>
          <h2 className="text-card-title">
            {title.charAt(0).toUpperCase() + title.slice(1)}
          </h2>
          <div
            className="ml-auto flex rounded-xl bg-secondary p-1"
            role="group"
            aria-label="Visualização"
          >
            {VIEWS.map(([v, l]) => (
              <Button
                key={v}
                size="sm"
                variant="ghost"
                className={cn(
                  "h-8 rounded-lg",
                  p.view === v &&
                    "bg-card font-semibold text-primary-on-tint shadow-xs hover:bg-card",
                )}
                aria-pressed={p.view === v}
                onClick={() => go({ view: v })}
              >
                {l}
              </Button>
            ))}
          </div>
        </div>
        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-label="Filtros"
        >
          <div className="grid gap-1">
            <Label htmlFor="cal-status" className="sr-only">
              Situação
            </Label>
            <NativeSelect
              id="cal-status"
              value={p.filters.status}
              onChange={(e) => go({ status: e.target.value })}
              className="h-9 w-auto"
            >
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
            <NativeSelect
              id="cal-campaign"
              value={p.filters.campaign}
              onChange={(e) => go({ campaign: e.target.value })}
              className="h-9 w-auto"
            >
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
            <NativeSelect
              id="cal-account"
              value={p.filters.account}
              onChange={(e) => go({ account: e.target.value })}
              className="h-9 w-auto"
            >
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

        <p className="min-h-5 text-sm" role="status">
          {pending ? (
            <span className="text-muted-foreground">Salvando…</span>
          ) : (
            msg && (
              <span className={msg.ok ? "text-success" : "text-destructive"}>
                {msg.text}
              </span>
            )
          )}
        </p>

        {/* Celular: mês e semana viram agenda (lista por dia); a grade de 7 colunas não cabe em 390 px. */}
        {(p.view === "month" || p.view === "week") && (
          <div className="grid gap-4 sm:hidden">
            {agendaDays.length === 0 && (
              <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
                Nenhuma publicação neste período.
              </p>
            )}
            {agendaDays.map((d) => (
              <section key={d.toString()} className="grid gap-2">
                <h3 className="text-sm font-medium">
                  {new Intl.DateTimeFormat("pt-BR", {
                    weekday: "long",
                    day: "numeric",
                    month: "long",
                    timeZone: "UTC",
                  }).format(new Date(`${d}T12:00:00Z`))}
                  {d.toString() === p.today && (
                    <span className="ml-2 text-xs font-normal text-primary">
                      hoje
                    </span>
                  )}
                </h3>
                <div className="grid gap-1">
                  {byDate.get(d.toString())!.map((j) => chip(j))}
                </div>
              </section>
            ))}
          </div>
        )}

        {p.view === "month" && (
          <div
            className="relative hidden overflow-x-auto rounded-xl border-l border-t sm:block"
            tabIndex={0}
            role="region"
            aria-label="Calendário do mês"
          >
            <div className="grid min-w-[720px] grid-cols-[repeat(7,minmax(0,1fr))] bg-card">
              {WEEK.map((w) => (
                <div
                  key={w}
                  className="border-b border-r px-2 py-2 text-center text-xs font-medium text-muted-foreground"
                >
                  {w}
                </div>
              ))}
              {days.map((d) =>
                dayCell(d, { maxItems: 3, compact: true, minH: "min-h-28" }),
              )}
            </div>
          </div>
        )}

        {p.view === "week" && (
          <div
            className="relative hidden overflow-x-auto rounded-xl border-l border-t sm:block"
            tabIndex={0}
            role="region"
            aria-label="Calendário da semana"
          >
            <div className="grid min-w-[840px] grid-cols-[repeat(7,minmax(0,1fr))] bg-card">
              {days.map((d, i) => (
                <div
                  key={d.toString()}
                  className="border-b border-r bg-muted/40 px-2 py-1 text-xs font-medium text-muted-foreground"
                >
                  {WEEK[i]} {d.day}/{d.month}
                </div>
              ))}
              {days.map((d) => dayCell(d, { minH: "min-h-80" }))}
            </div>
          </div>
        )}

        {p.view === "day" && (
          <div className="rounded-xl border">
            {dayCell(days[0]!, { minH: "min-h-40" })}
          </div>
        )}

        {p.view === "list" && (
          <div className="grid gap-4">
            {days.filter((d) => byDate.has(d.toString())).length === 0 && (
              <p className="rounded-xl border border-dashed p-10 text-center text-muted-foreground">
                Nenhuma publicação nos próximos 30 dias.
              </p>
            )}
            {days
              .filter((d) => byDate.has(d.toString()))
              .map((d) => (
                <section key={d.toString()} className="grid gap-2">
                  <h3 className="text-sm font-medium capitalize">
                    {new Intl.DateTimeFormat("pt-BR", {
                      dateStyle: "full",
                      timeZone: "UTC",
                    }).format(new Date(`${d}T12:00:00Z`))}
                  </h3>
                  <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
                    {byDate.get(d.toString())!.map((j) => chip(j))}
                  </div>
                </section>
              ))}
          </div>
        )}
      </div>

      {/* Painel do dia selecionado + legenda (referência 02). */}
      <aside
        aria-labelledby="cal-day-title"
        className="grid gap-4 rounded-2xl border bg-card p-5 shadow-card xl:sticky xl:top-6"
      >
        <div>
          <h2
            id="cal-day-title"
            className="text-card-title first-letter:uppercase"
          >
            {selTitle}
          </h2>
          <p className="text-sm text-muted-foreground">
            {selJobs.length === 0
              ? "Nenhuma publicação"
              : `${selJobs.length} ${selJobs.length === 1 ? "publicação" : "publicações"}`}
            {selDate.equals(Temporal.PlainDate.from(p.today)) && " · hoje"}
          </p>
          {p.canEdit &&
            Temporal.PlainDate.compare(selDate, Temporal.PlainDate.from(p.today)) >= 0 && (
              <Button asChild size="sm" className="mt-3">
                <Link href={`/w/${p.slug}/create/quick?date=${selected}`}>
                  <Plus aria-hidden /> Criar conteúdo neste dia
                </Link>
              </Button>
            )}
        </div>
        {selJobs.length > 0 && (
          <ul className="grid gap-1">
            {selJobs.map((j) => (
              <li key={j.id}>
                <button
                  type="button"
                  onClick={() => setOpenId(j.id)}
                  className="flex w-full min-w-0 items-center gap-3 rounded-xl p-1.5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="relative grid size-11 shrink-0 place-items-center overflow-hidden rounded-lg bg-muted">
                    {j.thumbUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- URL assinada temporária
                      <img
                        src={j.thumbUrl}
                        alt=""
                        className="size-full object-cover"
                      />
                    ) : null}
                  </span>
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="truncate text-sm font-medium">
                      {j.media ?? "—"}
                    </span>
                    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                      <span className="tabular-nums">{j.time}</span>
                      {j.platform && (
                        <>
                          ·{" "}
                          <PlatformLabel
                            platform={j.platform}
                            className="truncate"
                          />
                        </>
                      )}
                    </span>
                    <span>
                      {j.editorial ? (
                        <span
                          className={cn(
                            "inline-flex rounded-full border px-2 py-0.5 text-xs font-medium",
                            j.editorial === "planned"
                              ? "border-dashed text-muted-foreground"
                              : "border-success/40 bg-success/10 text-success",
                          )}
                        >
                          {EDITORIAL_LABEL[j.editorial]}
                        </span>
                      ) : (
                        <JobStatusBadge status={j.status} />
                      )}
                    </span>
                  </span>
                </button>
                {p.canEdit && j.editorial && j.campaignId && (
                  <div className="flex flex-wrap gap-1.5 pb-1 pl-[3.75rem]">
                    {j.editorial === "planned" && p.canApprove && (
                      <Button size="sm" variant="outline" disabled={pending} onClick={() => plan(j.campaignId!, "approve")}>
                        {j.batchSize > 1 ? `Aprovar lote (${j.batchSize})` : "Aprovar"}
                      </Button>
                    )}
                    {j.editorial === "approved" && p.canApprove && (
                      <Button size="sm" disabled={pending} onClick={() => plan(j.campaignId!, "schedule")}>
                        {j.batchSize > 1 ? `Agendar lote (${j.batchSize})` : "Agendar"}
                      </Button>
                    )}
                    {j.batchSize > 1 ? (
                      <Button size="sm" variant="ghost" disabled={pending} onClick={() => removeItem(j.id)}>
                        Remover do lote
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" disabled={pending} onClick={() => plan(j.campaignId!, "cancel")}>
                        Cancelar
                      </Button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <ul
          className="grid gap-2 border-t pt-4 text-sm text-muted-foreground"
          aria-label="Legenda das situações"
        >
          {(
            ["neutral", "progress", "success", "warning", "danger"] as const
          ).map((t) => (
            <li key={t} className="flex items-center gap-2">
              <span
                className={cn("size-2.5 rounded-full", STATUS_DOT[t])}
                aria-hidden
              />
              {
                {
                  neutral: "Agendada, rascunho ou cancelada",
                  progress: "Em andamento",
                  success: "Publicada",
                  warning: "Atenção",
                  danger: "Falha",
                }[t]
              }
            </li>
          ))}
        </ul>
      </aside>

      <JobSheet
        slug={p.slug}
        jobId={openId}
        onClose={() => setOpenId(null)}
        canEdit={p.canEdit}
        displayTz={p.tz}
      />
    </div>
  );
}

function fmtShort(d: Temporal.PlainDate) {
  return `${String(d.day).padStart(2, "0")}/${String(d.month).padStart(2, "0")}`;
}
