import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { Temporal } from "temporal-polyfill";
import {
  ArrowRight,
  CalendarCheck2,
  CheckCircle2,
  Circle,
  Eye,
  Heart,
  HardDrive,
  CalendarDays,
  Users,
  ImageOff,
  KeyRound,
  PauseCircle,
  ServerCrash,
  Share2,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import { can, dailyGains, formatBytes, periodTotal, SOCIAL_PLATFORM_LABELS, type ContentMetric, type SocialPlatform } from "@reelsflow/domain";
import { NetworkIcon } from "@/components/network-icon";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { loadContentAnalytics, resolvePeriod } from "@/lib/content-analytics";
import { listJobs } from "@/lib/jobs";
import { signPaths } from "@/lib/media";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { PerfChart } from "./perf-chart";
import { PeriodMenu } from "./period-menu";

export const metadata: Metadata = { title: "Visão geral" };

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

/** Variação percentual só com base válida (anterior > 0 e ambos conhecidos). */
function change(cur: number | null, prev: number | null): number | null {
  if (cur === null || prev === null || prev <= 0) return null;
  return ((cur - prev) / prev) * 100;
}

/** Soma de métricas no período; null quando nenhuma tem dado. */
function sumTotals(...vals: (number | null)[]): number | null {
  const known = vals.filter((v): v is number => v !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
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
  const { workspace, role } = await requireWorkspace(slug);
  const supabase = await createClient();
  const tz = workspace.default_timezone;
  const ws = workspace.id;
  const head = { count: "exact" as const, head: true };
  const canCreate = can(role, "editContent");

  // Período do painel (padrão 7 dias, como na referência) e período anterior de mesmo tamanho para comparação.
  const days = [7, 30, 90].includes(Number(sp.dias)) ? Number(sp.dias) : 7;
  const period = resolvePeriod(tz, { days: String(days) });
  const prevTo = Temporal.PlainDate.from(period.fromDay).subtract({ days: 1 });
  const prevFrom = prevTo.subtract({ days: days - 1 });
  const prev = resolvePeriod(tz, { from: prevFrom.toString(), to: prevTo.toString() });
  const both = resolvePeriod(tz, { from: prevFrom.toString(), to: period.toDay });

  const [pubNow, pubPrev, problems, review, accounts, needsReauth, next, lastSeen, scheduledCount, realAccounts, anyMedia, anyJob, ent, content] = await Promise.all([
    supabase.from("publication_jobs").select("id", head).eq("workspace_id", ws).eq("status", "published").gte("published_at", period.fromIso).lt("published_at", period.toIso),
    supabase.from("publication_jobs").select("id", head).eq("workspace_id", ws).eq("status", "published").gte("published_at", prev.fromIso).lt("published_at", prev.toIso),
    supabase.from("publication_jobs").select("id", head).eq("workspace_id", ws).in("status", ["failed_permanent", "needs_review", "uncertain"]),
    supabase.from("publication_jobs").select("id", head).eq("workspace_id", ws).eq("status", "needs_review"),
    supabase.from("social_accounts").select("id, display_name, platform, status, paused, token_expires_at").eq("workspace_id", ws).order("created_at"),
    supabase.from("social_accounts").select("display_name").eq("workspace_id", ws).eq("status", "needs_reauth"),
    listJobs(ws, { statuses: ["scheduled", "queued"], from: new Date().toISOString(), limit: 3 }),
    supabase.rpc("worker_last_seen"),
    supabase.from("publication_jobs").select("id", head).eq("workspace_id", ws).in("status", ["scheduled", "queued"]),
    // Primeiros passos: só contas reais contam como "rede conectada" (simuladas são de teste).
    supabase.from("social_accounts").select("id", head).eq("workspace_id", ws).neq("platform", "mock").neq("status", "disconnected"),
    supabase.from("media_assets").select("id", head).eq("workspace_id", ws).is("deleted_at", null),
    supabase.from("publication_jobs").select("id", head).eq("workspace_id", ws).neq("status", "cancelled"),
    supabase.rpc("workspace_entitlements", { p_workspace: ws }),
    loadContentAnalytics(ws, both),
  ]);

  // ——— Indicadores (referência 04: Publicações, Alcance, Engajamento, Contas conectadas) ———
  const total = (m: ContentMetric, p: typeof period) => periodTotal(content.all, content.snapshots, m, p.fromDay, p.toDay).value;
  const reachNow = total("reach", period);
  const reachPrev = total("reach", prev);
  const engNow = sumTotals(...ENGAGEMENT.map((m) => total(m, period)));
  const engPrev = sumTotals(...ENGAGEMENT.map((m) => total(m, prev)));
  const accountList = accounts.data ?? [];
  const connected = accountList.filter((a) => a.status !== "disconnected");
  const platforms = [...new Set(connected.map((a) => a.platform))];
  const platformNames = platforms.map((p) => (p === "mock" ? "Simulada" : (SOCIAL_PLATFORM_LABELS[p as SocialPlatform] ?? p)));
  const periodLabel = "vs. período anterior";

  type Kpi = { key: string; label: string; value: string; delta: number | null; note: string; icon: typeof Eye; tint: string; href: string };
  const kpis: Kpi[] = [
    { key: "pub", label: "Publicações", value: intFmt.format(pubNow.count ?? 0), delta: change(pubNow.count ?? 0, pubPrev.count ?? 0), note: `publicadas ${period.label}`, icon: CalendarCheck2, tint: "bg-tint-violet text-tint-violet-fg", href: "history?show=published" },
    { key: "reach", label: "Alcance", value: reachNow === null ? "—" : short(reachNow), delta: change(reachNow, reachPrev), note: reachNow === null ? "sem métricas no período" : `pessoas alcançadas ${period.label}`, icon: Eye, tint: "bg-tint-blue text-tint-blue-fg", href: "analytics" },
    { key: "eng", label: "Engajamento", value: engNow === null ? "—" : short(engNow), delta: change(engNow, engPrev), note: engNow === null ? "sem métricas no período" : "curtidas, comentários e compartilhamentos", icon: Heart, tint: "bg-tint-pink text-tint-pink-fg", href: "analytics" },
    { key: "acc", label: "Contas conectadas", value: intFmt.format(connected.length), delta: null, note: platformNames.length ? platformNames.join(", ") : "nenhuma rede conectada", icon: Share2, tint: "bg-tint-violet text-tint-violet-fg", href: "accounts" },
  ];

  // ——— Gráfico: ganho diário no período ———
  const dayList = dailyGains(content.all, content.snapshots, ["reach"], period.fromDay, period.toDay).map((d) => d.day);
  const series = [
    { key: "reach", label: "Alcance", color: "var(--chart-1)", values: dailyGains(content.all, content.snapshots, ["reach"], period.fromDay, period.toDay).map((d) => d.value) },
    { key: "eng", label: "Engajamento", color: "var(--chart-2)", values: dailyGains(content.all, content.snapshots, ENGAGEMENT, period.fromDay, period.toDay).map((d) => d.value) },
    { key: "views", label: "Visualizações", color: "var(--chart-3)", values: dailyGains(content.all, content.snapshots, ["views"], period.fromDay, period.toDay).map((d) => d.value) },
  ];
  // Dias depois da última coleta de métricas ainda não foram sincronizados: sem dado (null), nunca zero.
  const lastSnap = content.snapshots.reduce((m, x) => (x.day > m ? x.day : m), "");
  for (const s of series) s.values = s.values.map((v, i) => (dayList[i]! > lastSnap ? null : v));
  const hasChartData = series.some((s) => s.values.some((v) => v !== null && v > 0));
  const dayShort = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "UTC" });
  const dayLong = new Intl.DateTimeFormat("pt-BR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const weekday = new Intl.DateTimeFormat("pt-BR", { weekday: "short", timeZone: "UTC" });
  // 7 dias: dia da semana ("Seg", "Ter"…), como na referência; períodos longos: dd/mm.
  const labels = dayList.map((d) => {
    const dt = new Date(`${d}T12:00:00Z`);
    if (days !== 7) return dayShort.format(dt);
    const w = weekday.format(dt).replace(".", "");
    return w.charAt(0).toUpperCase() + w.slice(1);
  });
  const fullLabels = dayList.map((d) => dayLong.format(new Date(`${d}T12:00:00Z`)));
  const scopeMissing = content.sync.some((x) => x.status === "needs_analytics_scope");

  // ——— Próximas publicações ———
  const upcoming = next.items;
  const thumbs = await signPaths(upcoming.map((j) => j.thumbnailPath).filter((p): p is string => !!p), 3600);
  const todayZ = Temporal.Now.plainDateISO(tz);
  const time = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: tz });
  const dayMonth = new Intl.DateTimeFormat("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: tz });
  const when = (iso: string) => {
    const d = Temporal.Instant.from(iso).toZonedDateTimeISO(tz).toPlainDate();
    const diff = todayZ.until(d).days;
    const prefix = diff === 0 ? "Hoje" : diff === 1 ? "Amanhã" : dayMonth.format(new Date(iso));
    return `${prefix}, ${time.format(new Date(iso))}`;
  };

  // ——— Uso do plano (somente o que o backend informa) ———
  const e = (ent.data as Entitlements | null) ?? null;
  const usage = e
    ? [
        { key: "pub", icon: CalendarDays, label: "Publicações no mês", used: e.quotas.publications_month?.used ?? null, limit: e.quotas.publications_month?.limit ?? null, fmt: intFmt.format },
        { key: "storage", icon: HardDrive, label: "Armazenamento", used: e.usage.storage_bytes, limit: typeof e.limits.storage_bytes === "number" ? e.limits.storage_bytes : null, fmt: formatBytes },
        { key: "acc", icon: Users, label: "Contas conectadas", used: e.usage.accounts_total, limit: typeof e.limits.social_accounts === "number" ? e.limits.social_accounts : null, fmt: intFmt.format },
      ].filter((u) => u.used !== null)
    : [];

  // ——— Precisa de atenção (só sinais reais do banco) ———
  const soon = inDays(7);
  const expiring = accountList.filter((a) => a.status === "active" && a.token_expires_at && Date.parse(a.token_expires_at) < soon);
  const pausedAccounts = accountList.filter((a) => a.paused && a.status !== "disconnected");
  const workerStale = (scheduledCount.count ?? 0) > 0 && isStale(lastSeen.data);
  type Attention = { key: string; tone: "destructive" | "warning" | "info"; icon: typeof TriangleAlert; title: string; detail: string; href: string; cta: string };
  const attention: Attention[] = [];
  if (workerStale) attention.push({ key: "worker", tone: "destructive", icon: ServerCrash, title: "Processador de publicações sem sinal", detail: "Há mais de 5 minutos. O que está agendado não sai até ele voltar; o que passar da tolerância vai para revisão.", href: "queue?group=upcoming", cta: "Ver fila" });
  if ((problems.count ?? 0) > 0) attention.push({ key: "problems", tone: "destructive", icon: TriangleAlert, title: `${problems.count} ${problems.count === 1 ? "publicação com problema" : "publicações com problema"}`, detail: (review.count ?? 0) > 0 ? `${review.count} aguardando sua revisão.` : "Falharam ou têm resultado incerto.", href: "queue?group=problems", cta: "Resolver" });
  if ((needsReauth.data?.length ?? 0) > 0) attention.push({ key: "reauth", tone: "warning", icon: KeyRound, title: "Reconectar " + needsReauth.data!.map((a) => a.display_name).join(", "), detail: "A autorização expirou. As publicações dessas contas estão aguardando.", href: "accounts", cta: "Reconectar" });
  if (expiring.length > 0) attention.push({ key: "expiring", tone: "warning", icon: KeyRound, title: `Autorização vence em até 7 dias: ${expiring.map((a) => a.display_name).join(", ")}`, detail: "Reconecte antes do vencimento para não interromper publicações.", href: "accounts", cta: "Ver contas" });
  if (workspace.queue_paused) attention.push({ key: "queue", tone: "warning", icon: PauseCircle, title: "Fila de publicação pausada", detail: "Nada é publicado enquanto a fila estiver pausada.", href: "settings#automacoes", cta: "Configurações" });
  if (pausedAccounts.length > 0) attention.push({ key: "paused", tone: "info", icon: PauseCircle, title: `${pausedAccounts.length} ${pausedAccounts.length === 1 ? "conta pausada" : "contas pausadas"}`, detail: pausedAccounts.map((a) => a.display_name).join(", "), href: "accounts", cta: "Ver contas" });
  const toneCls = { destructive: "text-destructive bg-destructive/10", warning: "text-warning bg-warning/12", info: "text-info bg-info/10" };

  // ——— Primeiros passos (workspace novo) ———
  const steps = [
    { done: true, title: "Criar o workspace", hint: `${workspace.name} está pronto.`, href: null, cta: null },
    { done: (realAccounts.count ?? 0) > 0, title: "Conectar uma rede social", hint: "Instagram, Facebook, TikTok ou YouTube. Se nenhuma opção de conexão estiver disponível para você, a conexão é feita pela equipe do Zellon AI; enquanto isso, você pode enviar vídeos e montar rascunhos.", href: "accounts", cta: "Ver contas" },
    { done: (anyMedia.count ?? 0) > 0, title: "Enviar um vídeo", hint: "Arraste um ou vários arquivos para a biblioteca.", href: "library?enviar=1", cta: "Enviar vídeos" },
    { done: (anyJob.count ?? 0) > 0, title: "Agendar a primeira publicação", hint: "Sem conta conectada, ela fica salva como rascunho.", href: "create/quick", cta: "Criar publicação" },
  ];
  const doneCount = steps.filter((x) => x.done).length;
  const brandNew = (anyMedia.count ?? 0) === 0 && (anyJob.count ?? 0) === 0 && accountList.length === 0;
  const nextStep = steps.find((x) => !x.done);
  const showSteps = doneCount < steps.length;

  return (
    <div className="grid max-w-[85rem] gap-6">
      <PageHeader title="Visão geral" description="Gerencie suas publicações, resultados e o desempenho das suas redes sociais." tabs={false} />

      {attention.length > 0 && (
        <details className="group rounded-xl border border-destructive/25 bg-card shadow-xs open:shadow-sm">
          <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-2.5 text-sm [&::-webkit-details-marker]:hidden">
            <span className={`grid size-7 shrink-0 place-items-center rounded-lg ${toneCls[attention[0]!.tone]}`}>
              <TriangleAlert className="size-4" aria-hidden />
            </span>
            <span className="min-w-0 flex-1 truncate">
              <span className="font-medium">{`${attention.length} ${attention.length === 1 ? "item precisa" : "itens precisam"} de atenção`}</span>
              <span className="text-muted-foreground">{`: ${attention.map((a) => a.title).join(" · ")}`}</span>
            </span>
            <span className="shrink-0 font-medium text-primary-on-tint">
              <span className="group-open:hidden">Ver detalhes</span>
              <span className="hidden group-open:inline">Ocultar</span>
            </span>
          </summary>
          <ul className="divide-y border-t">
            {attention.map((a) => (
              <li key={a.key} className="grid grid-cols-[2rem_minmax(0,1fr)] items-start gap-3 px-4 py-3 sm:grid-cols-[2rem_minmax(0,1fr)_auto] sm:items-center">
                <span className={`grid size-8 place-items-center rounded-lg ${toneCls[a.tone]}`}>
                  <a.icon className="size-4" aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-medium">{a.title}</p>
                  <p className="text-sm text-muted-foreground">{a.detail}</p>
                </div>
                <Button asChild size="sm" variant={a.tone === "destructive" ? "default" : "outline"} className="col-start-2 w-fit sm:col-start-auto">
                  <Link href={`/w/${slug}/${a.href}`}>
                    {a.cta} <ArrowRight aria-hidden />
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        </details>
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
        <>
          {/* Linha 1: indicadores */}
          <section aria-label="Indicadores" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 xl:gap-5">
            {kpis.map((k) => (
              <Link
                key={k.key}
                href={`/w/${slug}/${k.href}`}
                className="group relative grid min-w-0 gap-1 rounded-2xl border bg-card px-5 pb-4 pt-4 shadow-card transition-[border-color,box-shadow] hover:border-border-strong hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="pr-12 text-sm font-medium text-foreground/85">{k.label}</span>
                <span className="text-metric leading-tight text-foreground">{k.value}</span>
                {k.delta !== null ? (
                  <span className="mt-1 truncate text-xs text-muted-foreground">
                    <span className={cn("font-semibold", k.delta >= 0 ? "text-success" : "text-destructive")}>{`${k.delta >= 0 ? "+" : "−"}${pctFmt.format(Math.abs(k.delta))}%`}</span> {periodLabel}
                  </span>
                ) : (
                  <span className="mt-1 truncate text-xs text-muted-foreground">{k.note}</span>
                )}
                <span className={cn("absolute right-4 top-4 grid size-10 place-items-center rounded-xl", k.tint)}>
                  <k.icon className="size-5" strokeWidth={1.75} aria-hidden />
                </span>
              </Link>
            ))}
          </section>

          {/* Linha 2: desempenho + próximas publicações */}
          <div className="grid gap-5 xl:grid-cols-[minmax(0,1.48fr)_minmax(0,1fr)]">
            <Card className="min-w-0 rounded-2xl p-5 shadow-card sm:p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-card-title">Desempenho das publicações</h2>
                <PeriodMenu base={`/w/${slug}/overview`} days={days} />
              </div>
              {hasChartData ? (
                <PerfChart labels={labels} fullLabels={fullLabels} series={series} caption={`Ganho diário de alcance, engajamento e visualizações, ${period.label}`} />
              ) : (
                <div className="grid min-h-60 place-items-center rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                  <p className="max-w-sm">
                    {scopeMissing
                      ? "Métricas indisponíveis: a conexão da conta na Zernio ainda não inclui a permissão de métricas."
                      : `Ainda não há métricas sincronizadas ${period.label}. Nenhum número é estimado.`}
                  </p>
                </div>
              )}
            </Card>

            <Card className="flex min-w-0 flex-col rounded-2xl p-5 shadow-card sm:p-6">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-card-title">Próximas publicações</h2>
                <Link href={`/w/${slug}/calendar`} className="inline-flex items-center gap-1 text-sm font-medium text-primary-on-tint hover:underline">
                  Ver calendário <ArrowRight className="size-4" aria-hidden />
                </Link>
              </div>
              {upcoming.length > 0 ? (
                <ol className="mt-4 grid divide-y">
                  {upcoming.map((j) => {
                    const thumb = j.thumbnailPath ? thumbs.get(j.thumbnailPath) : undefined;
                    return (
                      <li key={j.id} className="flex min-w-0 items-center gap-3 py-3 first:pt-0">
                        <span className="relative size-12 shrink-0 overflow-hidden rounded-lg bg-muted">
                          {thumb ? (
                            // eslint-disable-next-line @next/next/no-img-element -- URL assinada do storage
                            <img src={thumb} alt="" className="size-full object-cover" />
                          ) : (
                            <ImageOff className="absolute inset-0 m-auto size-5 text-muted-foreground" aria-hidden />
                          )}
                        </span>
                        <NetworkIcon platform={j.platform} className="size-6" />
                        <span className="grid min-w-0 flex-1">
                          <span className="truncate text-[0.9375rem] font-semibold">{j.media ?? "Mídia removida"}</span>
                          <time dateTime={j.scheduled_at} className="flex items-center gap-1.5 truncate text-sm text-muted-foreground">
                            <CalendarDays className="size-3.5 shrink-0" aria-hidden />
                            {when(j.scheduled_at)}
                          </time>
                        </span>
                        <Badge variant="secondary" className="hidden shrink-0 border-0 bg-primary-soft text-primary-on-tint sm:inline-flex">
                          Agendada
                        </Badge>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <div className="mt-4 grid flex-1 content-center gap-3 text-sm text-muted-foreground">
                  <p>Nenhuma publicação agendada.</p>
                  {canCreate && (
                    <Button asChild size="sm" className="w-fit">
                      <Link href={`/w/${slug}/create/quick`}>Agendar publicação</Link>
                    </Button>
                  )}
                </div>
              )}
            </Card>
          </div>
        </>
      )}

      {/* Linha 3: Studio + uso do plano */}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.48fr)_minmax(0,1fr)]">
        <section aria-labelledby="studio-title" className="relative isolate flex min-h-52 overflow-hidden rounded-2xl bg-gradient-to-r from-banner-from via-banner-via to-banner-to p-6 shadow-card sm:p-7">
          <div className="relative z-10 grid content-center gap-2 sm:max-w-[52%]">
            <h2 id="studio-title" className="flex items-center gap-2 text-[1.5rem] font-bold leading-tight tracking-tight">
              Zellon AI Studio <Sparkles className="size-5 text-primary" aria-hidden />
            </h2>
            <p className="text-[0.9375rem] text-foreground/80">Edite seus vídeos com a Tela Dividida e o Card Editorial e salve o resultado pronto na Biblioteca.</p>
            <Button asChild size="lg" className="mt-2 w-fit rounded-xl">
              <Link href={`/w/${slug}/create`}>Abrir editor</Link>
            </Button>
          </div>
          <div aria-hidden className="pointer-events-none absolute -bottom-6 right-5 hidden w-[40%] max-w-[22rem] rotate-[-4deg] overflow-hidden rounded-xl border-4 border-white/80 shadow-lg sm:block dark:border-white/10">
            <Image src="/landing/estudio.webp" alt="" width={1440} height={900} className="h-auto w-full" sizes="22rem" />
          </div>
        </section>

        <Card className="min-w-0 rounded-2xl p-5 shadow-card sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-card-title">Uso do plano</h2>
            {e?.plan_name && <Badge className="border-0 bg-primary-soft text-primary-on-tint">{e.plan_name}</Badge>}
          </div>
          {usage.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">Não foi possível carregar o uso do plano agora.</p>
          ) : (
            <ul className="mt-4 grid gap-4">
              {usage.map((u) => {
                const pct = u.limit ? Math.min(100, (u.used! / u.limit) * 100) : null;
                return (
                  <li key={u.key} className="grid grid-cols-[1.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1.5">
                    <u.icon className="row-span-2 mt-0.5 size-5 text-muted-foreground" strokeWidth={1.75} aria-hidden />
                    <p className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="font-medium">{u.label}</span>
                      <span className="font-medium tabular-nums">
                        {u.fmt(u.used!)}
                        {u.limit !== null ? <span className="text-muted-foreground">{` de ${u.fmt(u.limit)}`}</span> : <span className="text-muted-foreground"> · sem limite</span>}
                      </span>
                    </p>
                    {pct !== null && (
                      <div className="h-2 overflow-hidden rounded-full bg-track" role="progressbar" aria-label={u.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
                        <div className={cn("h-full rounded-full", pct >= 90 ? "bg-warning" : "bg-primary")} style={{ width: `${pct}%` }} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <Link href={`/w/${slug}/billing`} className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-primary-on-tint hover:underline">
            Ver plano <ArrowRight className="size-4" aria-hidden />
          </Link>
        </Card>
      </div>
    </div>
  );
}
