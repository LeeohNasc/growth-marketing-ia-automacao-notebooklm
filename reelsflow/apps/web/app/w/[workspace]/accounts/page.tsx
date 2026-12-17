import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import type { Metadata } from "next";
import { simulatedAccountsEnabled } from "@reelsflow/connectors";
import { can } from "@reelsflow/domain";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { instagramConfig } from "@/lib/instagram";
import { metaConfig } from "@/lib/meta";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { AccountRow, CreateSimulatedForm } from "./accounts-client";
import { Link2, Plus, ShieldCheck } from "lucide-react";
import { GoToNetworks, ZernioConnect } from "./zernio-connect";
import { zernioConnectStatus, zernioSelfConnectFlag } from "@/lib/zernio";

export const metadata: Metadata = { title: "Contas conectadas" };

const NOTICES: Record<string, { text: string; ok?: boolean }> = {
  not_configured: { text: "A conexão pelo Facebook está indisponível neste ambiente." },
  denied: { text: "A autorização foi cancelada ou recusada na Meta." },
  invalid_state: { text: "A sessão de conexão expirou ou já foi usada. Tente novamente." },
  error: { text: "Não foi possível concluir a conexão com a Meta. Tente novamente em instantes." },
  forbidden: { text: "Somente administradores podem conectar contas." },
};

const IG_NOTICES: Record<string, { text: string; ok?: boolean }> = {
  connected: { text: "Conta do Instagram conectada. Ela já pode ser escolhida como destino nas campanhas.", ok: true },
  not_configured: { text: "A conexão pelo Instagram está indisponível neste ambiente." },
  denied: { text: "A autorização foi cancelada ou recusada no Instagram." },
  invalid_state: { text: "A sessão de conexão expirou ou já foi usada. Tente novamente." },
  account_mismatch: { text: "O Instagram devolveu dados de outra conta. Nada foi salvo; tente novamente." },
  missing_scopes: { text: "Conta conectada, mas sem a permissão de publicar conteúdo. Reconecte e mantenha todas as permissões marcadas." },
  plan_limit: { text: "O plano deste workspace não permite mais contas do Instagram." },
  error: { text: "Não foi possível concluir a conexão com o Instagram. Verifique se a conta é profissional (Empresa ou Criador de conteúdo) e tente de novo." },
  forbidden: { text: "Somente administradores podem conectar contas." },
};

