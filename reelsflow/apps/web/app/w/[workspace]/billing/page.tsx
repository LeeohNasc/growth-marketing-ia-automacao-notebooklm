import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { formatBytes } from "@reelsflow/domain";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { BILLING_ERRORS, FEATURE_LABELS, LIMIT_LABELS, PROVIDER_STATUS, formatMoney, type CatalogPlan } from "@/lib/billing/labels";
import { listInvoices, type InvoiceLike } from "@/lib/billing/manage";
import { billingConfig, stripeGateway, supabaseBillingDb } from "@/lib/billing/server";
import { requireWorkspace } from "@/lib/session";
import { storageCapacity, type StorageCapacity } from "@/lib/limits";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { CheckoutStatus } from "./checkout-status";

export const metadata: Metadata = { title: "Plano e faturamento" };

const PLATFORM: Record<string, string> = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", youtube: "YouTube" };
const PAID = ["active", "trialing", "past_due", "unpaid"];

type Entitlements = {
  plan: string;
  plan_name: string | null;
  version: number;
  limits: Record<string, number>;
  features: Record<string, boolean>;
  usage: { seats: number; videos: number; storage_bytes: number; accounts_total: number; accounts_by_platform: Record<string, number> };
  quotas: Record<string, { used: number; limit: number | null }>;
  period_start: string;
  over_limit: { key: string; used: number; limit: number; platform?: string }[];
};

function Meter({ label, used, limit, format = (n: number) => n.toLocaleString("pt-BR") }: { label: string; used: number; limit: number; format?: (n: number) => string }) {
  const ratio = limit > 0 ? Math.min(1, used / limit) : 1;
  const tone = used > limit ? "bg-destructive" : ratio >= 0.8 ? "bg-warning" : "bg-chart-1";
  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap justify-between gap-x-2 text-sm">
        <span>{label}</span>
        <span className="tabular-nums text-muted-foreground">
          {format(used)} de {format(limit)}
          {used > limit ? <span className="ml-1 font-medium text-destructive">· acima do limite</span> : ratio >= 1 && <span className="ml-1 font-medium text-warning">· limite atingido</span>}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used}>
        <div className={cn("h-full rounded-full", tone)} style={{ width: `${ratio * 100}%` }} />
      </div>
    </div>
  );
}

function Unlimited({ label, used, format = (n: number) => n.toLocaleString("pt-BR") }: { label: string; used: number; format?: (n: number) => string }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-2 text-sm">
      <span>{label}</span>
      <span className="tabular-nums text-muted-foreground">{format(used)} · sem limite no plano</span>
    </div>
  );
}

/**
 * Armazenamento: a fonte canônica é storage_capacity (a mesma da Biblioteca e do Início). O limite que vale hoje é o
 * menor entre o contratado no plano e o teto operacional da infraestrutura; os dois aparecem, sem porcentagem inventada
 * quando a capacidade não pôde ser lida.
 */
function StorageRow({ label, cap, planLimit }: { label: string; cap: StorageCapacity | null; planLimit: number | undefined }) {
  if (!cap) {
    return (
      <div className="flex flex-wrap justify-between gap-x-2 text-sm" data-testid="billing-storage">
        <span>{label}</span>
        <span className="text-muted-foreground">Em verificação · não foi possível ler o uso agora</span>
      </div>
    );
  }
  const contracted = cap.plan_limit_bytes ?? planLimit;
  const reduced = typeof contracted === "number" && cap.limit_bytes < contracted;
  return (
    <div className="grid gap-1" data-testid="billing-storage">
      <Meter label={label} used={cap.used_bytes} limit={cap.limit_bytes} format={formatBytes} />
      <p className="text-xs text-muted-foreground">
        {reduced ? (
          <>
            Limite operacional atual: {formatBytes(cap.limit_bytes)} por workspace (fase beta, infraestrutura gratuita). Contratado no plano:{" "}
            {formatBytes(contracted)}. Até {formatBytes(cap.max_file_bytes)} por arquivo.
          </>
        ) : (
          <>Limite do plano. Até {formatBytes(cap.max_file_bytes)} por arquivo.</>
        )}
        {cap.service_full && " O armazenamento do serviço está cheio no momento; novos envios ficam bloqueados."}
      </p>
    </div>
  );
}

const INVOICE_STATUS: Record<string, string> = { paid: "Paga", open: "Em aberto", void: "Anulada", uncollectible: "Não cobrável", draft: "Rascunho" };

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });

