import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { SimulatedBadge } from "@/components/platform-label";
import { TechDetails } from "@/components/tech-details";
import Link from "next/link";
import { Temporal } from "temporal-polyfill";
import { Activity, BarChart3, Lightbulb, ListOrdered, PlaySquare } from "lucide-react";
import { SOCIAL_PLATFORM_LABELS } from "@reelsflow/domain";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ERROR_CLASS_LABELS } from "@/lib/labels";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { loadContentAnalytics, resolvePeriod, type Period } from "@/lib/content-analytics";
import { AccountBars, DailyColumns, type AccountRow, type Day } from "./charts";
import { MetricLegend, NetworkFilter, PeriodPicker, StaleNotice, SyncNotice } from "./content-ui";
import { ContentOverview, InsightsTab, RankingTab } from "./tabs";

export const metadata: Metadata = { title: "Resultados" };

type Analytics = {
  published: number;
  /** Publicações de contas simuladas no período: ficam fora de todos os números. */
  simulated?: number;
  failed: number;
  delay_p50_s: number | null;
  delay_p95_s: number | null;
  first_attempt_rate: number | null;
  reconciled: number;
  by_day: Day[];
  by_account: AccountRow[];
  failure_reasons: { reason: string; n: number }[];
};


function fmtDelay(s: number | null) {
  if (s === null || s === undefined) return "—";
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${(s / 3600).toFixed(1).replace(".", ",")} h`;
}
const pct = (v: number | null) => (v === null ? "—" : `${(v * 100).toFixed(1).replace(".", ",")}%`);

const TABS = [
  { key: "overview", label: "Audiência", icon: BarChart3 },
  { key: "operation", label: "Operação", icon: Activity },
  { key: "ranking", label: "Ranking de vídeos", icon: ListOrdered },
  { key: "video", label: "Análise individual", icon: PlaySquare },
  { key: "insights", label: "Insights com IA", icon: Lightbulb },
] as const;
type TabKey = (typeof TABS)[number]["key"];

type Search = { days?: string; from?: string; to?: string; tab?: string; sort?: string; origin?: string; scope?: string; rede?: string };

export default async function AnalyticsPage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<Search> }) {
  const { workspace: slug } = await params;
  const sp = await searchParams;
  const { workspace } = await requireWorkspace(slug);
  const tz = workspace.default_timezone;
  const period = resolvePeriod(tz, sp);
  const tab: TabKey = TABS.some((t) => t.key === sp.tab) ? (sp.tab as TabKey) : "overview";
  const base = `/w/${slug}/analytics`;
  const periodQs: Record<string, string> = period.key === "custom" ? { from: period.fromDay, to: period.toDay } : { days: period.key };
  const loaded = await loadContentAnalytics(workspace.id, period);
  // Filtro por rede: só recorta os posts reais carregados; nada é recalculado ou estimado.
  const networks = [...new Set(loaded.all.map((p) => p.platform as string))].sort();
  const rede = sp.rede && networks.includes(sp.rede) ? sp.rede : "all";
  const byNet = <T extends { platform: string }>(xs: T[]) => (rede === "all" ? xs : xs.filter((p) => p.platform === rede));
  const content = { ...loaded, all: byNet(loaded.all), inPeriod: byNet(loaded.inPeriod) };
  const contentTab = tab === "overview" || tab === "ranking" || tab === "video";

  return (
    <div className="grid max-w-page gap-6">
      <PageHeader title="Resultados" description="Resultados reais dos conteúdos nas redes e desempenho operacional das publicações. Nada aqui é estimado." />

      <nav aria-label="Seções de resultados" className="flex gap-1 overflow-x-auto border-b">
        {TABS.map(({ key, label, icon: Icon }) => (
          <Link
            key={key}
            href={`${base}?${new URLSearchParams({ ...periodQs, tab: key, ...(rede !== "all" && key !== "operation" && key !== "insights" ? { rede } : {}) }).toString()}`}
            aria-current={key === tab ? "page" : undefined}
            className={`-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-2 text-sm ${key === tab ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            <Icon className="size-4" aria-hidden /> {label}
          </Link>
        ))}
      </nav>

      {tab !== "insights" && (
        <div className="flex flex-wrap items-center justify-between gap-3" data-testid="analytics-filters">
          <PeriodPicker base={base} period={period} extra={{ tab, ...(sp.sort ? { sort: sp.sort } : {}), ...(sp.origin ? { origin: sp.origin } : {}), ...(contentTab && rede !== "all" ? { rede } : {}) }} />
          {contentTab && (
            <NetworkFilter base={base} current={rede} networks={networks} labels={SOCIAL_PLATFORM_LABELS} extra={{ ...periodQs, tab, ...(sp.sort ? { sort: sp.sort } : {}), ...(sp.origin ? { origin: sp.origin } : {}) }} />
          )}
        </div>
      )}

      {contentTab && <StaleNotice sync={content.sync} tz={tz} />}
      {contentTab && <SyncNotice sync={content.sync} slug={slug} />}
      {contentTab && <MetricLegend />}

      {tab === "overview" && <ContentOverview slug={slug} tz={tz} period={period} data={content} />}
      {tab === "operation" && <OperationalSection workspaceId={workspace.id} tz={tz} period={period} />}
      {(tab === "ranking" || tab === "video") && (
        <RankingTab slug={slug} tz={tz} period={period} data={content} sort={sp.sort} origin={sp.origin} scope={sp.scope} mode={tab} periodQs={{ ...periodQs, ...(rede !== "all" ? { rede } : {}) }} />
      )}
      {tab === "insights" && <InsightsTab />}
    </div>
  );
}

