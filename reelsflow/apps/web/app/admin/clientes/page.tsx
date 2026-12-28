import { formatBytes } from "@reelsflow/domain";
import { getDetails, getOverview } from "../data";
import { PLATFORM, brt, dayLabel, money } from "../overview";
import { Bars, Columns, Kpi, PageHead, Panel, Rows, n, pct } from "../ui";

/** Visão comercial e operacional agregada. Sem e-mails, credenciais, arquivos ou conteúdo dos clientes. */
export default async function AdminClientsPage() {
  const [o, d] = await Promise.all([getOverview(), getDetails(30)]);
  const c = d.clients;
  const byPlatform = new Map<string, number>();
  let reauth = 0, paused = 0, active = 0;
  for (const a of o.accounts) {
    byPlatform.set(a.platform, (byPlatform.get(a.platform) ?? 0) + a.n);
    if (a.status === "needs_reauth") reauth += a.n;
    if (a.paused) paused += a.n;
    if (a.status === "active" && !a.paused) active += a.n;
  }
  const totalAccounts = [...byPlatform.values()].reduce((s, v) => s + v, 0);
  const liveMrr = o.subscriptions.mrr.filter((m) => m.livemode);
  const liveRevenue = o.subscriptions.revenue_30d.filter((r) => r.livemode);
  const testMrr = o.subscriptions.mrr.filter((m) => !m.livemode);

  return (
    <>
      <PageHead title="Clientes e contas" subtitle="Visão comercial e operacional · clientes reais (demonstrações excluídas)" updated={brt(d.generated_at)} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Workspaces" value={n(o.clients.workspaces)} hint={`${n(o.clients.users)} usuário(s) · ${n(o.clients.members)} membro(s)`} />
        <Kpi label="Novos cadastros (30 dias)" value={n(o.clients.new_30d)} hint={`${n(o.clients.new_7d)} nos últimos 7 dias`} />
        <Kpi label="Ativos em 7 dias" value={n(o.clients.active_7d)} hint="enviaram mídia ou criaram publicação" />
        <Kpi label="Assinaturas pagas confirmadas" value={n(c.subs_paying)} hint={`${n(c.subs_test)} de teste ou sem cobrança real`} />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Receita" hint="Só preços oficiais em modo real contam como receita">
          <Rows
            rows={[
              ["MRR real", liveMrr.length ? liveMrr.map((m) => money(m.cents, m.currency)).join(" · ") : "Sem assinaturas pagas reais"],
              ["Receita confirmada (30 dias)", liveRevenue.length ? liveRevenue.map((r) => `${money(r.net_cents, "BRL")} líquido (${r.provider})`).join(" · ") : "Sem pagamentos reais"],
              ["MRR de teste (sandbox)", testMrr.length ? testMrr.map((m) => `${money(m.cents, m.currency)} · ${n(m.subscriptions)} assinatura(s)`).join(" · ") : "—"],
              ["Inadimplentes", n(o.subscriptions.past_due)],
              ["Cancelam no fim do período", n(o.subscriptions.cancel_at_period_end)],
            ]}
          />
        </Panel>

        <Panel title="Distribuição por plano" hint="Assinaturas ativas · pagas e de teste">
          {c.by_plan.length ? (
            <>
              <Bars items={c.by_plan.map((p) => ({ label: p.plan, value: p.n }))} />
              <p className="mt-3 text-xs text-muted-foreground">{c.by_plan.map((p) => `${p.plan}: ${n(p.paying)} paga(s), ${n(p.test)} teste`).join(" · ")}</p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Nenhuma assinatura ativa.</p>
          )}
        </Panel>

        <Panel title="Novos workspaces por semana" hint="Últimas 12 semanas">
          <Columns label="Novos workspaces por semana" items={c.signups_weekly.map((w) => ({ key: w.week, label: dayLabel(w.week), value: w.n }))} />
        </Panel>

        <Panel title="Contas sociais conectadas" hint={`${n(c.workspaces_with_accounts)} workspace(s) com ao menos uma conta`}>
          <div className="mb-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg border p-2"><div className="text-lg font-semibold tabular-nums">{n(active)}</div><div className="text-xs text-muted-foreground">ativas</div></div>
            <div className="rounded-lg border p-2"><div className="text-lg font-semibold tabular-nums">{n(reauth)}</div><div className="text-xs text-muted-foreground">reconectar</div></div>
            <div className="rounded-lg border p-2"><div className="text-lg font-semibold tabular-nums">{n(paused)}</div><div className="text-xs text-muted-foreground">pausadas (podem estar também em reconectar)</div></div>
          </div>
          {totalAccounts ? <Bars items={[...byPlatform].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: PLATFORM[k] ?? k, value: v }))} /> : <p className="text-sm text-muted-foreground">Nenhuma conta conectada.</p>}
        </Panel>

        <Panel title="Cotas de armazenamento" hint="Uso de cada workspace frente ao limite do próprio plano" className="lg:col-span-2">
          <div className="grid gap-5 md:grid-cols-2">
            <Rows
              rows={[
                ["Uso médio da cota", pct(d.storage.quota_used_pct_avg)],
                ["Workspaces acima de 80%", n(d.storage.workspaces_over_80)],
                ["Workspaces no limite", n(d.storage.workspaces_full)],
                ["Teto por workspace (proteção da operação)", d.storage.workspace_cap_bytes ? formatBytes(d.storage.workspace_cap_bytes) : "Não configurado"],
              ]}
            />
            <div>
              <div className="mb-1 text-xs font-medium text-muted-foreground">Maiores consumidores</div>
              <Rows rows={o.storage.top_workspaces.slice(0, 5).map((w) => [`${w.name} · ${w.plan ?? "sem plano"}`, formatBytes(w.bytes)])} empty="Nenhum arquivo." />
            </div>
          </div>
        </Panel>
      </div>
    </>
  );
}
