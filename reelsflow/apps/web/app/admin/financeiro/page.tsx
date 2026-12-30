import { getOverview, getV3, periodOf3 } from "../data";
import { brt, money as moneyCur } from "../overview";
import { Kpi, LinkFilter, NotYet, PageHead, Panel, Rows, n } from "../ui";
import { VENDOR_LABEL, brl, money, usdMicros } from "../v3";

const PERIODS: [string, string][] = [["7", "7 dias"], ["30", "30 dias"], ["90", "90 dias"]];
const monthLabel = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("pt-BR", { month: "short", year: "2-digit", timeZone: "UTC" });

/**
 * Financeiro. Receita real = pagamentos do Asaas em modo real; sandbox aparece separado e nunca soma.
 * Custos fixos só existem quando o fundador os registra (confirmados ou estimados, sempre identificados).
 * Indicadores sem base confiável aparecem como "não calculável", com o motivo.
 */
export default async function AdminFinancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const days = periodOf3((await searchParams).periodo);
  const [o, v] = await Promise.all([getOverview(), getV3(days)]);
  const f = v.finance;
  const liveMrr = o.subscriptions.mrr.filter((m) => m.livemode);
  const testMrr = o.subscriptions.mrr.filter((m) => !m.livemode);
  const thisMonth = f.monthly.at(-1);
  const variableMonth = thisMonth?.ai_micros ?? 0;
  const fixed = f.fixed_costs;
  const fixedBy = (cur: "brl" | "usd", confirmed: boolean) => fixed.filter((c) => c.currency === cur && c.confirmed === confirmed).reduce((s, c) => s + c.amount_cents, 0);
  const fixedLine = (confirmed: boolean) =>
    (["usd", "brl"] as const)
      .map((cur) => fixedBy(cur, confirmed))
      .map((cents, i) => (cents ? money(cents, i === 0 ? "usd" : "brl") : null))
      .filter(Boolean)
      .join(" + ") || null;
  const realMonths = f.monthly.filter((m) => m.received_real > 0).length;
  const ticket = f.received_period_real.n ? f.received_period_real.net / f.received_period_real.n : null;

  // Margem: receita real (BRL) − custos variáveis confirmados (USD). Sem câmbio confirmado no banco, só é
  // calculável quando um dos lados é zero — e nunca com receita zero.
  const margin =
    f.received_month_real_cents <= 0 ? (
      <NotYet>Não calculável: nenhuma receita real no mês</NotYet>
    ) : variableMonth > 0 ? (
      <NotYet>Não calculável: receita em BRL e custos em USD sem câmbio confirmado</NotYet>
    ) : (
      `${brl(f.received_month_real_cents)} (sem custos variáveis no mês)`
    );

  return (
    <>
      <PageHead title="Financeiro" subtitle="Asaas em modo real · sandbox sempre separado" updated={brt(v.generated_at)}>
        <LinkFilter label="Período" base="/admin/financeiro" param="periodo" current={String(days)} options={PERIODS} />
      </PageHead>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="MRR real" value={liveMrr.length ? liveMrr.map((m) => moneyCur(m.cents, m.currency)).join(" · ") : moneyCur(0, "BRL")} hint={`${n(f.paying)} cliente(s) pagante(s)`} />
        <Kpi label="ARR real (MRR × 12)" value={liveMrr.length ? liveMrr.map((m) => moneyCur(m.cents * 12, m.currency)).join(" · ") : moneyCur(0, "BRL")} hint="projeção simples, sem churn" />
        <Kpi label="Recebido no mês" value={brl(f.received_month_real_cents)} hint="líquido · pagamentos reais" />
        <Kpi label="Inadimplência" value={brl(f.overdue_real.cents)} hint={`${n(f.overdue_real.n)} cobrança(s) vencida(s)`} />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Receita" hint={`Últimos ${days} dias · somente cobranças reais`}>
          <Rows
            rows={[
              ["Recebido (bruto)", `${brl(f.received_period_real.gross)} · ${n(f.received_period_real.n)} pagamento(s)`],
              ["Recebido (líquido de taxas)", brl(f.received_period_real.net)],
              ["Pendentes", `${brl(f.pending_real.cents)} · ${n(f.pending_real.n)}`],
              ["Vencidas (inadimplência)", `${brl(f.overdue_real.cents)} · ${n(f.overdue_real.n)}`],
              ["Reembolsos", `${brl(f.refunded_period_real.cents)} · ${n(f.refunded_period_real.n)}`],
              ["Ticket médio por pagamento", ticket === null ? <NotYet key="t">Não calculável: nenhum pagamento real</NotYet> : brl(ticket)],
            ]}
          />
        </Panel>

        <Panel title="Ambiente de teste (sandbox)" hint="Não é receita · exibido só para conferência">
          <Rows
            rows={[
              ["MRR de teste", testMrr.length ? testMrr.map((m) => `${moneyCur(m.cents, m.currency)} · ${n(m.subscriptions)} assinatura(s)`).join(" · ") : "—"],
              ["Recebido em teste no período", `${brl(f.received_period_test.net)} · ${n(f.received_period_test.n)}`],
              ["Cobranças de teste registradas", n(f.test_payments_total)],
            ]}
          />
        </Panel>

        <Panel title="Custos" hint="Variáveis medidos pelo sistema · fixos registrados pelo fundador">
          <Rows
            rows={[
              ["Variável confirmado no mês (IA + transcrição)", usdMicros(variableMonth)],
              ["Fixos confirmados (mensal)", fixedLine(true) ?? <NotYet key="fc">Nenhum registrado</NotYet>],
              ["Fixos estimados (mensal)", fixedLine(false) ?? <NotYet key="fe">Nenhum registrado</NotYet>],
              ["Margem de contribuição do mês", margin],
              ["Custo variável médio por pagante", f.paying ? usdMicros(variableMonth / f.paying) : <NotYet key="cp">Não calculável: nenhum cliente pagante real</NotYet>],
            ]}
          />
          {fixed.length > 0 && (
            <ul className="mt-3 grid gap-1 text-xs text-muted-foreground">
              {fixed.map((c) => (
                <li key={c.id}>
                  {VENDOR_LABEL[c.vendor] ?? c.vendor} · {c.description}: {money(c.amount_cents, c.currency)} {c.confirmed ? "(confirmado)" : "(estimado)"}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-muted-foreground">Custos fixos são cadastrados em Configurações administrativas. Nenhum valor é presumido.</p>
        </Panel>

        <Panel title="Indicadores de crescimento" hint="Só calculados com dados confiáveis">
          <Rows
            rows={[
              ["Previsão de receita", realMonths >= 3 ? <NotYet key="p">Disponível na próxima versão</NotYet> : <NotYet key="p">Não calculável: exige 3 meses com receita real ({realMonths} até agora)</NotYet>],
              ["CAC (custo de aquisição)", <NotYet key="c">Não disponível: gastos de aquisição não são registrados</NotYet>],
              ["LTV (valor do cliente)", <NotYet key="l">Não calculável: exige histórico real de churn</NotYet>],
              ["Rentabilidade por plano", <NotYet key="r">Não calculável: sem receita real por plano</NotYet>],
            ]}
          />
        </Panel>

        <Panel title="Histórico mensal" hint="Últimos 6 meses" className="lg:col-span-2">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[28rem] text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2 font-medium">Mês</th>
                  <th className="py-2 text-right font-medium">Recebido real</th>
                  <th className="py-2 text-right font-medium">Recebido teste</th>
                  <th className="py-2 text-right font-medium">Custo IA (USD)</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {f.monthly.map((m) => (
                  <tr key={m.month} className="border-b last:border-0">
                    <td className="py-2 capitalize">{monthLabel(m.month)}</td>
                    <td className="py-2 text-right">{brl(m.received_real)}</td>
                    <td className="py-2 text-right text-muted-foreground">{brl(m.received_test)}</td>
                    <td className="py-2 text-right">{usdMicros(m.ai_micros)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Planos e condições comerciais" hint="Contratos vigentes preservados" className="lg:col-span-2">
          <p className="text-sm text-muted-foreground">
            Criação de novas versões de planos, preços para novas contratações, cupons e promoções ainda não está habilitada no painel. Essas ações alteram o checkout e a
            cobrança no Asaas e exigem uma etapa própria, com autorização específica. Quando habilitadas, valerão só para novas contratações: preços já contratados e regras de
            cobrança vigentes não serão alterados retroativamente.
          </p>
        </Panel>
      </div>
    </>
  );
}
