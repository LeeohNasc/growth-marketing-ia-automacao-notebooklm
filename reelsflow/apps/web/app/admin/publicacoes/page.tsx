import { getDetails, getOverview, getV3, periodOf } from "../data";
import { HoldCreateForm, HoldReleaseForm } from "../forms";
import { IN_FLIGHT, PLATFORM, WAITING_REASON, brt, dayLabel, duration, rel, sum } from "../overview";
import { Bars, Columns, Kpi, PageHead, Panel, PeriodFilter, Rows, n, pct } from "../ui";

const STATUS: Record<string, string> = {
  published: "Publicadas",
  scheduled: "Agendadas",
  queued: "Na fila",
  preparing: "Preparando",
  uploading: "Enviando",
  processing_remote: "Processando na rede",
  publishing: "Publicando",
  failed_retryable: "Aguardando nova tentativa",
  failed_permanent: "Falharam",
  uncertain: "Em conferência",
  needs_review: "Aguardando revisão",
  draft: "Rascunhos",
  cancelled: "Canceladas",
};
/** Tempos curtos em segundos (a função `duration` arredonda para minutos). */
const secs = (x: number | null) => (x === null ? "—" : x < 1 ? "menos de 1 s" : x < 60 ? `${x} s` : duration(x));
const PERIOD: Record<1 | 7 | 30, string> = { 1: "últimas 24 h", 7: "últimos 7 dias", 30: "últimos 30 dias" };

/**
 * Operação automática de publicação. Leitura + pausa de emergência auditada. Não há controle de editar,
 * cancelar ou publicar conteúdo de clientes.
 */
