import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { formatBytes } from "@reelsflow/domain";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { AdminMfa } from "./mfa";
import { type Overview, WAITING_REASON, duration, healthChecks, money, rel } from "./overview";

/**
 * Supervisão da plataforma (somente leitura). A autorização é do banco: `platform_admin_overview()`
 * só responde a quem está em app.platform_admins; para qualquer outra pessoa a página não existe (404).
 * Nada aqui altera contas, publicações ou assinaturas de clientes.
 */
export const metadata: Metadata = { title: "Supervisão da plataforma", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const int = new Intl.NumberFormat("pt-BR");
const n = (v: number | null | undefined) => int.format(Number(v ?? 0));

const PUB_STATUS: Record<string, string> = {
  scheduled: "Agendadas",
  queued: "Na fila",
  preparing: "Preparando",
  uploading: "Enviando",
  processing_remote: "Processando na rede",
  publishing: "Publicando",
  failed_retryable: "Aguardando nova tentativa",
  failed_permanent: "Falharam",
  uncertain: "Em conferência",
  needs_review: "Precisam de revisão",
};

const MEDIA_STATUS: Record<string, string> = {
  queued: "Na fila ou agendadas (inclui exclusões programadas)",
  running: "Processando",
  failed: "Falharam",
  succeeded: "Concluídas nas últimas 24 h",
};

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="rounded-lg border bg-background/40 p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="grid gap-3">{children}</CardContent>
    </Card>
  );
}

