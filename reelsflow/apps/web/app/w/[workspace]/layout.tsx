import { cookies } from "next/headers";
import { can } from "@reelsflow/domain";
import { AppSidebar, SIDEBAR_COOKIE } from "@/components/app-sidebar";
import { CommandPalette } from "@/components/command-palette";
import { GlobalActions } from "@/components/global-actions";
import { Logo } from "@/components/logo";
import { MobileNav } from "@/components/mobile-nav";
import { ShellProvider } from "@/components/shell-context";
import { Badge } from "@/components/ui/badge";
import { getProfile, listMyWorkspaces, requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

/**
 * Estrutura das referências visuais: barra lateral azul-marinho + conteúdo claro. No desktop não há barra superior:
 * título e ações globais ficam na mesma linha, no cabeçalho de cada página (PageHeader). Abaixo de 1024 px,
 * uma barra fina com menu, logo e ações.
 */
export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ workspace: string }>;
}) {
  const { workspace: slug } = await params;
  const { user, workspace, role } = await requireWorkspace(slug);
  const supabase = await createClient();
  const [workspaces, profile, jar, ent, unread] = await Promise.all([
    listMyWorkspaces(user.id),
    getProfile(user.id),
    cookies(),
    supabase.rpc("workspace_entitlements", { p_workspace: workspace.id }),
    supabase.from("notifications").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id).eq("user_id", user.id).is("read_at", null),
  ]);
  const current = { id: workspace.id, name: workspace.name, slug: workspace.slug, role };
  const collapsed = jar.get(SIDEBAR_COOKIE)?.value === "collapsed";
  const planName = ((ent.data as { plan_name?: string | null } | null)?.plan_name ?? null) || null;
  const canCreate = can(role, "editContent");
  const sidebar = { slug, current, workspaces, planName, canCreate, user: { name: profile?.display_name ?? "", email: user.email ?? "" } };

  return (
    <ShellProvider value={{ slug, canCreate, unread: unread.count ?? 0 }}>
      <div className="flex min-h-dvh">
        <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">
          Pular para o conteúdo
        </a>
        <AppSidebar {...sidebar} initialCollapsed={collapsed} />
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/85 px-4 backdrop-blur-md sm:px-6 lg:hidden">
            <MobileNav {...sidebar} />
            <Logo href={`/w/${slug}/overview`} className="text-base" />
            <GlobalActions compact className="ml-auto gap-2" />
          </header>
          {workspace.is_demo && (
            <div className="px-4 pt-3 sm:px-6 lg:pl-7 lg:pr-4">
              <Badge variant="warning" dot title="Os dados deste workspace são demonstrativos">
                Demonstrativo
              </Badge>
            </div>
          )}
          <main id="conteudo" className="flex-1 px-4 pb-10 pt-6 sm:px-6 lg:pb-12 lg:pl-7 lg:pr-4 lg:pt-5">
            {children}
          </main>
          <CommandPalette slug={slug} />
        </div>
      </div>
    </ShellProvider>
  );
}