/** Indicadores operacionais (dados do próprio Zellon AI) — mesmos de antes, agora no período escolhido. */
async function OperationalSection({ workspaceId, tz, period }: { workspaceId: string; tz: string; period: Period }) {
  const supabase = await createClient();
  const { data } = await supabase.rpc("publication_analytics", { p_workspace: workspaceId, p_from: period.fromIso, p_to: period.toIso });
  const a = data as Analytics | null;
  const start = Temporal.PlainDate.from(period.fromDay);
  const nDays = start.until(Temporal.PlainDate.from(period.toDay)).days + 1;
  const byDay = new Map((a?.by_day ?? []).map((d) => [d.day, d]));
  const series: Day[] = Array.from({ length: nDays }, (_, i) => {
    const d = start.add({ days: i }).toString();
    return byDay.get(d) ?? { day: d, published: 0, failed: 0, other: 0 };
  });
  const finished = (a?.published ?? 0) + (a?.failed ?? 0);
  const successRate = finished ? (a!.published / finished) : null;

  const kpis = [
    { label: "Publicadas", value: a ? a.published.toLocaleString("pt-BR") : "—" },
    { label: "Taxa de sucesso", value: pct(successRate), hint: "publicadas ÷ (publicadas + falhas definitivas)" },
    { label: "Não publicadas", value: a ? a.failed.toLocaleString("pt-BR") : "—", hint: "falharam mesmo depois das novas tentativas" },
  ];
  // Indicadores de operação: úteis para diagnóstico, não para decidir conteúdo.
  const techKpis = [
    { label: "Sucesso na 1ª tentativa", value: pct(a?.first_attempt_rate ?? null) },
    { label: "Atraso mediano (efetivo − previsto)", value: fmtDelay(a?.delay_p50_s ?? null) },
    { label: "Atraso p95", value: fmtDelay(a?.delay_p95_s ?? null) },
  ];

  return (
    <>
      <section aria-label="Indicadores operacionais" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {kpis.map((k) => (
          <Card key={k.label}>
            <CardHeader className="pb-1">
              <CardDescription>{k.label}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-3xl font-semibold tabular-nums">{k.value}</p>
              {k.hint && <p className="mt-1 text-xs text-muted-foreground">{k.hint}</p>}
            </CardContent>
          </Card>
        ))}
      </section>
      {(a?.simulated ?? 0) > 0 && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <SimulatedBadge />
          {a!.simulated === 1 ? "1 publicação de conta de teste não entra" : `${a!.simulated!.toLocaleString("pt-BR")} publicações de contas de teste não entram`} nestes números.
        </p>
      )}
      <TechDetails label="Indicadores técnicos">
        {techKpis.map((k) => (
          <span key={k.label}>
            {k.label}: <strong className="tabular-nums text-foreground">{k.value}</strong>
          </span>
        ))}
      </TechDetails>

      {finished === 0 && (a?.by_day.length ?? 0) === 0 ? (
        <p className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">Nenhuma publicação prevista neste período.</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-3">
            <CardHeader>
              <CardTitle>Publicações realizadas por dia</CardTitle>
              <CardDescription>Pelo dia previsto, em {tz.replaceAll("_", " ")}. Passe o mouse sobre um dia para ver falhas e pendentes, ou abra a tabela abaixo.</CardDescription>
            </CardHeader>
            <CardContent>
              <DailyColumns days={series} />
            </CardContent>
          </Card>
          <div className="grid content-start gap-6 lg:col-span-2">
            <Card>
              <CardHeader>
                <CardTitle>Por conta</CardTitle>
              </CardHeader>
              <CardContent>
                {(a?.by_account.length ?? 0) === 0 ? <p className="text-sm text-muted-foreground">Sem dados.</p> : <AccountBars rows={a!.by_account} platformLabel={SOCIAL_PLATFORM_LABELS} />}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Motivos de falha</CardTitle>
                <CardDescription>{a?.reconciled ? `${a.reconciled} publicação(ões) confirmadas por reconciliação após resposta incerta.` : "Falhas definitivas no período."}</CardDescription>
              </CardHeader>
              <CardContent>
                {(a?.failure_reasons.length ?? 0) === 0 ? (
                  <p className="text-sm text-muted-foreground">Nenhuma falha definitiva.</p>
                ) : (
                  <ul className="divide-y text-sm">
                    {a!.failure_reasons.map((f) => (
                      <li key={f.reason} className="flex justify-between py-1.5">
                        <span>{ERROR_CLASS_LABELS[f.reason] ?? f.reason}</span>
                        <span className="tabular-nums">{f.n}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

    </>
  );
}
