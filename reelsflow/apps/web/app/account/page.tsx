import type { Metadata } from "next";
import Link from "next/link";
import { Download } from "lucide-react";
import { DEFAULT_TIMEZONE, normalizeGoals } from "@reelsflow/domain";
import { GoalsPicker } from "@/components/experience/goals-picker";
import { Logo } from "@/components/logo";
import { LanguageSwitcher } from "@/components/language-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getProfile, requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { DeleteAccountForm, ProfileForm } from "./account-forms";

export const metadata: Metadata = { title: "Minha conta" };

export default async function AccountPage() {
  const user = await requireUser();
  const profile = await getProfile(user.id);
  const email = user.email ?? "";
  // Assinaturas canceladas que ainda têm acesso pago (só dos workspaces que a exclusão apagaria).
  const supabase = await createClient();
  const { data: paid } = await supabase.rpc("account_deletion_paid_periods");
  const paidPeriods = (paid ?? []).map((p) => ({ name: p.workspace_name, paidUntil: p.paid_until }));
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-between px-4 py-4 sm:px-6">
        <Logo href="/w" />
        <div className="flex items-center gap-2">
          <LanguageSwitcher />
          <ThemeToggle />
          <Button asChild variant="ghost" size="sm">
            <Link href="/w">Voltar ao painel</Link>
          </Button>
        </div>
      </header>
      <main className="mx-auto grid w-full max-w-2xl gap-6 px-4 pb-16 pt-4">
        <h1 className="text-page-title">Minha conta</h1>
        <Card>
          <CardHeader>
            <CardTitle>Perfil</CardTitle>
            <CardDescription>E-mail: {email}</CardDescription>
          </CardHeader>
          <CardContent>
            <ProfileForm displayName={profile?.display_name ?? ""} timezone={profile?.default_timezone ?? DEFAULT_TIMEZONE} />
          </CardContent>
        </Card>
        <Card id="objetivos">
          <CardHeader>
            <CardTitle>Objetivos de uso</CardTitle>
            <CardDescription>Opcional. Ajusta os atalhos do Início em todos os seus workspaces; não muda plano, cotas nem permissões.</CardDescription>
          </CardHeader>
          <CardContent>
            <GoalsPicker initial={normalizeGoals(user.user_metadata?.zellon_goals)} compact />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Segurança</CardTitle>
            <CardDescription>Ao trocar a senha, todas as sessões abertas são encerradas.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline">
              <Link href="/reset-password">Alterar senha</Link>
            </Button>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Preferências</CardTitle>
            <CardDescription>Tema da interface: claro, escuro ou o mesmo do sistema. A escolha fica salva neste navegador.</CardDescription>
          </CardHeader>
          <CardContent className="flex items-center gap-3 text-sm">
            <ThemeToggle /> <span className="text-muted-foreground">Escolher tema</span>
          </CardContent>
        </Card>
        <Card id="privacidade" className="scroll-mt-6">
          <CardHeader>
            <CardTitle>Exportar meus dados</CardTitle>
            <CardDescription>
              Baixe um arquivo (JSON) com seu perfil, suas participações e todo o conteúdo dos workspaces em que você é
              dono: contas conectadas, vídeos, campanhas, publicações e links. Os links dos vídeos valem por 2 horas.
              Tokens de acesso às redes sociais não são incluídos.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline">
              <a href="/account/export" download>
                <Download aria-hidden="true" /> Baixar meus dados
              </a>
            </Button>
          </CardContent>
        </Card>
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle>Excluir conta</CardTitle>
            <CardDescription>
              Remove seu perfil, seus acessos e os workspaces em que você é o único membro. Não é possível desfazer.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <DeleteAccountForm email={email} paidPeriods={paidPeriods} />
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
