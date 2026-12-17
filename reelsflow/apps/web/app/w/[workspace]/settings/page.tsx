import type { Metadata } from "next";
import Link from "next/link";
import { can } from "@reelsflow/domain";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireWorkspace } from "@/lib/session";
import { DeleteWorkspaceForm, LeaveWorkspaceForm, WorkspaceForm } from "./settings-forms";

export const metadata: Metadata = { title: "Configurações" };

export default async function SettingsPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace: slug } = await params;
  const { workspace, role } = await requireWorkspace(slug);

  const ws = { id: workspace.id, slug: workspace.slug, name: workspace.name, timezone: workspace.default_timezone };

  return (
    <div className="grid max-w-form gap-6">
      <PageHeader title="Configurações" description="Ajustes deste workspace. Perfil, segurança e dados pessoais ficam em Minha conta." />
      <div className="grid items-start gap-6 lg:grid-cols-[12rem_minmax(0,1fr)]">
        <nav aria-label="Seções das configurações" className="grid gap-4 text-sm lg:sticky lg:top-20">
          <ul className="flex flex-wrap gap-1 lg:grid">
            {[
              ["#workspace", "Workspace"],
              ["#automacoes", "Automações"],
              ["#zona-de-risco", "Zona de risco"],
            ].map(([href, label]) => (
              <li key={href}>
                <a href={href} className="block rounded-md px-2.5 py-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {label}
                </a>
              </li>
            ))}
          </ul>
          <div className="grid gap-1">
            <p className="text-eyebrow px-2.5 text-muted-foreground">Em outras páginas</p>
            <ul className="flex flex-wrap gap-1 lg:grid">
              {[
                [`/w/${slug}/team`, "Equipe"],
                ["/account", "Perfil e segurança"],
                ["/account#privacidade", "Privacidade e dados"],
                [`/w/${slug}/accounts`, "Integrações (contas)"],
                [`/w/${slug}/billing`, "Plano e faturamento"],
              ].map(([href, label]) => [href!, label!] as const).map(([href, label]) => (
                <li key={href}>
                  <Link href={href} className="block rounded-md px-2.5 py-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {label} <span aria-hidden>→</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </nav>
        <div className="grid min-w-0 gap-6">

      <Card>
        <CardHeader id="workspace" className="scroll-mt-20">
          <CardTitle>Workspace</CardTitle>
          <CardDescription>O fuso horário padrão é usado nos modelos de publicação, salvo configuração específica.</CardDescription>
        </CardHeader>
        <CardContent>
          <WorkspaceForm ws={ws} canEdit={can(role, "editWorkspaceSettings")} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader id="automacoes" className="scroll-mt-20">
          <CardTitle>Automações</CardTitle>
          <CardDescription>Regras de retry, avisos de pouco conteúdo, conclusão de campanhas e reação à perda de autorização.</CardDescription>
        </CardHeader>
        <CardContent>
          <Link href={`/w/${slug}/automations`} className="text-sm font-medium text-primary hover:underline">
            Configurar automações →
          </Link>
        </CardContent>
      </Card>

      <Card className="border-destructive/40">
        <CardHeader id="zona-de-risco" className="scroll-mt-20">
          <CardTitle>Zona de risco</CardTitle>
          <CardDescription>Ações irreversíveis.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6">
          <div className="grid gap-2">
            <p className="text-sm text-muted-foreground">
              Sair remove seu acesso. Se você for o único membro, o workspace e todos os seus dados serão excluídos.
            </p>
            <LeaveWorkspaceForm ws={ws} />
          </div>
          {can(role, "deleteWorkspace") && (
            <div className="grid gap-2 border-t pt-6">
              <p className="text-sm text-muted-foreground">
                Excluir apaga o workspace, seus membros e todos os dados associados. Não é possível desfazer.
              </p>
              <DeleteWorkspaceForm ws={ws} />
            </div>
          )}
        </CardContent>
      </Card>
        </div>
      </div>
    </div>
  );
}
