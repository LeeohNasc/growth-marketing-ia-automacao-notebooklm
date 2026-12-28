/** Formato devolvido por public.platform_admin_overview() (mig 65) e regras de saúde do painel. */
export type Overview = {
  generated_at: string;
  clients: { workspaces: number; demo_workspaces: number; new_7d: number; new_30d: number; members: number; users: number; active_7d: number };
  subscriptions: {
    by_plan_status: { plan: string; status: string; provider: string; n: number }[];
    past_due: number;
    cancel_at_period_end: number;
    mrr: { currency: string; livemode: boolean; subscriptions: number; cents: number }[];
    revenue_30d: { provider: string; livemode: boolean; payments: number; gross_cents: number; net_cents: number }[];
    refunded_30d: number;
  };
  accounts: { provider: string; platform: string; status: string; paused: boolean; n: number }[];
  storage: {
    bytes: number;
    assets: number;
    by_backend: { backend: string; workspaces: number; bytes: number }[];
    top_workspaces: { name: string; plan: string | null; bytes: number; assets: number }[];
    database_bytes: number;
    egress_month_bytes: number;
  };
  publications: {
    by_status: Record<string, number>;
    published_24h: number;
    published_7d: number;
    failed_24h: number;
    overdue: number;
    oldest_overdue_seconds: number | null;
    /** Pendentes bloqueadas por decisão do cliente (conta pausada, a reconectar, fila pausada, campanha inativa). */
    waiting_client: Record<string, number>;
    stuck_in_flight: number;
    top_errors_24h: { code: string; n: number }[];
  };
  media_jobs: Record<string, number>;
  worker: {
    last_seen_at: string | null;
    instances_5min: number;
    cron: { job: string; schedule: string; active: boolean; last_run: string | null; last_status: string | null; runs_24h: number; failures_24h: number }[];
  };
  integrations: {
    zernio_accounts_active: number;
    zernio_needs_reauth: number;
    zernio_last_check: string | null;
    native_tokens_expiring_7d: number;
    billing_events_failed_24h: number;
    billing_events_stuck: number;
    ai_errors_24h: number;
    transcribe_errors_24h: number;
  };
  costs: { ai_cost_micros_month: number; ai_requests_month: number; transcribe_cost_micros_month: number; transcribe_seconds_month: number; ai_monthly_cap_micros: number | null };
  security: {
    auth_rate_hits_24h: Record<string, number>;
    client_errors_24h: number;
    platform_admins: number;
    admin_views_24h: number;
    beta_invite_only: boolean | null;
    plan_quotas_enforced: boolean | null;
  };
  alerts: {
    open: { kind: string; severity: "warning" | "error" | "critical"; message: string; occurrences: number; first_seen_at: string; last_seen_at: string; workspace: string | null }[];
    resolved_24h: number;
  };
};

export type Level = "ok" | "warn" | "crit" | "unknown";
export type Check = { label: string; level: Level; detail: string; area: "publicacoes" | "infraestrutura" | "clientes" };

/** Formato devolvido por public.platform_admin_details(p_days) (mig 68). */
export type Details = {
  generated_at: string;
  period_days: 1 | 7 | 30;
  publications: {
    all_by_status: Record<string, number>;
    period: { created: number; published: number; failed_permanent: number };
    by_platform: { platform: string; published: number; failed: number; pending: number }[];
    daily: { day: string; published: number; failed: number }[];
    attempts: { total: number; retries: number; uncertain: number; duplicates: number };
  };
  clients: {
    signups_weekly: { week: string; n: number }[];
    subs_paying: number;
    subs_test: number;
    by_plan: { plan: string; paying: number; test: number; n: number }[];
    workspaces_with_accounts: number;
  };
  storage: {
    bucket_bytes: number;
    global_cap_bytes: number | null;
    workspace_cap_bytes: number | null;
    egress_cap_bytes: number | null;
    driver: string | null;
    workspaces_over_80: number;
    workspaces_full: number;
    quota_used_pct_avg: number | null;
  };
  worker: { kinds: { kind: string; version: string | null; last_seen_at: string; instances: number }[] };
  email: Record<string, number>;
};

const RANK: Record<Level, number> = { ok: 0, unknown: 1, warn: 2, crit: 3 };
/** Situação geral = o pior indicador. Nunca "saudável" só por não haver alertas abertos. */
export function overall(checks: Check[]): Level {
  return checks.reduce<Level>((w, c) => (RANK[c.level] > RANK[w] ? c.level : w), "ok");
}
export const LEVEL_LABEL: Record<Level, string> = { ok: "Operacional", warn: "Atenção necessária", crit: "Problema crítico", unknown: "Informação indisponível" };

const minutesSince = (iso: string | null, now: number) => (iso ? (now - Date.parse(iso)) / 60_000 : Infinity);

