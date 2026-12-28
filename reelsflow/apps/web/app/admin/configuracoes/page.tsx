import Link from "next/link";
import { getV3 } from "../data";
import { brt } from "../overview";
import { AlertLevelsForm, FixedCostEndForm, FixedCostForm } from "../forms";
import { PageHead, Panel } from "../ui";
import { VENDOR_LABEL, money } from "../v3";

/**
 * Configurações administrativas. Cada alteração exige justificativa e fica registrada (antes e depois).
 * Não alteram clientes, planos, preços nem cobranças.
 */
export default async function AdminSettingsPage() {
  const v = await getV3(30);
  const [l1, l2, l3] = v.settings.alert_levels;
  return (
    <>
      <PageHead title="Configurações administrativas" subtitle="Limites de alerta, custos fixos e pausas ativas · tudo auditado" updated={brt(v.generated_at)} />

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Limites de alerta de consumo" hint={`Atual: ${l1}% atenção · ${l2}% alerta · ${l3}% crítico`}>
          <p className="mb-3 text-xs text-muted-foreground">
            Valem para cotas e tetos (armazenamento, egress, IA, contas na Zernio). Alertas só avisam: nenhum plano é contratado ou ampliado automaticamente.
          </p>
          <AlertLevelsForm levels={v.settings.alert_levels} />
        </Panel>

        <Panel title="Pausas de emergência ativas" hint="Criadas e encerradas em Publicações e automações">
          {v.holds.length ? (
            <ul className="grid gap-2 text-sm">
              {v.holds.map((h) => (
                <li key={h.id} className="rounded-lg border p-2.5">
                  <span className="font-medium">{h.scope === "provider" ? `Integração ${h.provider}` : h.scope === "workspace" ? `Workspace ${h.workspace}` : `Conta ${h.platform} · ${h.workspace}`}</span>
                  <span className="block text-xs text-muted-foreground">{h.reason}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nenhuma pausa ativa.</p>
          )}
          <Link href="/admin/publicacoes#pausas" className="mt-3 inline-block text-xs text-primary-on-tint hover:underline">
            Gerenciar pausas
          </Link>
        </Panel>

        <Panel title="Custos fixos mensais" hint="Registre só valores de fatura ou contrato; estimativas ficam identificadas" className="lg:col-span-2">
          <div className="grid gap-5 lg:grid-cols-2">
            <div>
              {v.finance.fixed_costs.length ? (
                <ul className="grid gap-2 text-sm">
                  {v.finance.fixed_costs.map((c) => (
                    <li key={c.id} className="grid gap-1 rounded-lg border p-2.5">
                      <div className="flex flex-wrap justify-between gap-2">
                        <span className="font-medium">
                          {VENDOR_LABEL[c.vendor] ?? c.vendor} · {c.description}
                        </span>
                        <span className="tabular-nums">{money(c.amount_cents, c.currency)}</span>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {c.confirmed ? "Confirmado" : "Estimativa"}
                        {c.source ? ` · ${c.source}` : ""}
                      </span>
                      <FixedCostEndForm id={c.id} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">Nenhum custo fixo registrado. O financeiro mostra “nenhum registrado” em vez de presumir valores.</p>
              )}
            </div>
            <FixedCostForm />
          </div>
        </Panel>

        <Panel title="Ainda não habilitado" hint="Exigem etapa própria e autorização específica" className="lg:col-span-2">
          <ul className="grid gap-1.5 text-sm text-muted-foreground">
            <li>Liberação de funcionalidades por cliente (feature flags).</li>
            <li>Modo de manutenção global.</li>
            <li>Suspensão de login de contas por abuso comprovado. Hoje a contenção é feita pausando os envios do workspace ou da conta.</li>
            <li>Versões de planos, preços para novas contratações, cupons e promoções.</li>
          </ul>
        </Panel>
      </div>
    </>
  );
}
