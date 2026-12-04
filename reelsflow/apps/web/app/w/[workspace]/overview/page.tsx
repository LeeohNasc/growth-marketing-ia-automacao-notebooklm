import type { Metadata } from "next";
import { PlatformLabel } from "@/components/platform-label";
import Link from "next/link";
import { Temporal } from "temporal-polyfill";
import { ArrowRight, BarChart3, CalendarClock, CheckCircle2, Circle, ExternalLink, Film, KeyRound, Megaphone, PauseCircle, Plus, ServerCrash, ShieldCheck, TriangleAlert, Users } from "lucide-react";
import { periodTotal, rankPosts, type JobStatus } from "@reelsflow/domain";
import { JobStatusBadge } from "@/components/job-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { StatCard } from "@/components/stat-card";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { loadContentAnalytics, resolvePeriod } from "@/lib/content-analytics";
import { listJobs } from "@/lib/jobs";
import { NOTIFICATION_LABELS } from "@/lib/labels";
import { getProfile, requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Visão geral" };

/** Instante (ms) daqui a `n` dias. */
function inDays(n: number): number {
  return Date.now() + n * 86_400_000;
}

/** Worker sem sinal há mais de 5 minutos. */
function isStale(lastSeen: string | null): boolean {
  return !lastSeen || Date.now() - Date.parse(lastSeen) > 5 * 60_000;
}

export default async function OverviewPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace: slug } = await params;
  const { user, workspace } = await requireWorkspace(slug);
  const supabase = await createClient();
  const tz = workspace.default_timezone;
  const ws = workspace.id;
  const head = { count: "exact" as const, head: true };

  const today = Temporal.Now.plainDateISO(tz);
  const weekEnd = today.add({ days: 7 }).toZonedDateTime({ timeZone: tz }).toInstant().toString();

  const [videos, scheduled, published, problems, campaigns, accounts, needsReauth, review, next, weekJobs, notes, lastSeen, realAccounts, anyMedia, anyJob] = await Promise.all([
    supabase.from("media_assets").select("id", head).eq("workspace_id", ws).eq("status", "ready").is("deleted_at", null),
    supabase.from("publication_jobs").select("id", head).eq("workspace_id", ws).in("status", ["scheduled", "queued"]),
    supabase.from("publication_jobs").select("id", head).eq("workspace_id", ws).eq("status", "published"),
    supabase.from("publication_jobs").select("id", head).eq("workspace_id", ws).in("status", ["failed_permanent", "needs_review", "uncertain"]),
    supabase.from("campaigns").select("id", head).eq("workspace_id", ws).eq("status", "active"),
    supabase.from("social_accounts").select("id, display_name, platform, status, paused, avatar_url, token_expires_at, settings", { count: "exact" }).eq("workspace_id", ws).order("created_at"),
    supabase.from("social_accounts").select("display_name").eq("workspace_id", ws).eq("status", "needs_reauth"),
    supabase.from("publication_jobs").select("id", head).eq("workspace_id", ws).eq("status", "needs_review"),
    listJobs(ws, { statuses: ["scheduled", "queued"], from: new Date().toISOString(), limit: 5 }),
    supabase.from("publication_jobs").select("scheduled_at").eq("workspace_id", ws).in("status", ["scheduled", "queued", "published"]).gte("scheduled_at", today.toZonedDateTime({ timeZone: tz }).toInstant().toString()).lt("scheduled_at", weekEnd),
    supabase.from("notifications").select("id, type, created_at, payload").eq("workspace_id", ws).eq("user_id", user.id).order("created_at", { ascending: false }).limit(6),
    supabase.rpc("worker_last_seen"),
    // Primeiros passos: só contas reais contam como "rede conectada" (simuladas são de teste).
    supabase.from("social_accounts").select("id", head).eq("workspace_id", ws).neq("platform", "mock").neq("status", "disconnected"),
    supabase.from("media_assets").select("id", head).eq("workspace_id", ws).is("deleted_at", null),
    supabase.from("publication_jobs").select("id", head).eq("workspace_id", ws).neq("status", "cancelled"),
  ]);
  const [recent, profile] = await Promise.all([listJobs(ws, { statuses: ["published"], order: "desc", limit: 4 }), getProfile(user.id)]);
  const perfPeriod = resolvePeriod(tz, { days: "7" });
  const content = await loadContentAnalytics(ws, perfPeriod);
  const contentGain = (["views", "likes", "comments", "shares"] as const).map((m) => ({ m, t: periodTotal(content.all, content.snapshots, m, perfPeriod.fromDay, perfPeriod.toDay) }));
  const bestPost = rankPosts(content.all, "recent", { snapshots: content.snapshots, todayDay: perfPeriod.toDay })[0];
  const scopeMissing = content.sync.some((x) => x.status === "needs_analytics_scope");

  const upcoming = next.items;
  const accountList = accounts.data ?? [];
  const soon = inDays(7);
  const expiring = accountList.filter((a) => a.status === "active" && a.token_expires_at && Date.parse(a.token_expires_at) < soon);
  const pausedAccounts = accountList.filter((a) => a.paused && a.status !== "disconnected");
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: tz }).format(new Date()));
  const greeting = hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
  const firstName = (profile?.display_name ?? "").trim().split(/\s+/)[0];
  const longDate = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: tz }).format(new Date());
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: tz });
  const fmtDay = new Intl.DateTimeFormat("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: tz });
  const fmtTime = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: tz });
  const perDay = new Map<string, number>();
  for (const j of weekJobs.data ?? []) {
    const d = Temporal.Instant.from(j.scheduled_at).toZonedDateTimeISO(tz).toPlainDate().toString();
    perDay.set(d, (perDay.get(d) ?? 0) + 1);
  }
  const week = Array.from({ length: 7 }, (_, i) => today.add({ days: i }));
  const max = Math.max(1, ...perDay.values());
  const workerStale = (scheduled.count ?? 0) > 0 && isStale(lastSeen.data);

  /** Ações prioritárias: só sinais reais do banco, do mais grave ao mais leve. */
  type Attention = { key: string; tone: "destructive" | "warning" | "info"; icon: typeof TriangleAlert; title: string; detail: string; href: string; cta: string };
  const attention: Attention[] = [];
  if (workerStale) attention.push({ key: "worker", tone: "destructive", icon: ServerCrash, title: "Processador de publicações sem sinal", detail: "Há mais de 5 minutos. O que está agendado não sai até ele voltar; o que passar da tolerância vai para revisão.", href: "queue?group=upcoming", cta: "Ver fila" });
  if ((problems.count ?? 0) > 0) attention.push({ key: "problems", tone: "destructive", icon: TriangleAlert, title: `${problems.count} ${problems.count === 1 ? "publicação com problema" : "publicações com problema"}`, detail: (review.count ?? 0) > 0 ? `${review.count} aguardando sua revisão.` : "Falharam ou têm resultado incerto.", href: "queue?group=problems", cta: "Resolver" });
  if ((needsReauth.data?.length ?? 0) > 0) attention.push({ key: "reauth", tone: "warning", icon: KeyRound, title: "Reconectar " + needsReauth.data!.map((a) => a.display_name).join(", "), detail: "A autorização expirou. As publicações dessas contas estão aguardando.", href: "accounts", cta: "Reconectar" });
  if (expiring.length > 0) attention.push({ key: "expiring", tone: "warning", icon: KeyRound, title: `Autorização vence em até 7 dias: ${expiring.map((a) => a.display_name).join(", ")}`, detail: "Reconecte antes do vencimento para não interromper publicações.", href: "accounts", cta: "Ver contas" });
  if (workspace.queue_paused) attention.push({ key: "queue", tone: "warning", icon: PauseCircle, title: "Fila de publicação pausada", detail: "Nada é publicado enquanto a fila estiver pausada.", href: "settings#automacoes", cta: "Configurações" });
  if (pausedAccounts.length > 0) attention.push({ key: "paused", tone: "info", icon: PauseCircle, title: `${pausedAccounts.length} ${pausedAccounts.length === 1 ? "conta pausada" : "contas pausadas"}`, detail: pausedAccounts.map((a) => a.display_name).join(", "), href: "accounts", cta: "Ver contas" });

  const steps = [
    { done: true, title: "Criar o workspace", hint: `${workspace.name} está pronto.`, href: null, cta: null },
    {
      done: (realAccounts.count ?? 0) > 0,
      title: "Conectar uma rede social",
      hint: "Instagram, Facebook, TikTok ou YouTube. Se nenhuma opção de conexão estiver disponível para você, a conexão é feita pela equipe do CriaFlow; enquanto isso, você pode enviar vídeos e montar rascunhos.",
      href: "accounts",
      cta: "Ver contas",
    },
    { done: (anyMedia.count ?? 0) > 0, title: "Enviar um vídeo", hint: "Arraste um ou vários arquivos para a biblioteca.", href: "library?enviar=1", cta: "Enviar vídeos" },
    { done: (anyJob.count ?? 0) > 0, title: "Agendar a primeira publicação", hint: "Sem conta conectada, ela fica salva como rascunho.", href: "create/quick", cta: "Criar publicação" },
    { done: (published.count ?? 0) > 0, title: "Acompanhar o resultado", hint: "O status de cada publicação aparece no calendário e no histórico.", href: "calendar", cta: "Abrir calendário" },
  ];
  const doneCount = steps.filter((x) => x.done).length;
  const setupIncomplete = doneCount < steps.length;
  // Workspace sem nada ainda: no lugar de seis indicadores zerados, só os primeiros passos.
  const brandNew = (anyMedia.count ?? 0) === 0 && (anyJob.count ?? 0) === 0 && (accounts.count ?? 0) === 0;
  const nextStep = steps.find((x) => !x.done);

  const kpis = [
    { label: "Vídeos prontos", value: videos.count ?? 0, icon: Film, href: "library", tone: "default" as const },
    { label: "Publicações agendadas", value: scheduled.count ?? 0, icon: CalendarClock, href: "queue?group=upcoming", tone: "default" as const },
    { label: "Publicações realizadas", value: published.count ?? 0, icon: CheckCircle2, href: "history?show=published", tone: "default" as const },
    { label: "Com problema", value: problems.count ?? 0, icon: TriangleAlert, href: "queue?group=problems", tone: "destructive" as const },
    { label: "Campanhas ativas", value: campaigns.count ?? 0, icon: Megaphone, href: "campaigns", tone: "default" as const },
    { label: "Contas conectadas", value: accounts.count ?? 0, icon: Users, href: "accounts", tone: "default" as const },
  ];

  const toneCls = { destructive: "text-destructive bg-destructive/10", warning: "text-warning bg-warning/12", info: "text-info bg-info/10" };
  return (
    <div className="mx-auto grid max-w-6xl gap-6">
      <header className="animate-rise flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <p className="text-eyebrow text-brand first-letter:uppercase">{longDate}</p>
          <h1 className="text-editorial mt-1 text-[2.25rem] sm:text-[2.75rem]">
            {greeting}
            {firstName ? `, ${firstName}` : ""}.
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Central de comando de {workspace.name} · fuso {tz.replaceAll("_", " ")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {workspace.queue_paused && <Badge variant="warning" dot>Fila pausada</Badge>}
          <Button asChild className="sm:hidden">
            <Link href={`/w/${slug}/create/quick`}>
              <Plus aria-hidden /> Criar publicação
            </Link>
          </Button>
        </div>
      </header>

      {!brandNew && (
        <section aria-labelledby="attention-title" className="rounded-xl border bg-card shadow-xs">
          <div className="flex items-center justify-between gap-2 border-b px-5 py-3">
            <h2 id="attention-title" className="text-section-title">Precisa de atenção</h2>
            <span className="text-xs text-muted-foreground">{attention.length === 0 ? "Nenhuma pendência" : `${attention.length} ${attention.length === 1 ? "item" : "itens"}`}</span>
          </div>
          {attention.length === 0 ? (
            <p className="flex items-center gap-3 px-5 py-4 text-sm">
              <ShieldCheck className="size-5 text-success" aria-hidden />
              <span>
                <span className="font-medium">Tudo em ordem.</span> <span className="text-muted-foreground">Nenhuma falha, reconexão ou pausa pendente.</span>
              </span>
            </p>
          ) : (
            <ul className="divide-y">
              {attention.map((a) => (
                <li key={a.key} className="grid grid-cols-[2rem_minmax(0,1fr)] items-start gap-3 px-5 py-3 sm:grid-cols-[2rem_minmax(0,1fr)_auto] sm:items-center">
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
          )}
        </section>
      )}

      {setupIncomplete && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <h2 className="text-section-title">Primeiros passos</h2>
            <span className="text-sm text-muted-foreground tabular-nums">
              {doneCount} de {steps.length} concluídos
            </span>
          </CardHeader>
          <CardContent className="grid gap-1">
            <div className="mb-2 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={doneCount} aria-label="Progresso dos primeiros passos">
              <div className="h-full rounded-full bg-primary" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
            </div>
            <ol className="grid divide-y">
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
          </CardContent>
        </Card>
      )}


      {!brandNew && (
        <section aria-label="Indicadores" className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {kpis.map(({ label, value, icon, href, tone }) => (
            <StatCard key={label} label={label} value={value.toLocaleString("pt-BR")} icon={icon} href={`/w/${slug}/${href}`} tone={value > 0 ? tone : "default"} />
          ))}
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="min-w-0 lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
            <CardTitle>Agenda</CardTitle>
            <Link href={`/w/${slug}/queue?group=upcoming`} className="text-sm font-medium text-primary-on-tint hover:underline">
              Ver fila completa
            </Link>
          </CardHeader>
          <CardContent>
            {upcoming.length > 0 ? (
              <ol className="grid divide-y rounded-lg border">
                {upcoming.map((j) => (
                  <li key={j.id} className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-3 px-3 py-2.5 text-sm sm:grid-cols-[6.5rem_minmax(0,1fr)_auto]">
                    <time dateTime={j.scheduled_at} className="grid leading-tight tabular-nums">
                      <span className="font-medium">{fmtDay.format(new Date(j.scheduled_at))}</span>
                      <span className="text-xs text-muted-foreground">{fmtTime.format(new Date(j.scheduled_at))}</span>
                    </time>
                    <div className="min-w-0">
                      <p className="truncate font-medium">{j.media ?? "Mídia removida"}</p>
                      <p className="flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground">
                        {j.platform && <PlatformLabel platform={j.platform} />}
                        <span className="truncate">{j.account ?? "Sem conta"}</span>
                      </p>
                    </div>
                    <span className="col-start-2 sm:col-start-auto">
                      <JobStatusBadge status={j.status as JobStatus} />
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="grid gap-3 text-sm text-muted-foreground">
                <p>Nenhuma publicação agendada.</p>
                <div className="flex flex-wrap gap-2">
                  <Button asChild size="sm">
                    <Link href={`/w/${slug}/create/quick`}>Agendar publicação</Link>
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/w/${slug}/library?enviar=1`}>Enviar vídeos</Link>
                  </Button>
                </div>
              </div>
            )}
            <div className="mt-5 border-t pt-4">
              <h3 className="mb-2 text-sm font-medium">Próximos 7 dias</h3>
              <ul className="grid grid-cols-7 gap-2" aria-label="Publicações por dia nos próximos 7 dias">
                {week.map((d) => {
                  const n = perDay.get(d.toString()) ?? 0;
                  return (
                    <li key={d.toString()} className="grid justify-items-center gap-1 text-xs">
                      <span className="flex h-10 w-full items-end overflow-hidden rounded-md bg-muted" aria-hidden>
                        <span className="w-full rounded-md bg-chart-1" style={{ height: `${(n / max) * 100}%` }} />
                      </span>
                      <span className="tabular-nums">{n}</span>
                      <span className="text-muted-foreground">{["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"][d.dayOfWeek - 1]}</span>
                      <span className="sr-only">{`${d.toString()}: ${n} publicações`}</span>
                    </li>
                  );
                })}
              </ul>
              <Link href={`/w/${slug}/calendar`} className="mt-3 inline-block text-sm font-medium text-primary-on-tint hover:underline">
                Abrir calendário →
              </Link>
            </div>
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Publicado recentemente</CardTitle>
          </CardHeader>
          <CardContent>
            {recent.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nada publicado ainda. As publicações concluídas aparecem aqui com o link para a rede.</p>
            ) : (
              <ul className="grid gap-3 text-sm">
                {recent.items.map((j) => (
                  <li key={j.id} className="grid min-w-0 gap-0.5">
                    <p className="truncate font-medium">{j.media ?? "Mídia removida"}</p>
                    <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                      {j.platform && <PlatformLabel platform={j.platform} />}
                      <time dateTime={j.published_at ?? j.scheduled_at}>{fmt.format(new Date(j.published_at ?? j.scheduled_at))}</time>
                      {j.permalink && (
                        <a href={j.permalink} target="_blank" rel="noreferrer" className="ml-auto inline-flex shrink-0 items-center gap-1 font-medium text-primary-on-tint hover:underline">
                          Ver na rede <ExternalLink className="size-3" aria-hidden />
                          <span className="sr-only">(abre em nova aba)</span>
                        </a>
                      )}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <Link href={`/w/${slug}/history?show=published`} className="mt-4 inline-block text-sm font-medium text-primary-on-tint hover:underline">
              Ver histórico →
            </Link>
          </CardContent>
        </Card>
      </div>

      <Card aria-labelledby="perf-card-title">
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0">
          <div>
            <CardTitle id="perf-card-title" className="flex items-center gap-2">
              <BarChart3 className="size-4" aria-hidden /> Desempenho dos conteúdos
            </CardTitle>
            <CardDescription>
              Últimos 7 dias · atualizado em {content.lastUpdate ? fmt.format(new Date(content.lastUpdate)) : "—"}
            </CardDescription>
          </div>
          <Button asChild size="sm" variant="outline">
            <Link href={`/w/${slug}/analytics`}>Ver análises completas</Link>
          </Button>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm">
          {content.all.length === 0 ? (
            <p className="text-muted-foreground">
              {scopeMissing
                ? "Métricas indisponíveis: a conexão da conta na Zernio ainda não inclui a permissão de métricas."
                : "Ainda não há métricas sincronizadas. Nenhum número é estimado."}
            </p>
          ) : (
            <>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {contentGain.map(({ m, t }) => (
                  <div key={m}>
                    <dt className="text-xs text-muted-foreground">{{ views: "Visualizações", likes: "Curtidas", comments: "Comentários", shares: "Compartilhamentos" }[m]}</dt>
                    <dd className="text-metric">
                      {t.value === null ? <span className="text-sm font-normal text-muted-foreground" title="Sem histórico suficiente no período">Indisponível</span> : t.value.toLocaleString("pt-BR")}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="text-xs text-muted-foreground">
                Ganho nos últimos 7 dias, somando todos os vídeos.
                {bestPost && bestPost.value !== null ? (
                  <>
                    {" "}Melhor vídeo:{" "}
                    <Link href={`/w/${slug}/analytics/videos/${bestPost.post.id}`} className="font-medium text-foreground underline underline-offset-2 hover:text-primary">
                      {bestPost.post.mediaName ?? "post publicado fora do CriaFlow"}
                    </Link>{" "}
                    (+{bestPost.value.toLocaleString("pt-BR")} visualizações).
                  </>
                ) : null}
              </p>
            </>
          )}
        </CardContent>
      </Card>


      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="min-w-0 lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
            <CardTitle>Contas conectadas</CardTitle>
            <Link href={`/w/${slug}/accounts`} className="text-sm font-medium text-primary-on-tint hover:underline">
              Gerenciar
            </Link>
          </CardHeader>
          <CardContent>
            {accountList.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhuma conta conectada ainda.</p>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2">
                {accountList.slice(0, 6).map((a) => {
                  const username = ((a.settings as { username?: string }) ?? {}).username;
                  const state = a.status === "needs_reauth" ? { v: "warning" as const, t: "Reconectar" } : a.status === "disconnected" ? { v: "secondary" as const, t: "Desconectada" } : a.paused ? { v: "secondary" as const, t: "Pausada" } : { v: "success" as const, t: "Ativa" };
                  return (
                    <li key={a.id} className="flex min-w-0 items-center gap-3 rounded-lg border px-3 py-2">
                      {a.avatar_url ? (
                        // eslint-disable-next-line @next/next/no-img-element -- avatar externo da rede
                        <img src={a.avatar_url} alt="" width={32} height={32} referrerPolicy="no-referrer" className="size-8 shrink-0 rounded-full border object-cover" />
                      ) : (
                        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/12 text-xs font-semibold text-primary-on-tint">{a.display_name.slice(0, 1).toUpperCase()}</span>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{a.display_name}</p>
                        <p className="flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground">
                          <PlatformLabel platform={a.platform} />
                          {username && <span className="truncate">@{username}</span>}
                        </p>
                      </div>
                      <Badge variant={state.v} dot>{state.t}</Badge>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Atividade recente</CardTitle>
          </CardHeader>
          <CardContent>
            {(notes.data?.length ?? 0) === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhuma atividade ainda.</p>
            ) : (
              <ul className="grid gap-2 text-sm">
                {notes.data!.map((n) => (
                  <li key={n.id} className="flex min-w-0 justify-between gap-2">
                    <span className="min-w-0 truncate">{NOTIFICATION_LABELS[n.type] ?? n.type}</span>
                    <time className="shrink-0 text-xs text-muted-foreground" dateTime={n.created_at}>
                      {fmt.format(new Date(n.created_at))}
                    </time>
                  </li>
                ))}
              </ul>
            )}
            <Link href={`/w/${slug}/notifications`} className="mt-3 inline-block text-sm font-medium text-primary-on-tint hover:underline">
              Ver notificações →
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
