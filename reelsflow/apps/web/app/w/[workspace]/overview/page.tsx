import type { Metadata } from "next";
import Link from "next/link";
import { Temporal } from "temporal-polyfill";
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  Circle,
  ClipboardCheck,
  Clapperboard,
  HardDrive,
  KeyRound,
  Layers,
  Newspaper,
  PauseCircle,
  Plus,
  Send,
  ServerCrash,
  TriangleAlert,
  Users,
} from "lucide-react";
import { can, dailyGains, formatBytes, goalsSummary, journeySteps, normalizeGoals, periodTotal, personalizedShortcuts, type ContentMetric } from "@reelsflow/domain";
import { GoalsDialog } from "@/components/experience/goals-dialog";
import { GoalsPicker } from "@/components/experience/goals-picker";
import { JourneyStrip } from "@/components/experience/journey-strip";
import { PersonalShortcuts } from "@/components/experience/personal-shortcuts";
import { NetworkIcon } from "@/components/network-icon";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { loadContentAnalytics, resolvePeriod } from "@/lib/content-analytics";
import { STATUS_GROUPS, listJobs, type JobListItem } from "@/lib/jobs";
import { storageCapacity } from "@/lib/limits";
import { getProfile, listMyWorkspaces, requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { createCardAction, createStudioAction } from "../create/actions";
import { PerfChart } from "./perf-chart";
import { PeriodMenu } from "./period-menu";

export const metadata: Metadata = { title: "Início" };

type Entitlements = {
  plan_name: string | null;
  limits: Record<string, number>;
  usage: { storage_bytes: number; accounts_total: number };
  quotas: Record<string, { used: number; limit: number | null }>;
};

const ENGAGEMENT: ContentMetric[] = ["likes", "comments", "shares"];
const compactFmt = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
const intFmt = new Intl.NumberFormat("pt-BR");
const pctFmt = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

/** Número curto no padrão brasileiro ("128,4 mil"); abaixo de mil, inteiro completo. */
function short(v: number): string {
  return v < 1_000 ? intFmt.format(v) : compactFmt.format(v);
}

/** Soma de métricas no período; null quando nenhuma tem dado. */
function sumTotals(...vals: (number | null)[]): number | null {
  const known = vals.filter((v): v is number => v !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
}

type OpAnalytics = { published: number; failed: number; by_day: { day: string; published: number; failed: number }[] };

/** Diferença absoluta com sinal ("+5", "−1,2 mil"); null sem base de comparação. */
function signed(cur: number | null, prev: number | null): string | null {
  if (cur === null || prev === null) return null;
  const d = cur - prev;
  return `${d >= 0 ? "+" : "−"}${short(Math.abs(d))}`;
}

/** Minigráfico de linha (sem eixos) para os indicadores. Valores nulos contam como zero; só desenha com 2+ pontos e algum valor. */
function Spark({ values, color, label }: { values: (number | null)[]; color: string; label: string }) {
  const v = values.map((x) => x ?? 0);
  const max = Math.max(...v);
  if (v.length < 2 || max <= 0) return <div className="mt-2 h-8" aria-hidden />;
  const pts = v.map((y, i) => `${((i / (v.length - 1)) * 120).toFixed(1)},${(32 - (y / max) * 28).toFixed(1)}`).join(" ");
  return (
    <svg viewBox="0 0 120 34" preserveAspectRatio="none" className="mt-2 h-8 w-full" role="img" aria-label={label}>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

/** Instante (ms) daqui a `n` dias. */
function inDays(n: number): number {
  return Date.now() + n * 86_400_000;
}

/** Worker sem sinal há mais de 5 minutos. */
function isStale(lastSeen: string | null): boolean {
  return !lastSeen || Date.now() - Date.parse(lastSeen) > 5 * 60_000;
}

export default async function OverviewPage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ dias?: string }> }) {
  const { workspace: slug } = await params;
  const sp = await searchParams;
  const { user, workspace, role } = await requireWorkspace(slug);
  const supabase = await createClient();
  const tz = workspace.default_timezone;
  const ws = workspace.id;
  const head = { count: "exact" as const, head: true };
  const canCreate = can(role, "editContent");
  const canApprove = can(role, "approveContent");

  // Período dos indicadores e do gráfico (padrão 7 dias) e período anterior de mesmo tamanho para comparação.
  const days = [7, 30, 90].includes(Number(sp.dias)) ? Number(sp.dias) : 7;
  const period = resolvePeriod(tz, { days: String(days) });
  const prevTo = Temporal.PlainDate.from(period.fromDay).subtract({ days: 1 });
  const prevFrom = prevTo.subtract({ days: days - 1 });
  const prev = resolvePeriod(tz, { from: prevFrom.toString(), to: prevTo.toString() });
  const both = resolvePeriod(tz, { from: prevFrom.toString(), to: period.toDay });

  // Janela "Próximos 7 dias": de hoje 00:00 a hoje+7 00:00 no fuso do workspace.
  const today = Temporal.Now.plainDateISO(tz);
  const weekStart = today.toZonedDateTime({ timeZone: tz }).toInstant().toString();
  const weekEnd = today.add({ days: 7 }).toZonedDateTime({ timeZone: tz }).toInstant().toString();
  const tomorrowStart = today.add({ days: 1 }).toZonedDateTime({ timeZone: tz }).toInstant().toString();

  const [opNow, opPrev, problems, review, planned, accounts, needsReauth, week, lastSeen, scheduledCount, realAccounts, anyMedia, anyJob, ent, content, profile, cap, anyProject, anyExported, myWorkspaces] = await Promise.all([
    supabase.rpc("publication_analytics", { p_workspace: ws, p_from: period.fromIso, p_to: period.toIso }),
    supabase.rpc("publication_analytics", { p_workspace: ws, p_from: prev.fromIso, p_to: prev.toIso }),
    supabase.from("publication_jobs").select("id", head).eq("workspace_id", ws).in("status", ["failed_permanent", "needs_review", "uncertain"]),
    supabase.from("publication_jobs").select("id", head).eq("workspace_id", ws).eq("status", "needs_review"),
    // Planejadas (rascunho de agendamento) ainda futuras: aguardam aprovação de quem pode agendar.
    supabase.from("publication_jobs").select("id, campaigns!inner(editorial_status)", head).eq("workspace_id", ws).eq("status", "draft").eq("campaigns.editorial_status", "planned").gte("scheduled_at", new Date().toISOString()),
    supabase.from("social_accounts").select("id, display_name, platform, status, paused, token_expires_at").eq("workspace_id", ws).order("created_at"),
    supabase.from("social_accounts").select("display_name").eq("workspace_id", ws).eq("status", "needs_reauth"),
    listJobs(ws, { statuses: STATUS_GROUPS.all!.statuses, from: weekStart, to: weekEnd, limit: 300 }),
    supabase.rpc("worker_last_seen"),
    supabase.from("publication_jobs").select("id", head).eq("workspace_id", ws).in("status", ["scheduled", "queued"]),
    // Primeiros passos: só contas reais contam como "rede conectada" (simuladas são de teste).
    supabase.from("social_accounts").select("id", head).eq("workspace_id", ws).neq("platform", "mock").neq("status", "disconnected"),
    supabase.from("media_assets").select("id", head).eq("workspace_id", ws).is("deleted_at", null),
    supabase.from("publication_jobs").select("id", head).eq("workspace_id", ws).neq("status", "cancelled"),
    supabase.rpc("workspace_entitlements", { p_workspace: ws }),
    loadContentAnalytics(ws, both),
    getProfile(user.id),
    storageCapacity(ws),
    // V6.0: progresso da jornada (só sinais reais)
    supabase.from("studio_projects").select("id", head).eq("workspace_id", ws),
    supabase.from("studio_projects").select("id", head).eq("workspace_id", ws).not("rendered_media_id", "is", null),
    listMyWorkspaces(user.id),
  ]);

  // ——— Saudação e resumo do dia ———
  const hour = Temporal.Now.zonedDateTimeISO(tz).hour;
  const greet = hour < 5 ? "Boa noite" : hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
  const firstName = (profile?.display_name ?? "").trim().split(/\s+/)[0] ?? "";
  const dateLine = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: tz }).format(new Date());
  const weekItems = week.items;
  // Planejado (draft) não vai ao ar sozinho: não entra em "publicações hoje".
  const todayCount = weekItems.filter((j) => j.scheduled_at < tomorrowStart && j.status !== "draft").length;
  const scheduledWeek = weekItems.filter((j) => j.status === "scheduled" || j.status === "queued").length;
  const plural = (n: number, one: string, many: string) => `${intFmt.format(n)} ${n === 1 ? one : many}`;
  const summary = `${dateLine.charAt(0).toUpperCase()}${dateLine.slice(1)} · ${plural(todayCount, "publicação hoje", "publicações hoje")}, ${plural(scheduledWeek, "agendada", "agendadas")} nos próximos 7 dias.`;

  // ——— Indicadores (somente dados reais; "—" quando não há métrica) ———
  const total = (m: ContentMetric, p: typeof period) => periodTotal(content.all, content.snapshots, m, p.fromDay, p.toDay).value;
  const viewsNow = total("views", period);
  const viewsPrev = total("views", prev);
  const engNow = sumTotals(...ENGAGEMENT.map((m) => total(m, period)));
  const engPrev = sumTotals(...ENGAGEMENT.map((m) => total(m, prev)));
  const op = (opNow.data as OpAnalytics | null) ?? null;
  const opP = (opPrev.data as OpAnalytics | null) ?? null;
  const finished = (op?.published ?? 0) + (op?.failed ?? 0);
  const successRate = finished ? (op!.published / finished) * 100 : null;
  const accountList = accounts.data ?? [];
  const connected = accountList.filter((a) => a.status !== "disconnected");

  // ——— Gráfico e minigráficos: ganho diário no período ———
  const dayList = dailyGains(content.all, content.snapshots, ["reach"], period.fromDay, period.toDay).map((d) => d.day);
  const series = [
    { key: "reach", label: "Alcance", color: "var(--chart-1)", values: dailyGains(content.all, content.snapshots, ["reach"], period.fromDay, period.toDay).map((d) => d.value) as (number | null)[] },
    { key: "eng", label: "Engajamento", color: "var(--chart-2)", values: dailyGains(content.all, content.snapshots, ENGAGEMENT, period.fromDay, period.toDay).map((d) => d.value) as (number | null)[] },
    { key: "views", label: "Visualizações", color: "var(--chart-3)", values: dailyGains(content.all, content.snapshots, ["views"], period.fromDay, period.toDay).map((d) => d.value) as (number | null)[] },
  ];
  // Dias depois da última coleta de métricas ainda não foram sincronizados: sem dado (null), nunca zero.
  const lastSnap = content.snapshots.reduce((m, x) => (x.day > m ? x.day : m), "");
  for (const s of series) s.values = s.values.map((v, i) => (dayList[i]! > lastSnap ? null : v));
  const hasChartData = series.some((s) => s.values.some((v) => v !== null && v > 0));
  const dayShort = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "UTC" });
  const dayLong = new Intl.DateTimeFormat("pt-BR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const weekdayFmt = new Intl.DateTimeFormat("pt-BR", { weekday: "short", timeZone: "UTC" });
  const labels = dayList.map((d) => {
    const dt = new Date(`${d}T12:00:00Z`);
    if (days !== 7) return dayShort.format(dt);
    const w = weekdayFmt.format(dt).replace(".", "");
    return w.charAt(0).toUpperCase() + w.slice(1);
  });
  const fullLabels = dayList.map((d) => dayLong.format(new Date(`${d}T12:00:00Z`)));
  const scopeMissing = content.sync.some((x) => x.status === "needs_analytics_scope");
  const pubByDay = new Map((op?.by_day ?? []).map((d) => [d.day, d.published]));
  const pubSeries = dayList.map((d) => pubByDay.get(d) ?? 0);
  const valuesOf = (k: string) => series.find((s) => s.key === k)!.values;

  type Kpi = { key: string; label: string; value: string; delta: string | null; note: string; href: string; spark?: { values: (number | null)[]; color: string }; bar?: number };
  const kpis: Kpi[] = [
    { key: "pub", label: `Publicadas · ${days} dias`, value: op ? intFmt.format(op.published) : "—", delta: op && opP ? signed(op.published, opP.published) : null, note: !op ? "dados de publicação indisponíveis" : opP ? `vs. ${days} dias anteriores (${intFmt.format(opP.published)})` : "", href: "history", spark: { values: pubSeries, color: "var(--chart-1)" } },
    { key: "views", label: "Visualizações", value: viewsNow === null ? "—" : short(viewsNow), delta: signed(viewsNow, viewsPrev), note: viewsNow === null ? "sem métricas no período" : "vs. período anterior", href: "analytics", spark: { values: valuesOf("views"), color: "var(--chart-3)" } },
    { key: "eng", label: "Engajamento", value: engNow === null ? "—" : short(engNow), delta: signed(engNow, engPrev), note: engNow === null ? "sem métricas no período" : "curtidas, comentários e compartilhamentos", href: "analytics", spark: { values: valuesOf("eng"), color: "var(--chart-2)" } },
    { key: "rate", label: "Taxa de sucesso", value: successRate === null ? "—" : `${pctFmt.format(successRate)}%`, delta: null, note: successRate === null ? "nenhuma publicação finalizada no período" : `${intFmt.format(op!.published)} de ${intFmt.format(finished)} sem falha definitiva`, href: "analytics", bar: successRate ?? undefined },
  ];

  // ——— Próximos 7 dias ———
  const dayKey = (iso: string) => Temporal.Instant.from(iso).toZonedDateTimeISO(tz).toPlainDate().toString();
  const time = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: tz });
  const byDay = new Map<string, JobListItem[]>();
  for (const j of weekItems) {
    const k = dayKey(j.scheduled_at);
    byDay.set(k, [...(byDay.get(k) ?? []), j]);
  }
  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const d = today.add({ days: i });
    const w = weekdayFmt.format(new Date(`${d.toString()}T12:00:00Z`)).replace(".", "");
    return { date: d.toString(), weekday: w, day: d.day, items: byDay.get(d.toString()) ?? [], isToday: i === 0 };
  });
  const PROBLEM = new Set(["failed_retryable", "failed_permanent", "uncertain", "needs_review"]);

  // ——— Uso do plano (somente o que o backend informa) ———
  const e = (ent.data as Entitlements | null) ?? null;
  const usage = e
    ? [
        { key: "pub", icon: CalendarDays, label: "Publicações no mês", used: e.quotas.publications_month?.used ?? null, limit: e.quotas.publications_month?.limit ?? null, fmt: intFmt.format },
        { key: "storage", icon: HardDrive, label: "Armazenamento", used: cap?.used_bytes ?? e.usage.storage_bytes, limit: cap ? cap.limit_bytes : typeof e.limits.storage_bytes === "number" ? e.limits.storage_bytes : null, fmt: formatBytes },
        { key: "acc", icon: Users, label: "Contas conectadas", used: e.usage.accounts_total, limit: typeof e.limits.social_accounts === "number" ? e.limits.social_accounts : null, fmt: intFmt.format },
      ].filter((u) => u.used !== null)
    : [];

  // ——— Precisa da sua ação (só sinais reais do banco) ———
  const soon = inDays(7);
  const expiring = accountList.filter((a) => a.status === "active" && a.token_expires_at && Date.parse(a.token_expires_at) < soon);
  const pausedAccounts = accountList.filter((a) => a.paused && a.status !== "disconnected");
  const workerStale = (scheduledCount.count ?? 0) > 0 && isStale(lastSeen.data);
  const plannedCount = planned.count ?? 0;
  type Attention = { key: string; tone: "destructive" | "warning" | "info" | "primary"; icon: typeof TriangleAlert; title: string; detail: string; href: string | null; cta: string | null };
  const attention: Attention[] = [];
  if (workerStale) attention.push({ key: "worker", tone: "destructive", icon: ServerCrash, title: "Processador de publicações sem sinal", detail: "Há mais de 5 minutos. O que está agendado não sai até ele voltar; o que passar da tolerância vai para revisão.", href: "queue?group=upcoming", cta: "Ver fila" });
  if ((problems.count ?? 0) > 0) attention.push({ key: "problems", tone: "destructive", icon: TriangleAlert, title: `${problems.count} ${problems.count === 1 ? "publicação com problema" : "publicações com problema"}`, detail: (review.count ?? 0) > 0 ? `${review.count} aguardando sua revisão. Nada foi publicado nelas.` : "Falharam ou têm resultado incerto.", href: "queue?group=problems", cta: "Revisar" });
  if (plannedCount > 0) attention.push({ key: "planned", tone: "primary", icon: ClipboardCheck, title: `${plannedCount} ${plannedCount === 1 ? "item planejado aguarda" : "itens planejados aguardam"} aprovação`, detail: canApprove ? "Planejado não é publicado até ser aprovado e agendado." : "Um administrador precisa aprovar para que sejam agendados.", href: canApprove ? "calendar?view=list&status=planned" : null, cta: canApprove ? "Ver e aprovar" : null });
  if ((needsReauth.data?.length ?? 0) > 0) attention.push({ key: "reauth", tone: "warning", icon: KeyRound, title: "Reconectar " + needsReauth.data!.map((a) => a.display_name).join(", "), detail: "A autorização expirou. As publicações dessas contas estão aguardando.", href: "accounts", cta: "Reconectar" });
  if (expiring.length > 0) attention.push({ key: "expiring", tone: "warning", icon: KeyRound, title: `Autorização vence em até 7 dias: ${expiring.map((a) => a.display_name).join(", ")}`, detail: "Reconecte antes do vencimento para não interromper publicações.", href: "accounts", cta: "Ver contas" });
  if (workspace.queue_paused) attention.push({ key: "queue", tone: "warning", icon: PauseCircle, title: "Fila de publicação pausada", detail: "Nada é publicado enquanto a fila estiver pausada.", href: "queue", cta: "Abrir Publicações" });
  if (pausedAccounts.length > 0) attention.push({ key: "paused", tone: "warning", icon: PauseCircle, title: `${pausedAccounts.length} ${pausedAccounts.length === 1 ? "conta pausada" : "contas pausadas"}`, detail: `${pausedAccounts.map((a) => a.display_name).join(", ")}. Publicações nelas ficam paradas.`, href: "accounts", cta: "Ver contas" });
  const toneCls = { destructive: "text-destructive bg-destructive/10", warning: "text-warning bg-warning/12", info: "text-info bg-info/10", primary: "text-primary-on-tint bg-primary-soft" };

  // ——— Primeiros passos (workspace novo) ———
  const steps = [
    { done: true, title: "Criar o workspace", hint: `${workspace.name} está pronto.`, href: null, cta: null },
    { done: (realAccounts.count ?? 0) > 0, title: "Conectar uma rede social", hint: "Instagram, Facebook, TikTok ou YouTube. Se nenhuma opção de conexão estiver disponível para você, a conexão é feita pela equipe do Zellon AI; enquanto isso, você pode enviar vídeos e montar rascunhos.", href: "accounts", cta: "Ver contas" },
    { done: (anyMedia.count ?? 0) > 0, title: "Enviar um vídeo", hint: "Arraste um ou vários arquivos para a biblioteca.", href: "library?enviar=1", cta: "Enviar vídeos" },
    { done: (anyJob.count ?? 0) > 0, title: "Agendar a primeira publicação", hint: "Sem conta conectada, ela fica salva como rascunho.", href: "create/quick", cta: "Publicação rápida" },
  ];
  const doneCount = steps.filter((x) => x.done).length;
  const brandNew = (anyMedia.count ?? 0) === 0 && (anyJob.count ?? 0) === 0 && accountList.length === 0;
  const nextStep = steps.find((x) => !x.done);
  const showSteps = doneCount < steps.length;

  // ——— V6.0: objetivos (opcionais) → atalhos e jornada, só com telas existentes e permitidas ———
  const goals = normalizeGoals(user.user_metadata?.zellon_goals);
  const goalsAnswered = user.user_metadata?.zellon_goals_answered === true;
  const xp = { role, seats: typeof e?.limits.seats === "number" ? e.limits.seats : null, workspaceCount: myWorkspaces.length };
  const personal = goals.length ? personalizedShortcuts(goals, xp) : [];
  const journey = journeySteps(xp, { media: (anyMedia.count ?? 0) > 0, projects: (anyProject.count ?? 0) > 0, exported: (anyExported.count ?? 0) > 0, scheduled: (anyJob.count ?? 0) > 0 });
  const personalCard = personal.length > 0 && (
    <Card className="rounded-2xl p-5 shadow-card" data-testid="personal-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-card-title">Atalhos para você</h2>
          <p className="truncate text-xs text-muted-foreground">{goalsSummary(goals)}</p>
        </div>
        <GoalsDialog initial={goals} />
      </div>
      <PersonalShortcuts slug={slug} items={personal} />
    </Card>
  );

  const accStatus = (a: (typeof accountList)[number]) =>
    a.status === "needs_reauth" ? { label: "Reconectar", cls: "bg-warning/12 text-warning" } : a.paused ? { label: "Pausada", cls: "bg-warning/12 text-warning" } : a.status === "active" ? { label: "Ativa", cls: "bg-success/10 text-success" } : { label: "Inativa", cls: "bg-muted text-muted-foreground" };

  return (
    <div className="grid max-w-page gap-6">
      <PageHeader
        title="Início"
        description={`${greet}${firstName ? `, ${firstName}` : ""}. ${summary}`}
        tabs={false}
        actions={
          canCreate && (
            <>
              <Button asChild variant="outline">
                <Link href={`/w/${slug}/create/batch`}>
                  <Layers aria-hidden /> Planejar em lote
                </Link>
              </Button>
              <Button asChild>
                <Link href={`/w/${slug}/create/quick`}>
                  <Plus aria-hidden /> Nova publicação
                </Link>
              </Button>
            </>
          )
        }
      />

      {!goalsAnswered && (
        <Card className="rounded-2xl p-5 shadow-card" data-testid="goals-prompt">
          <h2 className="text-card-title">Como você vai usar a Zellon? <span className="text-sm font-normal text-muted-foreground">(opcional)</span></h2>
          <p className="mb-3 mt-1 text-sm text-muted-foreground">Escolha um ou mais objetivos para ver atalhos sob medida. Dá para mudar depois em “Personalizar” ou em Minha conta.</p>
          <GoalsPicker initial={goals} allowDismiss />
        </Card>
      )}

      {!brandNew && canCreate && <JourneyStrip slug={slug} steps={journey} />}

      {brandNew && personalCard}

      {!brandNew && (
        <>
          <section aria-label="Indicadores" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {kpis.map((k) => (
              <Link
                key={k.key}
                href={`/w/${slug}/${k.href}`}
                className="grid min-w-0 content-start gap-1 rounded-2xl border bg-card px-5 pb-3 pt-4 shadow-card transition-[border-color,box-shadow] hover:border-border-strong hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="text-sm font-medium text-foreground/85">{k.label}</span>
                <span className="text-metric leading-tight text-foreground">{k.value}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {k.delta && <span className={cn("font-semibold", k.delta.startsWith("−") ? "text-destructive" : "text-success")}>{k.delta}</span>} {k.note}
                </span>
                {k.spark && <Spark values={k.spark.values} color={k.spark.color} label={`Evolução diária de ${k.label.toLowerCase()}`} />}
                {k.bar !== undefined && (
                  <div className="mb-2 mt-5 h-1.5 overflow-hidden rounded-full bg-track" aria-hidden>
                    <div className="h-full rounded-full bg-primary" style={{ width: `${k.bar}%` }} />
                  </div>
                )}
              </Link>
            ))}
          </section>

          <div className="grid gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <Card className="min-w-0 rounded-2xl p-5 shadow-card sm:p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-card-title">Desempenho</h2>
                <PeriodMenu base={`/w/${slug}/overview`} days={days} />
              </div>
              {hasChartData ? (
                <PerfChart labels={labels} fullLabels={fullLabels} series={series} caption={`Ganho diário de alcance, engajamento e visualizações, ${period.label}`} />
              ) : (
                <div className="grid min-h-60 place-items-center rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                  <p className="max-w-sm">
                    {scopeMissing ? "Métricas indisponíveis: a conexão da conta na Zernio ainda não inclui a permissão de métricas." : `Ainda não há métricas sincronizadas ${period.label}. Nenhum número é estimado.`}
                  </p>
                </div>
              )}
              <Link href={`/w/${slug}/analytics`} className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-primary-on-tint hover:underline">
                Ver resultados completos <ArrowRight className="size-4" aria-hidden />
              </Link>
            </Card>

            <div className="grid min-w-0 content-start gap-5">
              {personalCard}
              {!personal.length && canCreate && (
                <Card className="rounded-2xl p-5 shadow-card">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-card-title">Atalhos</h2>
                    {goalsAnswered && <GoalsDialog initial={goals} />}
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2.5">
                    <Link href={`/w/${slug}/create/quick`} className="flex min-w-0 items-center gap-2.5 rounded-xl border p-3 text-sm font-medium transition-colors hover:bg-accent">
                      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-on-tint"><Send className="size-4" aria-hidden /></span>
                      <span className="min-w-0">Publicação rápida</span>
                    </Link>
                    <Link href={`/w/${slug}/create/batch`} className="flex min-w-0 items-center gap-2.5 rounded-xl border p-3 text-sm font-medium transition-colors hover:bg-accent">
                      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-on-tint"><Layers className="size-4" aria-hidden /></span>
                      <span className="min-w-0">Planejar em lote</span>
                    </Link>
                    <form action={createStudioAction} className="contents">
                      <input type="hidden" name="slug" value={slug} />
                      <button type="submit" className="flex min-w-0 items-center gap-2.5 rounded-xl border p-3 text-left text-sm font-medium transition-colors hover:bg-accent">
                        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-on-tint"><Clapperboard className="size-4" aria-hidden /></span>
                        <span className="min-w-0">Editar vídeo</span>
                      </button>
                    </form>
                    <form action={createCardAction} className="contents">
                      <input type="hidden" name="slug" value={slug} />
                      <button type="submit" className="flex min-w-0 items-center gap-2.5 rounded-xl border p-3 text-left text-sm font-medium transition-colors hover:bg-accent">
                        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-on-tint"><Newspaper className="size-4" aria-hidden /></span>
                        <span className="min-w-0">Card Editorial</span>
                      </button>
                    </form>
                  </div>
                </Card>
              )}

              <Card className="rounded-2xl p-5 shadow-card">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-card-title">Contas conectadas</h2>
                  <Link href={`/w/${slug}/accounts`} className="text-sm font-medium text-primary-on-tint hover:underline">Gerenciar</Link>
                </div>
                {connected.length === 0 ? (
                  <p className="mt-3 text-sm text-muted-foreground">Nenhuma rede conectada.</p>
                ) : (
                  <ul className="mt-3 grid gap-2">
                    {connected.slice(0, 5).map((a) => {
                      const st = accStatus(a);
                      return (
                        <li key={a.id} className="flex min-w-0 items-center gap-2.5 text-sm">
                          <NetworkIcon platform={a.platform} className="size-5 shrink-0" />
                          <span className="min-w-0 flex-1 truncate">{a.display_name}</span>
                          <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium", st.cls)}>{st.label}</span>
                        </li>
                      );
                    })}
                    {connected.length > 5 && <li className="text-xs text-muted-foreground">e mais {connected.length - 5}</li>}
                  </ul>
                )}
              </Card>

              <Card className="rounded-2xl p-5 shadow-card">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-card-title">{e?.plan_name ? `Plano ${e.plan_name}` : "Uso do plano"}</h2>
                  <Link href={`/w/${slug}/billing`} className="text-sm font-medium text-primary-on-tint hover:underline">Gerenciar</Link>
                </div>
                {usage.length === 0 ? (
                  <p className="mt-3 text-sm text-muted-foreground">Não foi possível carregar o uso do plano agora.</p>
                ) : (
                  <ul className="mt-3 grid gap-3">
                    {usage.map((u) => {
                      const pct = u.limit ? Math.min(100, (u.used! / u.limit) * 100) : null;
                      const over = u.limit !== null && u.used! > u.limit;
                      return (
                        <li key={u.key} className="grid gap-1.5">
                          <p className="flex items-baseline justify-between gap-3 text-sm">
                            <span>{u.label}</span>
                            <span className={cn("tabular-nums", over ? "font-semibold text-warning" : "text-muted-foreground")}>
                              {u.fmt(u.used!)}
                              {u.limit !== null ? ` de ${u.fmt(u.limit)}` : " · sem limite"}
                              {over && " · acima do limite"}
                            </span>
                          </p>
                          {pct !== null && (
                            <div className="h-1.5 overflow-hidden rounded-full bg-track" role="progressbar" aria-label={u.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
                              <div className={cn("h-full rounded-full", pct >= 90 ? "bg-warning" : "bg-primary")} style={{ width: `${pct}%` }} />
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>
            </div>
          </div>
        </>
      )}

      {attention.length > 0 && (
        <section aria-labelledby="att-title" className="rounded-xl border bg-card px-3 shadow-card sm:px-4">
          <div className="flex flex-wrap items-center gap-2 py-3">
            <h2 id="att-title" className="text-sm font-semibold">Precisa da sua ação</h2>
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">{plural(attention.length, "item", "itens")}</span>
          </div>
          <ul className="divide-y border-t">
            {attention.map((a) => (
              <li key={a.key} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2.5 gap-y-1 py-2 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center">
                <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", toneCls[a.tone])}>
                  <a.icon className="size-4" aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="break-words text-sm font-medium leading-snug">{a.title}</p>
                  <p className="mt-0.5 break-words text-xs leading-relaxed text-muted-foreground">{a.detail}</p>
                </div>
                {a.href && a.cta && (
                  <Button asChild size="sm" variant="ghost" className="col-start-2 -ml-2 w-fit px-2 text-primary sm:col-start-auto sm:ml-0">
                    <Link href={`/w/${slug}/${a.href}`}>
                      {a.cta} <ArrowRight aria-hidden />
                    </Link>
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {showSteps && (
        <Card className="p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-card-title">Primeiros passos</h2>
            <span className="text-sm tabular-nums text-muted-foreground">
              {doneCount} de {steps.length} concluídos
            </span>
          </div>
          <div className="mt-4 h-2 overflow-hidden rounded-full bg-track" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={doneCount} aria-label="Progresso dos primeiros passos">
            <div className="h-full rounded-full bg-primary" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
          </div>
          <ol className="mt-2 grid divide-y">
            {steps.map((st, i) => {
              const current = st === nextStep;
              return (
                <li key={st.title} className="grid grid-cols-[1.5rem_minmax(0,1fr)] items-start gap-3 py-3 sm:grid-cols-[1.5rem_minmax(0,1fr)_auto] sm:items-center">
                  {st.done ? <CheckCircle2 className="size-5 text-success" aria-hidden /> : <Circle className={current ? "size-5 text-primary" : "size-5 text-muted-foreground"} aria-hidden />}
                  <div className="min-w-0">
                    <p className={st.done ? "font-medium text-muted-foreground" : "font-medium"}>
                      <span className="sr-only">{st.done ? "Concluído: " : `Passo ${i + 1}, pendente: `}</span>
                      {st.title}
                    </p>
                    {!st.done && <p className="text-sm text-muted-foreground">{st.hint}</p>}
                  </div>
                  {!st.done && st.href && st.cta && (
                    <Button asChild size="sm" variant={current ? "default" : "outline"} className="col-start-2 w-fit sm:col-start-auto">
                      <Link href={`/w/${slug}/${st.href}`}>{st.cta}</Link>
                    </Button>
                  )}
                </li>
              );
            })}
          </ol>
        </Card>
      )}

      {!brandNew && (
          <section aria-labelledby="week-title" className="grid gap-2.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 id="week-title" className="text-[0.9375rem] font-semibold">Próximos 7 dias</h2>
              <span className="text-xs text-muted-foreground">Planejado (tracejado) · Agendado (sólido)</span>
              <Link href={`/w/${slug}/calendar?view=week`} className="ml-auto inline-flex items-center gap-1 text-sm font-medium text-primary-on-tint hover:underline">
                Abrir calendário <ArrowRight className="size-4" aria-hidden />
              </Link>
            </div>
            <ol className="scrollbar-rf grid auto-cols-[minmax(8.75rem,1fr)] grid-flow-col gap-2 overflow-x-auto pb-1">
              {weekDays.map((d) => {
                const shown = d.items.slice(0, 3);
                const more = d.items.length - shown.length;
                return (
                  <li key={d.date} className={cn("flex min-h-32 min-w-0 flex-col gap-1.5 rounded-xl border bg-card p-2.5", d.isToday && "border-primary ring-2 ring-primary/15")}>
                    <Link href={`/w/${slug}/calendar?view=day&date=${d.date}`} className="flex items-baseline justify-between rounded text-xs font-semibold capitalize text-muted-foreground hover:text-foreground">
                      <span>{d.isToday ? "Hoje" : d.weekday}</span>
                      <span className="text-base text-foreground">{d.day}</span>
                    </Link>
                    {shown.map((j) => (
                      <Link
                        key={j.id}
                        href={`/w/${slug}/calendar?view=day&date=${d.date}`}
                        className={cn(
                          "flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-xs transition-colors hover:bg-accent",
                          j.status === "draft" ? "border border-dashed border-border-strong text-muted-foreground" : "bg-muted",
                          PROBLEM.has(j.status) && "bg-destructive/10 text-destructive",
                        )}
                        title={`${j.media ?? "Mídia removida"} · ${j.account ?? ""}`}
                      >
                        <NetworkIcon platform={j.platform} className="size-3.5 shrink-0" />
                        <span className="font-mono text-[0.6875rem] tabular-nums text-muted-foreground">{time.format(new Date(j.scheduled_at))}</span>
                        <span className="truncate">{j.media ?? "Mídia removida"}</span>
                      </Link>
                    ))}
                    {more > 0 && (
                      <Link href={`/w/${slug}/calendar?view=day&date=${d.date}`} className="text-xs font-medium text-primary-on-tint hover:underline">
                        +{more} mais
                      </Link>
                    )}
                    {d.items.length === 0 && <span className="mt-auto text-xs text-muted-foreground/70">Livre</span>}
                  </li>
                );
              })}
            </ol>
          </section>
      )}
    </div>
  );
}