function Rows({ rows, empty = "Sem registros." }: { rows: [React.ReactNode, React.ReactNode][]; empty?: string }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <dl className="divide-y text-sm">
      {rows.map(([k, v], i) => (
        <div key={i} className="flex items-center justify-between gap-4 py-1.5">
          <dt className="min-w-0 truncate text-muted-foreground">{k}</dt>
          <dd className="shrink-0 tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export default async function PlatformAdminPage() {
  await requireUser();
  const supabase = await createClient();
  // Porta no banco: 'none' para qualquer pessoa que não seja o administrador (404, sem revelar o painel);
  // 'mfa_required' só para o próprio administrador sem o segundo fator nesta sessão.
  const { data: gate } = await supabase.rpc("platform_admin_gate");
  if (gate === "mfa_required") return <AdminMfa />;
  if (gate !== "ok") notFound();
  const { data, error } = await supabase.rpc("platform_admin_overview");
  if (error || !data) notFound();
  const o = data as unknown as Overview;
  const checks = healthChecks(o);
  const bad = checks.filter((c) => c.level !== "ok").length;
  const testRevenue = o.subscriptions.revenue_30d.some((r) => !r.livemode) || o.subscriptions.mrr.some((r) => !r.livemode);

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-between px-4 py-4 sm:px-6">
        <Logo href="/w" />
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="hidden sm:inline-flex">Somente leitura</Badge>
          <ThemeToggle />
          <Button asChild variant="ghost" size="sm">
            <Link href="/w">Voltar ao app</Link>
          </Button>
        </div>
      </header>
      <main className="mx-auto grid w-full max-w-6xl gap-6 px-4 pb-16 pt-2">
        <div>
          <h1 className="text-page-title">Supervisão da plataforma</h1>
          <p className="mt-1 text-[0.9375rem] text-muted-foreground">
            Dados reais do banco, agregados. Atualizado {rel(o.generated_at)}. Demonstrações ficam fora das métricas.
          </p>
        </div>

        <Section title="Saúde operacional" description={bad ? `${bad} ponto(s) de atenção` : "Tudo funcionando"}>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {checks.map((c) => (
              <li key={c.label} className="flex items-start justify-between gap-3 rounded-lg border p-3 text-sm">
                <div className="min-w-0">
                  <div className="font-medium">{c.label}</div>
                  <div className="text-muted-foreground">{c.detail}</div>
                </div>
                <Badge variant={c.level === "ok" ? "success" : c.level === "warn" ? "warning" : "destructive"} dot>
                  {c.level === "ok" ? "OK" : c.level === "warn" ? "Atenção" : "Crítico"}
                </Badge>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Alertas abertos" description={`${o.alerts.open.length} aberto(s) · ${n(o.alerts.resolved_24h)} resolvido(s) automaticamente nas últimas 24 h`}>
          {o.alerts.open.length ? (
            <ul className="grid gap-2">
              {o.alerts.open.map((a, i) => (
                <li key={i} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border p-3 text-sm">
                  <div className="min-w-0 flex-[1_1_20rem]">
                    <div className="font-medium">{a.message}</div>
                    <div className="text-xs text-muted-foreground">
                      {a.kind}
                      {a.workspace ? ` · ${a.workspace}` : ""} · {n(a.occurrences)} ocorrência(s) · desde {rel(a.first_seen_at)} · última {rel(a.last_seen_at)}
                    </div>
                  </div>
                  <Badge variant={a.severity === "critical" ? "destructive" : a.severity === "error" ? "destructive" : "warning"}>
                    {a.severity === "critical" ? "Crítico" : a.severity === "error" ? "Erro" : "Aviso"}
                  </Badge>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nenhum alerta aberto.</p>
          )}
        </Section>

        <div className="grid gap-6 lg:grid-cols-2">
          <Section title="Clientes">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Stat label="Workspaces" value={n(o.clients.workspaces)} hint={`${n(o.clients.demo_workspaces)} de demonstração à parte`} />
              <Stat label="Ativos em 7 dias" value={n(o.clients.active_7d)} />
              <Stat label="Novos (7 / 30 dias)" value={`${n(o.clients.new_7d)} / ${n(o.clients.new_30d)}`} />
              <Stat label="Membros" value={n(o.clients.members)} />
              <Stat label="Usuários" value={n(o.clients.users)} />
            </div>
          </Section>

          <Section title="Assinaturas e receita" description={testRevenue ? "Valores marcados como teste vêm do ambiente Sandbox e não são receita real." : undefined}>
            <Rows
              rows={[
                ...o.subscriptions.mrr.map((m): [React.ReactNode, React.ReactNode] => [
                  <>MRR contratado {!m.livemode && <Badge variant="outline">teste</Badge>}</>,
                  `${money(m.cents, m.currency)} · ${n(m.subscriptions)} assinatura(s)`,
                ]),
                ...o.subscriptions.revenue_30d.map((r): [React.ReactNode, React.ReactNode] => [
                  <>Recebido em 30 dias ({r.provider}) {!r.livemode && <Badge variant="outline">teste</Badge>}</>,
                  `${money(r.net_cents, "BRL")} líquido · ${n(r.payments)} pagamento(s)`,
                ]),
                ["Inadimplentes", n(o.subscriptions.past_due)],
                ["Cancelam no fim do período", n(o.subscriptions.cancel_at_period_end)],
                ["Estornos em 30 dias", n(o.subscriptions.refunded_30d)],
              ]}
            />
            <Rows rows={o.subscriptions.by_plan_status.map((s) => [`${s.plan} · ${s.status} · ${s.provider}`, n(s.n)])} />
          </Section>

          <Section title="Publicações e filas">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Stat label="Publicadas (24 h / 7 d)" value={`${n(o.publications.published_24h)} / ${n(o.publications.published_7d)}`} />
              <Stat label="Falharam (24 h)" value={n(o.publications.failed_24h)} />
              <Stat
                label="Atrasadas na fila"
                value={n(o.publications.overdue)}
                hint={o.publications.oldest_overdue_seconds ? `mais antiga há ${duration(o.publications.oldest_overdue_seconds)}` : "nenhuma"}
              />
              <Stat label="Sem progresso (30 min+)" value={n(o.publications.stuck_in_flight)} />
            </div>
            <Rows rows={Object.entries(o.publications.by_status).map(([k, v]) => [PUB_STATUS[k] ?? k, n(v)])} empty="Nenhuma publicação pendente." />
            {Object.keys(o.publications.waiting_client).length > 0 && (
              <>
                <div className="text-xs font-medium text-muted-foreground">Aguardando o cliente (não é falha do sistema)</div>
                <Rows rows={Object.entries(o.publications.waiting_client).map(([k, v]) => [WAITING_REASON[k] ?? k, n(v)])} />
              </>
            )}
            {o.publications.top_errors_24h.length > 0 && (
              <>
                <div className="text-xs font-medium text-muted-foreground">Erros mais frequentes (24 h)</div>
                <Rows rows={o.publications.top_errors_24h.map((e) => [e.code, n(e.n)])} />
              </>
            )}
            <div className="text-xs font-medium text-muted-foreground">Processamento de mídia</div>
            <Rows rows={Object.entries(o.media_jobs).map(([k, v]) => [MEDIA_STATUS[k] ?? k, n(v)])} empty="Fila de mídia vazia." />
          </Section>

          <Section title="Contas conectadas">
            <Rows
              rows={o.accounts.map((a) => [`${a.platform} · ${a.provider} · ${a.status}${a.paused ? " · pausada" : ""}`, n(a.n)])}
              empty="Nenhuma conta conectada."
            />
          </Section>

          <Section title="Armazenamento">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Stat label="Arquivos de clientes" value={formatBytes(o.storage.bytes)} hint={`${n(o.storage.assets)} arquivo(s)`} />
              <Stat label="Banco de dados" value={formatBytes(o.storage.database_bytes)} />
              <Stat label="Tráfego no mês" value={formatBytes(o.storage.egress_month_bytes)} />
            </div>
            <Rows rows={o.storage.by_backend.map((b) => [`${b.backend === "s3" ? "Cloudflare R2" : "Supabase"} · ${n(b.workspaces)} workspace(s)`, formatBytes(b.bytes)])} />
            {o.storage.top_workspaces.length > 0 && (
              <>
                <div className="text-xs font-medium text-muted-foreground">Maiores consumidores</div>
                <Rows rows={o.storage.top_workspaces.map((w) => [`${w.name} · ${w.plan ?? "sem plano"}`, `${formatBytes(w.bytes)} · ${n(w.assets)}`])} />
              </>
            )}
          </Section>

          <Section title="Integrações e worker">
            <Rows
              rows={[
                ["Worker: último sinal", o.worker.last_seen_at ? rel(o.worker.last_seen_at) : "nunca"],
                ["Zernio: contas ativas / precisam reconectar", `${n(o.integrations.zernio_accounts_active)} / ${n(o.integrations.zernio_needs_reauth)}`],
                ["Zernio: última verificação de saúde", o.integrations.zernio_last_check ? rel(o.integrations.zernio_last_check) : "nunca"],
                ["Meta direta: tokens vencendo em 7 dias", n(o.integrations.native_tokens_expiring_7d)],
                ["Cobrança: eventos com falha (24 h) / presos", `${n(o.integrations.billing_events_failed_24h)} / ${n(o.integrations.billing_events_stuck)}`],
                ["IA / transcrição: erros (24 h)", `${n(o.integrations.ai_errors_24h)} / ${n(o.integrations.transcribe_errors_24h)}`],
              ]}
            />
            {o.worker.cron.length > 0 && (
              <>
                <div className="text-xs font-medium text-muted-foreground">Rotinas automáticas</div>
                <Rows
                  rows={o.worker.cron.map((c) => [
                    `${c.job} (${c.schedule})`,
                    <span key={c.job}>
                      {c.last_run ? rel(c.last_run) : "nunca"} · {n(c.failures_24h)} falha(s)/24 h
                    </span>,
                  ])}
                />
              </>
            )}
          </Section>

          <Section title="Custos variáveis do mês" description="Valores reais registrados por chamada. Custos fixos de infraestrutura não ficam no banco.">
            <Rows
              rows={[
                ["IA", `${money(Math.round(o.costs.ai_cost_micros_month / 10_000), "USD")} · ${n(o.costs.ai_requests_month)} pedido(s)`],
                ["Teto mensal de IA", o.costs.ai_monthly_cap_micros ? money(Math.round(o.costs.ai_monthly_cap_micros / 10_000), "USD") : "sem teto"],
                ["Transcrição", `${money(Math.round(o.costs.transcribe_cost_micros_month / 10_000), "USD")} · ${n(Math.round(o.costs.transcribe_seconds_month / 60))} min`],
              ]}
            />
          </Section>

          <Section title="Segurança">
            <Rows
              rows={[
                ...Object.entries(o.security.auth_rate_hits_24h).map(([k, v]): [string, string] => [`Tentativas de acesso (${k}, 24 h)`, n(v)]),
                ["Erros no navegador (24 h)", n(o.security.client_errors_24h)],
                ["Administradores da plataforma", n(o.security.platform_admins)],
                ["Acessos a este painel (24 h)", n(o.security.admin_views_24h)],
                ["Cadastro", o.security.beta_invite_only ? "somente com convite" : "aberto"],
                ["Limites dos planos", o.security.plan_quotas_enforced ? "aplicados" : "desligados"],
              ]}
            />
          </Section>
        </div>
      </main>
    </div>
  );
}