export default async function AdminPublicationsPage({ searchParams }: { searchParams: Promise<{ periodo?: string }> }) {
  const days = periodOf((await searchParams).periodo);
  const [o, d, v] = await Promise.all([getOverview(), getDetails(days), getV3(30)]);
  const proc = v.publications.processing;
  const p = d.publications;
  const done = p.period.published + p.period.failed_permanent;
  const success = done ? (p.period.published / done) * 100 : null;
  const tick = o.worker.cron.find((c) => c.job.includes("worker-tick"));
  const total = Object.values(p.all_by_status).reduce((s, v) => s + v, 0);
  // linhas zeradas não informam nada (ex.: contas removidas sem atividade no período)
  const platforms = p.by_platform.filter((r) => r.published + r.failed + r.pending > 0);

  return (
    <>
      <PageHead title="Publicações e automações" subtitle={`Operação automática · ${PERIOD[days]}`} updated={brt(d.generated_at)}>
        <PeriodFilter base="/admin/publicacoes" current={days} />
      </PageHead>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Publicadas" value={n(p.period.published)} hint={PERIOD[days]} />
        <Kpi label="Falhas definitivas" value={n(p.period.failed_permanent)} hint={PERIOD[days]} />
        <Kpi label="Taxa de sucesso" value={pct(success)} hint={done ? `${n(done)} concluída(s) no período` : "sem conclusões no período"} />
        <Kpi label="Agendadas agora" value={n(sum(p.all_by_status, ["scheduled", "queued"]))} />
        <Kpi label="Em processamento" value={n(sum(p.all_by_status, [...IN_FLIGHT]))} hint={o.publications.stuck_in_flight ? `${n(o.publications.stuck_in_flight)} sem progresso há 30 min+` : "nenhuma travada"} />
        <Kpi label="Atrasadas" value={n(o.publications.overdue)} hint={o.publications.oldest_overdue_seconds ? `mais antiga há ${duration(o.publications.oldest_overdue_seconds)}` : "nenhuma"} />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Publicadas por dia" hint={PERIOD[days]}>
          {days === 1 ? (
            <p className="text-sm text-muted-foreground">
              {n(p.period.published)} publicada(s) e {n(p.period.failed_permanent)} falha(s) nas últimas 24 h. Escolha 7 ou 30 dias para ver o histórico diário.
            </p>
          ) : (
            <Columns label="Publicadas por dia" items={p.daily.map((x) => ({ key: x.day, label: dayLabel(x.day), value: x.published }))} />
          )}
        </Panel>

        <Panel title="Por rede social" hint={`Publicadas e falhas: ${PERIOD[days]} · pendentes: agora`}>
          {platforms.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th className="py-2 text-left font-medium">Rede</th>
                    <th className="py-2 text-right font-medium">Publicadas</th>
                    <th className="py-2 text-right font-medium">Falhas</th>
                    <th className="py-2 text-right font-medium">Pendentes</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {platforms.map((r) => (
                    <tr key={r.platform} className="border-b last:border-0">
                      <td className="py-2">{PLATFORM[r.platform] ?? r.platform}</td>
                      <td className="py-2 text-right">{n(r.published)}</td>
                      <td className="py-2 text-right">{n(r.failed)}</td>
                      <td className="py-2 text-right">{n(r.pending)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Nenhuma atividade no período.</p>
          )}
        </Panel>

        <Panel title="Situação da fila" hint={`Todas as publicações (${n(total)}) · agora`}>
          <Bars
            items={Object.entries(p.all_by_status)
              .sort((a, b) => b[1] - a[1])
              .map(([k, v]) => ({ label: STATUS[k] ?? k, value: v }))}
          />
          {Object.keys(o.publications.waiting_client).length > 0 && (
            <div className="mt-4">
              <div className="mb-1 text-xs font-medium text-muted-foreground">Aguardando o cliente (não é falha do sistema)</div>
              <Rows rows={Object.entries(o.publications.waiting_client).map(([k, v]) => [WAITING_REASON[k] ?? k, n(v)])} />
            </div>
          )}
        </Panel>

        <Panel title="Worker e tentativas" hint={`Tentativas: ${PERIOD[days]}`}>
          <Rows
            rows={[
              ["Último sinal do worker", o.worker.last_seen_at ? `${rel(o.worker.last_seen_at)} · ${brt(o.worker.last_seen_at)}` : "Não disponível"],
              ["Instâncias ativas (5 min)", n(o.worker.instances_5min)],
              ["Execução agendada do worker", tick ? `${tick.last_run ? rel(tick.last_run) : "nunca"} · ${n(tick.runs_24h)} execuções e ${n(tick.failures_24h)} falha(s) em 24 h` : "Não disponível"],
              ["Tentativas de envio", n(p.attempts.total)],
              ["Novas tentativas (retry)", n(p.attempts.retries)],
              ["Resultado incerto, em conferência", n(p.attempts.uncertain)],
              ["Duplicidades detectadas", n(p.attempts.duplicates)],
              ["Tempo de envio até publicar (30 dias)", proc.n ? `média ${secs(proc.avg_s)} · 95% em até ${secs(proc.p95_s)} · ${n(proc.n)} envio(s)` : "Sem envios concluídos"],
              ["Pendentes retidas por pausa administrativa", n(v.publications.held_jobs)],
            ]}
          />
          {o.publications.top_errors_24h.length > 0 && (
            <div className="mt-4">
              <div className="mb-1 text-xs font-medium text-muted-foreground">Erros mais frequentes (24 h)</div>
              <Rows rows={o.publications.top_errors_24h.map((e) => [e.code, n(e.n)])} />
            </div>
          )}
        </Panel>
      </div>

      <div id="pausas" className="grid scroll-mt-4 gap-5 lg:grid-cols-2">
        <Panel title="Pausas de emergência ativas" hint="Somente o fundador cria ou encerra · cada ação exige justificativa e código recente do autenticador">
          {v.holds.length ? (
            <ul className="grid gap-3 text-sm">
              {v.holds.map((h) => (
                <li key={h.id} className="grid gap-1.5 rounded-lg border p-3">
                  <span className="font-medium">
                    {h.scope === "provider" ? `Integração ${h.provider === "zernio" ? "Zernio" : "conexão direta"} · ${n(h.accounts_paused)} conta(s)` : h.scope === "workspace" ? `Workspace ${h.workspace}` : `Conta ${PLATFORM[h.platform ?? ""] ?? h.platform} · ${h.workspace}`}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    desde {brt(h.created_at)} · {h.reason}
                  </span>
                  <HoldReleaseForm id={h.id} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nenhuma pausa ativa. A operação segue automática.</p>
          )}
        </Panel>

        <Panel title="Pausar envios" hint="Para incidentes, abuso comprovado ou instabilidade de integração">
          <p className="mb-3 text-xs text-muted-foreground">
            Pausa apenas o envio automático; nada é publicado, editado ou apagado. Enquanto a pausa existir, o cliente não consegue retirá-la. Na retomada, o envio respeita
            a regra de uma publicação por vez por conta, e o que passou do horário vai para revisão do cliente.
          </p>
          <HoldCreateForm
            platformLabel={PLATFORM}
            targets={{ workspaces: v.clients.workspaces.map((w) => ({ id: w.id, name: w.name, accounts: w.accounts.map((a) => ({ id: a.id, platform: a.platform, paused: a.paused })) })) }}
          />
        </Panel>
      </div>
    </>
  );
}