export default async function AccountsPage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ meta?: string; ig?: string; connected?: string; zernio?: string; error?: string; attempt?: string; accountId?: string }> }) {
  const { workspace: slug } = await params;
  const sp = await searchParams;
  const { workspace, role } = await requireWorkspace(slug);
  const supabase = await createClient();
  const [{ data: accounts, error: accountsError }, { data: caps }, { data: entitlements }] = await Promise.all([
    supabase.from("social_accounts").select("*").eq("workspace_id", workspace.id).order("created_at"),
    supabase.from("social_account_capabilities").select("social_account_id, capability, granted").eq("workspace_id", workspace.id),
    supabase.rpc("workspace_entitlements", { p_workspace: workspace.id }),
  ]);
  const metaEnabled = metaConfig() !== null;
  const igEnabled = instagramConfig() !== null;
  const notice = sp.meta ? NOTICES[sp.meta] : undefined;
  const igNotice = sp.ig ? IG_NOTICES[sp.ig] : undefined;
  const canManage = can(role, "editWorkspaceSettings");
  const simulated = simulatedAccountsEnabled(process.env.ENABLE_SIMULATED_ACCOUNTS);
  // Conexão pelo próprio cliente (Zernio): só aparece como disponível quando a Edge Function confirma que está pronta
  // (publicada, ligada, com chave e endereço de retorno). Só quem pode conectar paga a consulta.
  const zernioStatus = canManage ? await zernioConnectStatus() : "off";
  const zernioSelfConnect = zernioStatus === "ready";
  const anyNetwork = zernioSelfConnect || igEnabled || metaEnabled;

  // Snapshot desta requisição autenticada, compartilhado com as linhas renderizadas no cliente.
  // eslint-disable-next-line react-hooks/purity
  const renderedAt = Date.now();
  const connected = (accounts ?? []).filter((a) => a.platform !== "mock" && a.status === "active" && (!a.token_expires_at || Date.parse(a.token_expires_at) > renderedAt)).length;
  const plan = entitlements as { limits?: { accounts_per_platform?: number; social_accounts?: number }; usage?: { accounts_total?: number; accounts_by_platform?: Record<string, number> } } | null;
  const limit = plan?.limits?.accounts_per_platform;
  const totalLimit = plan?.limits?.social_accounts;

  return (
    <div className="grid max-w-list gap-8">
      <PageHeader title="Contas conectadas" description="Conecte e gerencie suas redes sociais em um só lugar." global={false} tabs={false} actions={canManage && <GoToNetworks><Plus aria-hidden="true" /> Conectar conta</GoToNetworks>} />

      {notice && <Alert variant="destructive">{notice.text}</Alert>}
      {igNotice && <Alert variant={igNotice.ok ? "success" : "destructive"}>{igNotice.text}</Alert>}
      {Number(sp.connected) > 0 && connected > 0 && sp.zernio !== "retorno" && <Alert variant="success">Confira as contas vinculadas abaixo.</Alert>}

      <section aria-labelledby="minhas-contas" className="grid gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id="minhas-contas" className="text-section-title">Minhas contas</h2>
          {!accountsError && <Badge variant="secondary">{connected} {connected === 1 ? "conta conectada" : "contas conectadas"}</Badge>}
          <Link href={`/w/${slug}/billing`} className="text-sm text-muted-foreground underline underline-offset-4 sm:ml-auto">Limites do plano</Link>
        </div>
        {typeof totalLimit === "number" && typeof plan?.usage?.accounts_total === "number" && <p className="text-sm text-muted-foreground">{plan.usage.accounts_total} de {totalLimit} contas no plano.</p>}
        {accountsError ? <Alert variant="destructive">Não foi possível carregar suas contas. Atualize a página para tentar novamente.</Alert> : (accounts?.length ?? 0) === 0 ? (
          <Card className="py-9 sm:py-12">
            <CardContent className="grid justify-items-center gap-3 text-center">
              <span className="grid size-14 place-items-center rounded-2xl bg-primary/10 text-primary"><Link2 aria-hidden="true" /></span>
              <h3 className="text-section-title">Sua primeira conexão começa aqui</h3>
              <p className="text-sm text-muted-foreground">{canManage && !anyNetwork ? "A conexão de redes sociais ainda não está liberada neste ambiente. Veja os detalhes abaixo." : "Adicione uma rede social para começar a publicar."}</p>
              {canManage && <GoToNetworks variant="outline" className="mt-2">{anyNetwork ? "Conectar primeira conta" : "Ver redes sociais"}</GoToNetworks>}
            </CardContent>
          </Card>
        ) : (
            <ul className="divide-y rounded-xl border bg-card">
              {accounts!.map((a) => (
                <AccountRow
                  key={a.id}
                  slug={slug}
                  canManage={canManage}
                  metaEnabled={metaEnabled}
                  igEnabled={igEnabled}
                  zernioEnabled={zernioSelfConnect}
                  acc={{
                    id: a.id,
                    display_name: a.display_name,
                    username: ((a.settings as { username?: string }) ?? {}).username ?? null,
                    avatar_url: a.avatar_url,
                    token_expires_at: a.token_expires_at,
                    authorizationExpired: a.token_expires_at !== null && Date.parse(a.token_expires_at) <= renderedAt,
                    provider: a.provider,
                    platform: a.platform,
                    status: a.status,
                    paused: a.paused,
                    min_spacing_minutes: a.min_spacing_minutes,
                    behavior: ((a.settings as { mock_behavior?: string }) ?? {}).mock_behavior ?? null,
                    capabilities: (caps ?? []).filter((c) => c.social_account_id === a.id).map((c) => ({ capability: c.capability, granted: c.granted })),
                  }}
                />
              ))}
            </ul>
        )}
      </section>

      <section id="redes-sociais" tabIndex={-1} aria-labelledby="redes-titulo" className="grid scroll-mt-6 gap-3 rounded-xl outline-none transition-shadow data-[destaque]:ring-2 data-[destaque]:ring-primary data-[destaque]:ring-offset-4 data-[destaque]:ring-offset-background">
        <h2 id="redes-titulo" className="text-section-title">Redes sociais</h2>
        {!canManage && <p className="text-sm text-muted-foreground">Peça a um administrador do workspace para conectar novas contas.</p>}
        <ZernioConnect slug={slug} canManage={canManage} zernioEnabled={zernioSelfConnect} zernioStatus={zernioStatus} igEnabled={igEnabled} metaEnabled={metaEnabled}
          limit={typeof limit === "number" ? limit : null} usage={plan?.usage?.accounts_by_platform ?? {}}
          returned={zernioSelfConnectFlag() && canManage && sp.zernio === "retorno"}
          returnError={sp.zernio === "retorno" && typeof sp.error === "string" ? sp.error.slice(0, 40) : null}
          attempt={typeof sp.attempt === "string" ? sp.attempt : undefined}
          externalAccount={typeof sp.accountId === "string" ? sp.accountId : undefined}
          accounts={(accounts ?? []).filter(a => a.provider === "zernio").map(a => ({ id: a.id, platform: a.platform, name: a.display_name }))} />
        <p className="flex items-center justify-center gap-2 pt-2 text-center text-sm text-muted-foreground"><ShieldCheck aria-hidden="true" className="size-4 shrink-0" /> Você autoriza na própria rede. Nunca pedimos sua senha.</p>
      </section>

      {simulated && canManage && (
        <Card className="border-warning/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              Conta simulada <Badge variant="warning">Teste</Badge>
            </CardTitle>
            <CardDescription>
              Permite testar campanhas, fila e falhas sem redes reais. Nada é publicado fora do Zellon AI; os links gerados
              não levam a conteúdo real.
            </CardDescription>
          </CardHeader>
          <CardContent><details><summary className="cursor-pointer text-sm font-medium">Opções avançadas de teste</summary><div className="mt-4"><CreateSimulatedForm slug={slug} /></div></details></CardContent>
        </Card>
      )}
    </div>
  );
}
