import { cookies } from "next/headers";
import { can } from "@reelsflow/domain";
import { HeaderContext } from "@/components/app-header";
import { AppSidebar, SIDEBAR_COOKIE } from "@/components/app-sidebar";
import { AreaTabs } from "@/components/area-tabs";
import { CommandPalette, CommandPaletteTrigger } from "@/components/command-palette";
import { MobileNav } from "@/components/mobile-nav";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { UserMenu } from "@/components/user-menu";
import { getProfile, listMyWorkspaces, requireWorkspace } from "@/lib/session";

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ workspace: string }>;
}) {
  const { workspace: slug } = await params;
  const { user, workspace, role } = await requireWorkspace(slug);
  const [workspaces, profile, jar] = await Promise.all([listMyWorkspaces(user.id), getProfile(user.id), cookies()]);
  const current = { id: workspace.id, name: workspace.name, slug: workspace.slug, role };
  const collapsed = jar.get(SIDEBAR_COOKIE)?.value === "collapsed";

  return (
    <div className="flex min-h-dvh">
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">
        Pular para o conteúdo
      </a>
      <AppSidebar slug={slug} current={current} workspaces={workspaces} initialCollapsed={collapsed} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/80 px-4 backdrop-blur-md supports-[backdrop-filter]:bg-background/70 sm:px-6">
          <MobileNav slug={slug} current={current} workspaces={workspaces} />
          <HeaderContext slug={slug} workspaceName={workspace.name} canCreate={can(role, "editContent")} />
          {workspace.is_demo && (
            <Badge variant="warning" dot title="Os dados deste workspace são demonstrativos">
              Demonstrativo
            </Badge>
          )}
          <div className="ml-auto flex items-center gap-1 sm:ml-2">
            <CommandPaletteTrigger />
            <ThemeToggle />
            <UserMenu name={profile?.display_name ?? ""} email={user.email ?? ""} slug={slug} />
          </div>
        </header>
        <main id="conteudo" className="flex-1 px-4 pb-10 pt-6 sm:px-6 lg:px-8">
          <AreaTabs slug={slug} />
          {children}
        </main>
        <CommandPalette slug={slug} />
      </div>
    </div>
  );
}
