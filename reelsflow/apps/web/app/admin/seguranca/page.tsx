import { getV3, periodOf3 } from "../data";
import { brt } from "../overview";
import { Kpi, LevelChip, LinkFilter, PageHead, Panel, n } from "../ui";
import { ACTION_LABEL } from "../v3";

const PERIODS: [string, string][] = [["7", "7 dias"], ["30", "30 dias"], ["90", "90 dias"]];
const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const compact = (x: unknown) => {
  const s = JSON.stringify(x ?? {});
  return s === "{}" ? "—" : s.length > 140 ? `${s.slice(0, 140)}…` : s;
};

const ROLE_ACTION: Record<string, string> = { grant: "Concessão", revoke: "Revogação", reactivate: "Reativação", update: "Alteração", delete: "Exclusão" };

/** Inventário verificado no código (não é parecer jurídico). "Existe" = funcionalidade presente e testada. */
const LGPD: { item: string; status: "ok" | "warn"; detail: string }[] = [
  { item: "Exportação dos dados pelo titular", status: "ok", detail: "Conta → Exportar meus dados (arquivo com perfil, workspaces e registros do próprio usuário)." },
  { item: "Exclusão da conta", status: "ok", detail: "Conta → Excluir conta, com bloqueios de segurança (assinatura ativa, outros membros) e registro anonimizado da exclusão." },
  { item: "Correção de dados", status: "ok", detail: "Conta → Perfil (nome e preferências editáveis pelo próprio titular)." },
  { item: "Retenção e descarte", status: "ok", detail: "Limpeza automática de mídias excluídas e do histórico de tarefas agendadas." },
  { item: "Trilha de auditoria", status: "ok", detail: "Auditoria por workspace e registro de cada ação administrativa (responsável, data, justificativa, antes e depois)." },
  { item: "Feedbacks e avaliações", status: "ok", detail: "Isolados por usuário; aviso de uso para melhoria do produto; não publicados como depoimento." },
  { item: "Gestão de solicitações de privacidade", status: "warn", detail: "Ausente: pedidos formais (acesso, oposição, portabilidade por canal oficial) ainda não têm fila nem prazo controlado. Depende de revisão jurídica." },
  { item: "Política de privacidade e bases legais", status: "warn", detail: "Revisão jurídica pendente. Nada aqui substitui o parecer de um advogado." },
];

export default async function AdminSecurityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const days = periodOf3((await searchParams).periodo);
  const v = await getV3(days);
  const s = v.security;
  return (
    <>
      <PageHead title="Segurança e LGPD" subtitle="Acesso administrativo, auditoria e privacidade" updated={brt(v.generated_at)}>
        <LinkFilter label="Período" base="/admin/seguranca" param="periodo" current={String(days)} options={PERIODS} />
      </PageHead>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Administradores ativos" value={n(s.admins_active)} hint={s.admins_active === 1 ? "fundador único (esperado)" : "verificar: o esperado é 1"} />
        <Kpi label="Segundo fator nesta sessão" value={s.mfa_recent ? "Recente" : "Exigido"} hint={s.mfa_recent ? "ações sensíveis liberadas por 15 min" : "ações sensíveis pedirão o código"} />
        <Kpi label="Leituras do painel (24 h)" value={n(s.admin_views_24h)} hint="cada abertura de área é registrada" />
        <Kpi label="Contas excluídas" value={n(s.account_deletions_period)} hint={`pelos próprios titulares · ${days} dias`} />
      </div>

      <Panel title="Ações administrativas" hint="Últimas 30 · responsável é sempre o administrador da sessão">
        {s.admin_actions.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2 font-medium">Quando</th>
                  <th className="py-2 font-medium">Ação</th>
                  <th className="py-2 font-medium">Justificativa</th>
                  <th className="py-2 font-medium">Antes → depois</th>
                </tr>
              </thead>
              <tbody>
                {s.admin_actions.map((a, i) => (
                  <tr key={i} className="border-b align-top last:border-0">
                    <td className="py-2 pr-3 whitespace-nowrap tabular-nums">{when(a.at)}</td>
                    <td className="py-2 pr-3">
                      {ACTION_LABEL[a.action] ?? a.action}
                      <span className="block text-xs text-muted-foreground">{a.target_type}</span>
                    </td>
                    <td className="py-2 pr-3 break-words">{a.justification}</td>
                    <td className="py-2 font-mono text-[11px] break-all text-muted-foreground">
                      {compact(a.before)} → {compact(a.after)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhuma ação administrativa registrada.</p>
        )}
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Proteções ativas" hint="Verificadas no banco a cada leitura e ação">
          <ul className="grid gap-2 text-sm">
            {[
              "Fundador único: o painel recusa se houver mais de um administrador ativo.",
              "Sessão com segundo fator (aal2) para ler; código recente (15 min) para ações sensíveis.",
              "Autorização no banco: qualquer outra conta recebe 404, sem menu nem dados.",
              "Ninguém concede o papel a si mesmo; concessão só por operação de banco auditada.",
              "Sem acesso a arquivos, vídeos, legendas, credenciais ou e-mails dos clientes.",
              "Sem publicação em nome de clientes: ações apenas pausam ou retomam envios.",
            ].map((t) => (
              <li key={t} className="flex gap-2">
                <LevelChip level="ok" label="Ativa" />
                <span className="min-w-0">{t}</span>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="Mudanças no papel de administrador" hint="Concessões e revogações">
          {s.admin_role_changes.length ? (
            <ul className="grid gap-1 text-sm">
              {s.admin_role_changes.map((a, i) => (
                <li key={i} className="flex justify-between gap-3 border-b py-1.5 last:border-0">
                  <span>{ROLE_ACTION[a.action] ?? a.action}</span>
                  <span className="tabular-nums text-muted-foreground">{when(a.at)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nenhuma mudança registrada.</p>
          )}
        </Panel>
      </div>

      <Panel title="LGPD: inventário" hint="Levantamento técnico; sujeito a revisão jurídica">
        <ul className="grid gap-2.5 text-sm">
          {LGPD.map((l) => (
            <li key={l.item} className="grid gap-1 sm:grid-cols-[14rem_1fr] sm:gap-3">
              <span className="flex items-center gap-2 font-medium">
                <LevelChip level={l.status} label={l.status === "ok" ? "Existe" : "Pendente"} />
                <span className="min-w-0">{l.item}</span>
              </span>
              <span className="text-muted-foreground">{l.detail}</span>
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}