export default async function BillingPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspace: string }>;
  searchParams: Promise<{ checkout?: string; billing_error?: string; billing_notice?: string; portal?: string }>;
}) {
  const { workspace: slug } = await params;
  const sp = await searchParams;
  const { workspace, role, user } = await requireWorkspace(slug);
  const supabase = await createClient();
  const cfg = billingConfig();
  const [{ data: sub }, { data: ent }, { data: catalog }, cap, { data: egressRaw }] = await Promise.all([
    supabase
      .from("subscriptions")
      .select("plan, status, provider_status, current_period_end, cancel_at_period_end, billing_interval, trial_end")
      .eq("workspace_id", workspace.id)
      .maybeSingle(),
    supabase.rpc("workspace_entitlements", { p_workspace: workspace.id }),
    supabase.rpc("billing_catalog", { p_livemode: cfg.livemode }), // padrão p_market = br (mig 53); chamada compatível com bancos sem a 53
    storageCapacity(workspace.id),
    // Estimado × medido (migration 54); sem a função no banco, a tela segue só com a estimativa.
    (supabase.rpc as unknown as (fn: string, a: object) => Promise<{ data: unknown }>)("workspace_egress", { p_workspace: workspace.id }),
  ]);
  const egress = egressRaw as { estimated_bytes: number; measured_bytes: number | null; measured_sources: string[] } | null;
  const e = ent as Entitlements | null;
  const plans = ((catalog as CatalogPlan[] | null) ?? []).filter((p) => p.prices.month || p.prices.year);
  const canManage = role === "owner" || role === "admin";
  const status = sub?.provider_status ? PROVIDER_STATUS[sub.provider_status] : null;
  const hasPaid = Boolean(sub?.provider_status && PAID.includes(sub.provider_status));
  const labels = Object.fromEntries([...(catalog as CatalogPlan[] | null ?? []).map((p) => [p.plan, p.name]), [e?.plan ?? "", e?.plan_name ?? ""]]);

  const limitRows = e
    ? Object.entries({
        social_accounts: e.usage.accounts_total,
        seats: e.usage.seats,
        videos: e.usage.videos,
        storage_bytes: e.usage.storage_bytes,
        ...Object.fromEntries(Object.entries(e.quotas).map(([k, v]) => [k, v.used])),
      })
    : [];
  let invoices: InvoiceLike[] | null = null;
  if (canManage && cfg.configured && sub?.provider_status) {
    invoices = await listInvoices({ stripe: stripeGateway(), db: supabaseBillingDb(), livemode: cfg.livemode }, { workspaceId: workspace.id, userId: user.id, limit: 6 }).catch(() => null);
  }
  const perPlatform = typeof e?.limits.accounts_per_platform === "number" ? e.limits.accounts_per_platform : undefined;
  const included = e ? Object.entries(e.features).filter(([, on]) => on).map(([k]) => FEATURE_LABELS[k] ?? k) : [];

  return (
    <div className="grid max-w-form gap-6">
      <PageHeader title="Plano e faturamento" description="Plano, limites e faturamento deste workspace." />

      {sp.checkout === "success" && <CheckoutStatus workspaceId={workspace.id} initialPlan={sub?.plan ?? "starter"} labels={labels} />}
      {sp.checkout === "canceled" && <Alert>Pagamento cancelado. Nenhuma cobrança foi feita e o plano não mudou. Você pode tentar de novo quando quiser.</Alert>}
      {sp.billing_error && <Alert variant="destructive">{BILLING_ERRORS[sp.billing_error] ?? "Não foi possível concluir a operação. Nada foi cobrado."}</Alert>}
      {sp.billing_notice === "manage" && <Alert>Este workspace já tem uma assinatura. Para mudar de plano, use “Mudar de plano ou periodicidade”.</Alert>}
      {sp.billing_notice === "canceled" && (
        <Alert>Cancelamento agendado. O plano continua valendo até o fim do período já pago; nada é apagado. Você pode reativar até lá.</Alert>
      )}
      {sp.billing_notice === "reactivated" && <Alert variant="success">Assinatura reativada. A renovação automática voltou a valer.</Alert>}
      {sp.portal === "retorno" && <Alert>Alterações feitas no portal de pagamento aparecem aqui assim que forem confirmadas pela Stripe.</Alert>}

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            Plano {e?.plan_name ?? "—"}
            {status && (
              <Badge variant={status.tone === "success" ? "success" : status.tone === "muted" ? "outline" : "warning"}>{status.label}</Badge>
            )}
            {cfg.configured && !cfg.livemode && <Badge variant="outline">Pagamentos em modo de teste</Badge>}
          </CardTitle>
          <CardDescription>
            {hasPaid && sub?.current_period_end ? (
              sub.cancel_at_period_end ? (
                <>Cancelamento agendado: o plano vale até {fmtDate(sub.current_period_end)} e depois volta ao Starter. Nada é apagado.</>
              ) : sub.provider_status === "trialing" && sub.trial_end ? (
                <>Período de teste até {fmtDate(sub.trial_end)}. A primeira cobrança acontece depois dessa data.</>
              ) : (
                <>
                  Próxima renovação em {fmtDate(sub.current_period_end)}
                  {sub.billing_interval === "year" ? " (anual)" : sub.billing_interval === "month" ? " (mensal)" : ""}.
                </>
              )
            ) : sub?.provider_status === "incomplete" ? (
              "O pagamento ainda não foi confirmado. O plano é liberado assim que a confirmação chegar ao nosso servidor."
            ) : (
              "Sem assinatura paga. Nada é cobrado neste workspace."
            )}
          </CardDescription>
        </CardHeader>
        {sub?.provider_status === "past_due" && (
          <CardContent>
            <Alert variant="warning">O último pagamento falhou. Atualize a forma de pagamento para não perder o plano.</Alert>
          </CardContent>
        )}
      </Card>

      {e && (
        <Card>
          <CardHeader>
            <CardTitle>Uso e limites</CardTitle>
            <CardDescription>Valores reais deste workspace. Itens mensais contam a partir de {fmtDate(e.period_start)}.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-5">
            {e.over_limit.length > 0 && (
              <Alert variant="warning">
                Este workspace está acima do limite do plano em: {e.over_limit.map((o) => (o.platform ? `${LIMIT_LABELS[o.key]} (${PLATFORM[o.platform] ?? o.platform})` : LIMIT_LABELS[o.key] ?? o.key)).join(", ")}. Nada foi apagado;
                novas criações desses itens ficam bloqueadas até você remover itens ou mudar de plano.{" "}
                <a className="underline" href={`/w/${slug}/accounts`}>
                  Ver contas
                </a>
                {" · "}
                <a className="underline" href={`/w/${slug}/team`}>
                  Ver equipe
                </a>
              </Alert>
            )}
            {limitRows.map(([k, used]) => {
              const label = LIMIT_LABELS[k] ?? k;
              const format = k === "storage_bytes" || k === "egress_bytes_month" ? formatBytes : undefined;
              if (k === "storage_bytes") return <StorageRow key={k} label={label} cap={cap} planLimit={e.limits[k]} />;
              const limit = e.limits[k];
              if (typeof limit === "number") return <Meter key={k} label={label} used={used} limit={limit} format={format} />;
              // Itens mensais sem limite só aparecem se houve uso (evita lista longa de "sem limite").
              if (k.endsWith("_month") && used === 0) return null;
              return <Unlimited key={k} label={label} used={used} format={format} />;
            })}
            {egress && (egress.estimated_bytes > 0 || egress.measured_bytes !== null) && (
              <p className="text-xs text-muted-foreground" data-testid="egress-note">
                Tráfego <strong>estimado</strong> = um download completo por vídeo aberto, baixado ou publicado ({formatBytes(egress.estimated_bytes)} no mês); é o
                valor usado no limite e tende a ficar acima do real.{" "}
                {egress.measured_bytes !== null
                  ? <>Tráfego <strong>medido</strong> pelo provedor: {formatBytes(egress.measured_bytes)}.</>
                  : <>Medição real do provedor ainda não disponível.</>}
              </p>
            )}
            {perPlatform !== undefined &&
              Object.keys(PLATFORM).map((p) => (
                <Meter key={p} label={`Contas ${PLATFORM[p]}`} used={e.usage.accounts_by_platform[p] ?? 0} limit={perPlatform} />
              ))}
            {included.length > 0 && (
              <p className="text-sm">
                <span className="font-medium">Recursos do plano:</span> {included.join(", ")}.
              </p>
            )}
            <p className="text-xs text-muted-foreground">Contas simuladas e vídeos na lixeira não contam nos limites (o bloqueio de envio usa a mesma regra).</p>
          </CardContent>
        </Card>
      )}

      {canManage && cfg.configured && hasPaid && (
        <Card>
          <CardHeader>
            <CardTitle>Gerenciar assinatura</CardTitle>
            <CardDescription>
              Troca de plano, cartão e faturas são feitos na página segura da Stripe. Ao subir de plano, a diferença é cobrada proporcionalmente; ao
              descer, a mudança vale no fim do período já pago.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["change_plan", "Mudar de plano ou periodicidade", "default"],
                  ["payment_method", "Forma de pagamento", "outline"],
                  ["invoices", "Faturas e recibos", "outline"],
                ] as const
              ).map(([intent, label, variant]) => (
                <form key={intent} action="/api/billing/portal" method="post">
                  <input type="hidden" name="workspace" value={workspace.id} />
                  <input type="hidden" name="intent" value={intent} />
                  <Button type="submit" size="sm" variant={variant}>
                    {label}
                  </Button>
                </form>
              ))}
            </div>
            {sub?.cancel_at_period_end ? (
              <form action="/api/billing/subscription" method="post">
                <input type="hidden" name="workspace" value={workspace.id} />
                <input type="hidden" name="action" value="reactivate" />
                <Button type="submit" size="sm">
                  Reativar assinatura
                </Button>
              </form>
            ) : (
              <details className="rounded-lg border p-3 text-sm">
                <summary className="cursor-pointer font-medium">Cancelar assinatura</summary>
                <p className="mt-2 text-muted-foreground">
                  O plano continua valendo até {sub?.current_period_end ? fmtDate(sub.current_period_end) : "o fim do período pago"} e depois volta ao Starter.
                  Nada é apagado: conteúdos, contas e agendamentos permanecem; acima dos limites do Starter, só novas criações ficam bloqueadas. Você pode reativar
                  até essa data.
                </p>
                <form action="/api/billing/subscription" method="post" className="mt-3">
                  <input type="hidden" name="workspace" value={workspace.id} />
                  <input type="hidden" name="action" value="cancel" />
                  <Button type="submit" size="sm" variant="outline">
                    Confirmar cancelamento no fim do período
                  </Button>
                </form>
              </details>
            )}
            {invoices && invoices.length > 0 && (
              <div className="grid gap-2">
                <h2 className="text-sm font-medium">Últimas faturas</h2>
                <ul className="divide-y rounded-lg border text-sm">
                  {invoices.map((i) => (
                    <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                      <span>{new Date(i.created * 1000).toLocaleDateString("pt-BR")}</span>
                      <span className="tabular-nums">{formatMoney(i.total, i.currency)}</span>
                      <span className="text-muted-foreground">{INVOICE_STATUS[i.status ?? ""] ?? i.status ?? "—"}</span>
                      {i.hosted_invoice_url ? (
                        <a className="underline" href={i.hosted_invoice_url} target="_blank" rel="noopener noreferrer">
                          Ver fatura<span className="sr-only"> de {new Date(i.created * 1000).toLocaleDateString("pt-BR")}</span>
                        </a>
                      ) : (
                        <span />
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {canManage && cfg.configured && !hasPaid && (
        <Card>
          <CardHeader>
            <CardTitle>Escolher um plano</CardTitle>
            <CardDescription>
              O pagamento é feito na página segura da Stripe. O plano só é liberado depois que o pagamento é confirmado ao nosso servidor.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {plans.length === 0 ? (
              <p className="text-sm text-muted-foreground">Os planos pagos ainda não estão disponíveis para contratação.</p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {plans.map((p) => (
                  <li key={p.plan} className="grid content-start gap-2 rounded-lg border p-4">
                    <span className="font-medium">{p.name}</span>
                    {p.audience && <span className="text-xs text-muted-foreground">{p.audience}</span>}
                    <ul className="grid gap-0.5 text-xs text-muted-foreground">
                      {(["social_accounts", "seats", "publications_month"] as const)
                        .filter((k) => typeof p.limits[k] === "number")
                        .map((k) => (
                          <li key={k}>
                            {LIMIT_LABELS[k]}: {p.limits[k]!.toLocaleString("pt-BR")}
                          </li>
                        ))}
                    </ul>
                    {(["month", "year"] as const).map((iv) =>
                      p.prices[iv] ? (
                        <form key={iv} action="/api/billing/checkout" method="post" className="grid">
                          <input type="hidden" name="workspace" value={workspace.id} />
                          <input type="hidden" name="plan" value={p.plan} />
                          <input type="hidden" name="interval" value={iv} />
                          <Button type="submit" size="sm" variant={iv === "month" ? "default" : "outline"}>
                            {formatMoney(p.prices[iv]!.amount, p.prices[iv]!.currency)}/{iv === "month" ? "mês" : "ano"} · Assinar
                          </Button>
                        </form>
                      ) : null,
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}
      {!cfg.configured && canManage && <p className="text-sm text-muted-foreground">A contratação de planos ainda não está disponível neste ambiente.</p>}
      {!canManage && <p className="text-sm text-muted-foreground">Somente o proprietário ou um administrador pode alterar o plano deste workspace.</p>}
    </div>
  );
}
