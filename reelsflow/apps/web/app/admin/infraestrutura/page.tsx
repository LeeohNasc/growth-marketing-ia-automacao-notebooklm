import { formatBytes } from "@reelsflow/domain";
import { deployment, getDetails, getOverview, getV3, getZernioCleanup } from "../data";
import { IN_FLIGHT, type Level, brt, healthChecks, money, rel, sum } from "../overview";
import { LevelChip, PageHead, Panel, Rows, n, pct } from "../ui";

const NA = <span className="text-muted-foreground">Não disponível</span>;
const usd = (micros: number) => money(Math.round(micros / 10_000), "USD");

/** Supervisão técnica e financeira: só indicadores com fonte confiável; o resto aparece como "Não disponível". */
export default async function AdminInfraPage() {
  const [o, d, v, zc] = await Promise.all([getOverview(), getDetails(30), getV3(30), getZernioCleanup()]);
  const [l1, l2, l3] = v.settings.alert_levels;
  const lvl = (p: number | null): Level => (p === null ? "unknown" : p >= l3 ? "crit" : p >= l1 ? "warn" : "ok");
  const lvlLabel = (p: number | null) => (p === null ? "Sem teto" : p >= l3 ? "Crítico" : p >= l2 ? "Alerta" : p >= l1 ? "Atenção" : "OK");
  const dep = deployment();
  const s = d.storage;
  const capPct = s.global_cap_bytes ? (s.bucket_bytes / s.global_cap_bytes) * 100 : null;
  const r2 = o.storage.by_backend.find((b) => b.backend === "s3");
  const sent = d.email.sent ?? 0, failed = d.email.failed ?? 0, skipped = d.email.skipped ?? 0, pending = d.email.pending ?? 0;
  const zernio = healthChecks(o).find((c) => c.label === "Zernio")!;
  const billingLevel: Level = o.integrations.billing_events_stuck > 0 ? "crit" : o.integrations.billing_events_failed_24h > 0 ? "warn" : "ok";
  const aiLevel: Level = o.integrations.ai_errors_24h + o.integrations.transcribe_errors_24h > 0 ? "warn" : "ok";
  const emailLevel: Level = failed > 0 ? "warn" : sent > 0 ? "ok" : "unknown";
  const variable = o.costs.ai_cost_micros_month + o.costs.transcribe_cost_micros_month;

  const PLAT: Record<string, string> = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", youtube: "YouTube" };
  const zcLevel: Level = !zc ? "unknown" : !zc.configured || !zc.scheduled || zc.failed_24h >= 3 ? "crit"
    : zc.kept > 0 || zc.retrying > 0 || zc.failed_24h > 0 ? "warn" : "ok";
  const zcLabel = !zc ? "Não disponível" : !zc.configured || !zc.scheduled ? "Não configurada" : zcLevel === "crit" ? "Falhando" : zcLevel === "warn" ? "Atenção" : "OK";

  const integrations: { name: string; level: Level; detail: string }[] = [
    { name: "Zernio (redes sociais)", level: zernio.level, detail: zernio.detail },
    {
      name: "Cloudflare R2",
      level: r2 ? "ok" : "unknown",
      detail: r2 ? `${n(r2.workspaces)} workspace(s) · ${formatBytes(r2.bytes)}` : `não ativado · armazenamento atual: ${s.driver === "s3" ? "R2" : "Supabase"}`,
    },
    { name: "Asaas (cobrança)", level: billingLevel, detail: `${n(o.integrations.billing_events_failed_24h)} evento(s) com falha em 24 h · ${n(o.integrations.billing_events_stuck)} preso(s)` },
    { name: "Inteligência artificial", level: aiLevel, detail: `${n(o.costs.ai_requests_month)} pedido(s) no mês · ${n(o.integrations.ai_errors_24h + o.integrations.transcribe_errors_24h)} erro(s) em 24 h` },
    {
      name: "E-mail",
      level: emailLevel,
      detail: sent || failed ? `${n(sent)} enviado(s), ${n(failed)} com falha em 30 dias` : `sem envios em 30 dias (${n(skipped)} não enviado(s), ${n(pending)} pendente(s)) — serviço de e-mail não confirmado`,
    },
  ];

  return (
    <>
      <PageHead title="Infraestrutura" subtitle="Supervisão técnica e financeira · só fontes confiáveis" updated={brt(d.generated_at)} />

      <Panel title="Consumo frente aos tetos" hint={`Alertas em ${l1}% · ${l2}% · ${l3}% (ajustáveis em Configurações) · nenhum plano é ampliado automaticamente`}>
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {(
            [
              ["Armazenamento (bucket)", capPct, s.global_cap_bytes ? `${formatBytes(s.bucket_bytes)} de ${formatBytes(s.global_cap_bytes)}` : "teto não configurado"],
              ["Egress do Supabase (mês)", s.egress_cap_bytes ? (o.storage.egress_month_bytes / s.egress_cap_bytes) * 100 : null, s.egress_cap_bytes ? `${formatBytes(o.storage.egress_month_bytes)} de ${formatBytes(s.egress_cap_bytes)} · medido pelo app` : "teto não configurado"],
              ["IA e transcrição (mês)", o.costs.ai_monthly_cap_micros ? (variable / o.costs.ai_monthly_cap_micros) * 100 : null, o.costs.ai_monthly_cap_micros ? `${usd(variable)} de ${usd(o.costs.ai_monthly_cap_micros)}` : "teto não configurado"],
              ["Contas na Zernio", null, `${n(o.integrations.zernio_accounts_active)} ativa(s) · custo por conta não informado pela Zernio`],
            ] as [string, number | null, string][]
          ).map(([name, p, detail]) => (
            <li key={name} className="grid gap-1.5 rounded-lg border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">{name}</span>
                <LevelChip level={lvl(p)} label={lvlLabel(p)} />
              </div>
              <span className="text-lg font-semibold tabular-nums">{p === null ? "—" : pct(p)}</span>
              <span className="text-xs text-muted-foreground">{detail}</span>
            </li>
          ))}
        </ul>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Supabase" hint="Banco e armazenamento de mídias">
          <Rows
            rows={[
              ["Banco de dados", <span key="db">respondeu · {formatBytes(o.storage.database_bytes)}</span>],
              ["Mídias no bucket", formatBytes(s.bucket_bytes)],
              ["Teto de proteção configurado", s.global_cap_bytes ? `${formatBytes(s.global_cap_bytes)} · ${pct(capPct)} em uso` : "Não configurado"],
              ["Tráfego de saída no mês (medido pelo app)", formatBytes(o.storage.egress_month_bytes)],
              ["Teto de tráfego configurado", s.egress_cap_bytes ? formatBytes(s.egress_cap_bytes) : "Não configurado"],
              ["Limites e consumo faturados pelo fornecedor", NA],
            ]}
          />
          {capPct !== null && (
            <div className="mt-3" aria-hidden>
              <div className="h-2 rounded-full bg-secondary">
                <div className={capPct >= l3 ? "h-full rounded-full bg-destructive" : capPct >= l1 ? "h-full rounded-full bg-warning" : "h-full rounded-full bg-primary"} style={{ width: `${Math.min(100, capPct)}%` }} />
              </div>
            </div>
          )}
          <p className="mt-2 text-xs text-muted-foreground">O teto de proteção é um limite da própria operação, abaixo do plano contratado; o volume faturado pelo Supabase pode ser diferente.</p>
        </Panel>

        <Panel title="Vercel" hint="Aplicação web">
          <Rows
            rows={[
              ["Aplicação", "respondendo (esta página foi gerada agora)"],
              ["Deployment atual", dep.commit ? `${dep.commit}${dep.branch ? ` · ${dep.branch}` : ""}` : NA],
              ["Ambiente", dep.env ? `${dep.site.includes("criaflow-demo") ? "Homologação" : dep.env} (alvo Vercel: ${dep.env})` : NA],
              ["Região", dep.region ?? NA],
              ["Erros reportados pelo navegador (24 h)", n(o.security.client_errors_24h)],
              ["Consumo e limites do plano", NA],
            ]}
          />
        </Panel>

        <Panel title="Worker de publicação">
          <Rows
            rows={[
              ["Último sinal", o.worker.last_seen_at ? `${rel(o.worker.last_seen_at)} · ${brt(o.worker.last_seen_at)}` : NA],
              ["Instâncias ativas (5 min)", n(o.worker.instances_5min)],
              ...d.worker.kinds.map((k): [string, string] => [`Versão em uso (${k.kind})`, `${k.version ?? "versão não informada"} · ${n(k.instances)} instância(s) em 7 dias`]),
              ["Publicações na fila agora", n(sum(o.publications.by_status, ["scheduled", "queued", "failed_retryable", ...IN_FLIGHT]))],
              ["Aguardando revisão do cliente (fora da fila)", n(o.publications.by_status.needs_review ?? 0)],
              ["Atrasadas / presas", `${n(o.publications.overdue)} / ${n(o.publications.stuck_in_flight)}`],
            ]}
          />
          {o.worker.cron.length > 0 && (
            <div className="mt-4">
              <div className="mb-1 text-xs font-medium text-muted-foreground">Rotinas automáticas (24 h)</div>
              <Rows rows={o.worker.cron.map((c) => [c.job, `${c.last_run ? rel(c.last_run) : "nunca"} · ${n(c.runs_24h)} exec. · ${n(c.failures_24h)} falha(s)`])} />
            </div>
          )}
        </Panel>

        <Panel title="Integrações">
          <ul className="grid gap-2">
            {integrations.map((i) => (
              <li key={i.name} className="flex items-start justify-between gap-3 rounded-lg border p-3 text-sm">
                <div className="min-w-0">
                  <div className="font-medium">{i.name}</div>
                  <div className="text-xs text-muted-foreground">{i.detail}</div>
                </div>
                <LevelChip level={i.level} label={i.level === "ok" ? "OK" : i.level === "warn" ? "Atenção" : i.level === "crit" ? "Crítico" : "Indisponível"} />
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="Custos do mês" hint="Separados por grau de confirmação">
          <Rows
            rows={[
              ["Custos fixos confirmados (fornecedores)", NA],
              ["Variável confirmado: inteligência artificial", `${usd(o.costs.ai_cost_micros_month)} · ${n(o.costs.ai_requests_month)} pedido(s)`],
              ["Variável confirmado: transcrição", `${usd(o.costs.transcribe_cost_micros_month)} · ${n(Math.round(o.costs.transcribe_seconds_month / 60))} min`],
              ["Total variável confirmado", usd(variable)],
              ["Teto mensal de IA configurado", o.costs.ai_monthly_cap_micros ? `${usd(o.costs.ai_monthly_cap_micros)} · ${pct((o.costs.ai_cost_micros_month / o.costs.ai_monthly_cap_micros) * 100)} usado` : "Não configurado"],
              ["Custos estimados", <span key="est" className="text-muted-foreground">Nenhum exibido (sem base confirmada)</span>],
              ["Custo médio por cliente pagante", d.clients.subs_paying ? usd(variable / d.clients.subs_paying) + " (só variáveis)" : <span key="cpp" className="text-muted-foreground">Não calculável: nenhum cliente pagante real</span>],
            ]}
          />
          <p className="mt-2 text-xs text-muted-foreground">Os variáveis vêm do registro de cada chamada. Custos fixos de Supabase, Vercel, Zernio e domínio não estão integrados ao banco.</p>
        </Panel>

        <Panel title="Limpeza de conexões abandonadas" hint="A cada 30 min, sem depender de acessos · só perfis vazios, encerrados e sem vínculo">
          <div className="mb-2"><LevelChip level={zcLevel} label={zcLabel} /></div>
          {zc ? (
            <Rows
              rows={[
                ["Última verificação", zc.last_check_at ? rel(zc.last_check_at) : "ainda não executada"],
                ["Última execução com itens", zc.last_run ? `${rel(zc.last_run.at)} · ${n(zc.last_run.done)} concluído(s), ${n(zc.last_run.kept)} preservado(s), ${n(zc.last_run.retry)} adiado(s)${zc.last_run.failed ? " · com falha" : ""}` : "nenhuma"],
                ["Execuções / com falha (24 h)", `${n(zc.runs_24h)} / ${n(zc.failed_24h)}`],
                ["Perfis vazios removidos (7 dias)", n(zc.removed_7d)],
                ["Conexões em andamento (intocadas)", n(zc.in_progress)],
                ["Aguardando limpeza / em nova tentativa", `${n(zc.queued)} / ${n(zc.retrying)}`],
                ["Preservados para revisão manual", zc.kept ? `${n(zc.kept)} · ${Object.entries(zc.kept_by_platform).map(([k, c]) => `${PLAT[k] ?? k} ${n(c)}`).join(", ")}` : "0"],
              ]}
            />
          ) : NA}
          <p className="mt-2 text-xs text-muted-foreground">Preservado = havia conta autorizada no perfil ou a remoção falhou 5 vezes. Nada é apagado nesses casos; revise na Zernio.</p>
        </Panel>

        <Panel title="Segurança e alertas">
          <Rows
            rows={[
              ["Administradores da plataforma", n(o.security.platform_admins)],
              ["Acessos a este painel (24 h)", n(o.security.admin_views_24h)],
              ...Object.entries(o.security.auth_rate_hits_24h).map(([k, v]): [string, string] => [`Tentativas de acesso limitadas (${k}, 24 h)`, n(v)]),
              ["Cadastro de novos usuários", o.security.beta_invite_only ? "somente com convite" : "aberto"],
              ["Limites dos planos", o.security.plan_quotas_enforced ? "aplicados" : "desligados"],
              ["Alertas abertos / resolvidos sozinhos (24 h)", `${n(o.alerts.open.length)} / ${n(o.alerts.resolved_24h)}`],
            ]}
          />
          {o.alerts.open.length > 0 && (
            <ul className="mt-3 grid gap-2">
              {o.alerts.open.slice(0, 8).map((a, i) => (
                <li key={i} className="rounded-lg border p-2.5 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium">{a.message}</span>
                    <LevelChip level={a.severity === "warning" ? "warn" : "crit"} label={a.severity === "critical" ? "Crítico" : a.severity === "error" ? "Erro" : "Aviso"} />
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {a.kind} · {n(a.occurrences)} ocorrência(s) · última {rel(a.last_seen_at)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