/** Indicadores de saúde derivados dos dados reais. Limiares conservadores, iguais aos do vigia do worker (5 min). */
export function healthChecks(o: Overview, now = Date.parse(o.generated_at)): Check[] {
  const worker = minutesSince(o.worker.last_seen_at, now);
  const cronFail = o.worker.cron.reduce((s, c) => s + c.failures_24h, 0);
  const crit = o.alerts.open.filter((a) => a.severity === "critical").length;
  const zernioAge = minutesSince(o.integrations.zernio_last_check, now);
  const hasZernio = o.integrations.zernio_accounts_active + o.integrations.zernio_needs_reauth > 0;
  return [
    {
      label: "Worker de publicação",
      area: "infraestrutura",
      level: !Number.isFinite(worker) ? "unknown" : worker <= 5 ? "ok" : worker <= 15 ? "warn" : "crit",
      detail: Number.isFinite(worker) ? `último sinal há ${Math.max(0, Math.round(worker))} min` : "sem sinal registrado",
    },
    {
      label: "Fila de publicações",
      area: "publicacoes",
      level: o.publications.overdue === 0 ? "ok" : (o.publications.oldest_overdue_seconds ?? 0) > 1800 ? "crit" : "warn",
      detail: o.publications.overdue
        ? `${o.publications.overdue} atrasada(s) · mais antiga ${duration(o.publications.oldest_overdue_seconds ?? 0)}`
        : "sem atrasos",
    },
    {
      label: "Envios em andamento",
      area: "publicacoes",
      level: o.publications.stuck_in_flight === 0 ? "ok" : "warn",
      detail: o.publications.stuck_in_flight ? `${o.publications.stuck_in_flight} sem progresso há mais de 30 min` : "sem travamentos",
    },
    {
      label: "Falhas de publicação (24 h)",
      area: "publicacoes",
      level: o.publications.failed_24h === 0 ? "ok" : o.publications.failed_24h < 5 ? "warn" : "crit",
      detail: `${o.publications.failed_24h} falha(s) definitiva(s)`,
    },
    {
      label: "Rotinas automáticas",
      area: "infraestrutura",
      level: o.worker.cron.length === 0 ? "unknown" : cronFail === 0 ? "ok" : "warn",
      detail: o.worker.cron.length === 0 ? "sem histórico disponível" : `${cronFail} falha(s) nas últimas 24 h`,
    },
    {
      label: "Zernio",
      area: "infraestrutura",
      level: !hasZernio ? "ok" : zernioAge <= 30 ? (o.integrations.zernio_needs_reauth ? "warn" : "ok") : "crit",
      detail: !hasZernio
        ? "nenhuma conta conectada"
        : `${o.integrations.zernio_needs_reauth} conta(s) para reconectar · verificada há ${Number.isFinite(zernioAge) ? Math.round(zernioAge) : "—"} min`,
    },
    {
      label: "Cobrança",
      area: "clientes",
      level: o.integrations.billing_events_stuck > 0 ? "crit" : o.integrations.billing_events_failed_24h > 0 || o.subscriptions.past_due > 0 ? "warn" : "ok",
      detail: `${o.integrations.billing_events_failed_24h} evento(s) com falha · ${o.subscriptions.past_due} inadimplente(s)`,
    },
    {
      label: "Alertas operacionais",
      area: "infraestrutura",
      level: crit ? "crit" : o.alerts.open.length ? "warn" : "ok",
      detail: `${crit} crítico(s) · ${o.alerts.open.length} aberto(s)`,
    },
  ];
}

/** 90 → "1 min", 7200 → "2 h", 1887708 → "22 dias". */
export function duration(seconds: number) {
  const m = Math.round(seconds / 60);
  if (m < 60) return `${Math.max(1, m)} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} dias`;
}

export const WAITING_REASON: Record<string, string> = {
  conta_pausada: "conta pausada pelo cliente",
  conta_reconectar: "conta precisa ser reconectada",
  fila_pausada: "fila pausada pelo cliente",
  campanha_inativa: "campanha encerrada ou pausada",
};

export function money(cents: number, currency: string) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: currency || "BRL" }).format((cents ?? 0) / 100);
}

/** "há 3 min", "há 2 h", "há 4 dias". */
export function rel(iso: string, now = Date.now()) {
  const m = Math.round((now - Date.parse(iso)) / 60_000);
  if (m < 1) return "agora";
  if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `há ${h} h`;
  return `há ${Math.round(h / 24)} dias`;
}

const BRT = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
/** "28/12/2026, 16:12" no horário de Brasília. */
export const brt = (iso: string) => BRT.format(new Date(iso));
export const dayLabel = (iso: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", day: "2-digit", month: "2-digit" }).format(new Date(iso));

export const PLATFORM: Record<string, string> = { instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube", facebook: "Facebook", linkedin: "LinkedIn", x: "X", threads: "Threads", pinterest: "Pinterest", mock: "Teste (simulada)", desconhecida: "Conta removida" };
export const IN_FLIGHT = ["preparing", "uploading", "processing_remote", "publishing"] as const;
export const sum = (r: Record<string, number>, keys: readonly string[]) => keys.reduce((s, k) => s + Number(r[k] ?? 0), 0);
