import Link from "next/link";
import { ChevronRight, HardDrive, Layers, RefreshCw, Send } from "lucide-react";
import { formatBytes } from "@reelsflow/domain";
import { deployment, getDetails, getOverview } from "./data";
import { IN_FLIGHT, LEVEL_LABEL, type Level, brt, healthChecks, overall, sum } from "./overview";
import { AttentionItem, Bars, HealthBanner, Kpi, LevelChip, PageHead, Panel, n } from "./ui";

/** Visão geral: está tudo funcionando? quantos clientes? as publicações saem? o que pede atenção? */
export default async function AdminOverviewPage() {
  const [o, d] = await Promise.all([getOverview(), getDetails(7)]);
  const checks = healthChecks(o);
  const level = overall(checks);
  const issues = checks.filter((c) => c.level !== "ok");
  const all = d.publications.all_by_status;
  const reauth = o.accounts.filter((a) => a.status === "needs_reauth").reduce((s, a) => s + a.n, 0);
  const dep = deployment();
  const minutes = (iso: string | null) => (iso ? (Date.parse(o.generated_at) - Date.parse(iso)) / 60_000 : null);
  const workerMin = minutes(o.worker.last_seen_at);
  const zernioMin = minutes(o.integrations.zernio_last_check);
  const hasZernio = o.integrations.zernio_accounts_active + o.integrations.zernio_needs_reauth > 0;
  const capPct = d.storage.global_cap_bytes ? (d.storage.bucket_bytes / d.storage.global_cap_bytes) * 100 : null;

  const infra: { name: string; level: Level; detail: string }[] = [
    { name: "Supabase", level: "ok", detail: `banco respondeu · ${formatBytes(o.storage.database_bytes)}` },
    { name: "Vercel", level: dep.commit ? "ok" : "unknown", detail: dep.commit ? `deployment ${dep.commit}` : "dados de deployment indisponíveis" },
    {
      name: "Worker",
      level: workerMin === null ? "unknown" : workerMin <= 5 ? "ok" : workerMin <= 15 ? "warn" : "crit",
      detail: workerMin === null ? "sem sinal registrado" : `último sinal há ${Math.max(0, Math.round(workerMin))} min`,
    },
    {
      name: "Zernio",
      level: !hasZernio ? "unknown" : zernioMin !== null && zernioMin <= 30 ? (o.integrations.zernio_needs_reauth ? "warn" : "ok") : "crit",
      detail: !hasZernio ? "nenhuma conta conectada" : zernioMin === null ? "sem verificação" : `verificado há ${Math.round(zernioMin)} min`,
    },
    {
      name: "Armazenamento",
      level: capPct === null ? "unknown" : capPct >= 90 ? "crit" : capPct >= 75 ? "warn" : "ok",
      detail: capPct === null ? "teto não configurado" : `${Math.round(capPct)}% do teto de proteção`,
    },
  ];

  return (
    <>
      <PageHead title="Visão geral" subtitle="Supervisão da plataforma · dados reais agregados" updated={brt(o.generated_at)} />

      <HealthBanner
        level={level}
        title={`Plataforma: ${LEVEL_LABEL[level].toLowerCase()}`}
        detail={issues.length ? issues.map((c) => `${c.label} (${c.detail})`).join(" · ") : `${checks.length} indicadores verificados, todos normais.`}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi icon={Layers} label="Workspaces de clientes" value={n(o.clients.workspaces)} hint={o.clients.demo_workspaces ? `+ ${n(o.clients.demo_workspaces)} demonstração(ões) fora da conta` : `${n(o.clients.active_7d)} ativos em 7 dias`} />
        <Kpi icon={Send} label="Publicações realizadas" value={n(all.published ?? 0)} hint={`${n(o.publications.published_7d)} nos últimos 7 dias`} />
        <Kpi icon={RefreshCw} label="Contas para reconectar" value={n(reauth)} hint="dependem de ação do cliente" />
        <Kpi icon={HardDrive} label="Mídias armazenadas" value={formatBytes(o.storage.bytes)} hint={`${n(o.storage.assets)} arquivo(s) registrados`} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.15fr_1fr]">
        <Panel title="Publicações por situação" hint="Todo o histórico · clientes reais" action={<Link href="/admin/publicacoes" className="text-xs text-muted-foreground hover:text-foreground">Detalhes</Link>}>
          <Bars
            items={[
              { label: "Publicadas", value: all.published ?? 0 },
              { label: "Agendadas", value: sum(all, ["scheduled", "queued"]) },
              { label: "Rascunhos", value: all.draft ?? 0 },
              { label: "Aguardando revisão", value: all.needs_review ?? 0 },
              { label: "Canceladas", value: all.cancelled ?? 0 },
              { label: "Falhas", value: sum(all, ["failed_permanent", "failed_retryable"]) },
            ]}
          />
        </Panel>

        <Panel title="Central de atenção" hint="Agora">
          <div className="grid gap-3">
            <div>
              <div className="px-3 pb-1 text-xs font-medium text-muted-foreground">Técnicos (sistema)</div>
              <ul className="grid">
                <AttentionItem label="Publicações atrasadas" value={o.publications.overdue} level={(o.publications.oldest_overdue_seconds ?? 0) > 1800 ? "crit" : "warn"} href="/admin/publicacoes" />
                <AttentionItem label="Presas em processamento" value={o.publications.stuck_in_flight} level="warn" href="/admin/publicacoes" />
                <AttentionItem label="Falhas definitivas (24 h)" value={o.publications.failed_24h} level={o.publications.failed_24h >= 5 ? "crit" : "warn"} href="/admin/publicacoes" />
                <AttentionItem label="Aguardando nova tentativa" value={all.failed_retryable ?? 0} level="warn" href="/admin/publicacoes" />
                <AttentionItem label="Alertas operacionais abertos" value={o.alerts.open.length} level={o.alerts.open.some((a) => a.severity === "critical") ? "crit" : "warn"} href="/admin/infraestrutura" />
              </ul>
            </div>
            <div>
              <div className="px-3 pb-1 text-xs font-medium text-muted-foreground">Dependem do cliente</div>
              <ul className="grid">
                <AttentionItem label="Contas para reconectar" value={reauth} level="warn" href="/admin/clientes" />
                <AttentionItem label="Publicações aguardando revisão" value={all.needs_review ?? 0} level="warn" href="/admin/publicacoes" />
                <AttentionItem label="Bloqueadas por pausa ou campanha" value={Object.values(o.publications.waiting_client).reduce((s, v) => s + v, 0)} level="warn" href="/admin/publicacoes" />
              </ul>
            </div>
          </div>
        </Panel>
      </div>

      <Panel title="Infraestrutura" action={<Link href="/admin/infraestrutura" className="inline-flex items-center text-xs text-muted-foreground hover:text-foreground">Detalhes <ChevronRight className="size-3.5" aria-hidden /></Link>}>
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {infra.map((i) => (
            <li key={i.name} className="grid gap-1.5 rounded-lg border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">{i.name}</span>
                <LevelChip level={i.level} label={i.level === "ok" ? "OK" : i.level === "warn" ? "Atenção" : i.level === "crit" ? "Crítico" : "Indisponível"} />
              </div>
              <span className="text-xs text-muted-foreground">{i.detail}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">
          {n(sum(all, [...IN_FLIGHT]))} publicação(ões) em envio agora · custos fixos de fornecedores: não disponíveis no banco.
        </p>
      </Panel>
    </>
  );
}
