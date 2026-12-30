import { cookies } from "next/headers";
import { BetaFeedback, ErrorReporter } from "@/components/beta-feedback";
import { FeedbackPrompt, ProductRating } from "@/components/product-rating";
import { can } from "@reelsflow/domain";
import { AppSidebar, SIDEBAR_COOKIE } from "@/components/app-sidebar";
import { AssistantWidget } from "@/components/assistant/assistant-widget";
import { CommandPalette } from "@/components/command-palette";
import { GlobalActions } from "@/components/global-actions";
import { Logo } from "@/components/logo";
import { MobileNav } from "@/components/mobile-nav";
import { MobileTabBar } from "@/components/mobile-tab-bar";
import { ShellProvider } from "@/components/shell-context";
import { TopBar } from "@/components/top-bar";
import { Badge } from "@/components/ui/badge";
import { getT } from "@/lib/i18n/server";
import { getProfile, listMyWorkspaces, requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

/**
 * Casca do redesign: barra lateral azul-marinho + barra superior fina (trilha, busca, avisos) + conteúdo claro.
 * Abaixo de 1024 px, uma barra fina com menu, logo e ações, e a barra inferior (Início, Calendário, Criar, Biblioteca, Mais).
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
  const { t } = await getT();
  const [workspaces, profile, jar, ent, unread, problems, accounts] = await Promise.all([
    listMyWorkspaces(user.id),
    getProfile(user.id),
    cookies(),
    supabase.rpc("workspace_entitlements", { p_workspace: workspace.id }),
    supabase.from("notifications").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id).eq("user_id", user.id).is("read_at", null),
    // Mesmos critérios do bloco "Precisa de atenção" do Início.
    supabase.from("publication_jobs").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id).in("status", ["failed_permanent", "needs_review", "uncertain"]),
    supabase.from("social_accounts").select("status, paused").eq("workspace_id", workspace.id),
  ]);
  const accountsAttention = (accounts.data ?? []).filter((a) => a.status === "needs_reauth" || (a.paused && a.status !== "disconnected")).length;
  const current = { id: workspace.id, name: workspace.name, slug: workspace.slug, role };
  const collapsed = jar.get(SIDEBAR_COOKIE)?.value === "collapsed";
  const planName = ((ent.data as { plan_name?: string | null } | null)?.plan_name ?? null) || null;
  const canCreate = can(role, "editContent");
  const sidebar = { slug, current, workspaces, planName, canCreate, user: { name: profile?.display_name ?? "", email: user.email ?? "" } };

  return (
    <ShellProvider value={{ slug, canCreate, unread: unread.count ?? 0, problems: problems.count ?? 0, accountsAttention }}>
      <div className="flex min-h-dvh">
        <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">
          {t.common.skipToContent}
        </a>
        <AppSidebar {...sidebar} initialCollapsed={collapsed} />
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar workspaceName={workspace.name} className="hidden lg:flex" />
          <header data-app-chrome className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/85 px-4 backdrop-blur-md sm:px-6 lg:hidden">
            <MobileNav {...sidebar} />
            <Logo href={`/w/${slug}/overview`} className="text-base" />
            <GlobalActions compact className="ml-auto gap-2" />
          </header>
          {workspace.is_demo && (
            <div data-app-chrome className="px-4 pt-3 sm:px-6 lg:pl-7 lg:pr-4">
              <Badge variant="warning" dot title={t.shell.demoTitle}>
                {t.shell.demo}
              </Badge>
            </div>
          )}
          <main id="conteudo" className="flex-1 px-4 pb-28 pt-6 sm:px-6 lg:pb-12 lg:pl-7 lg:pr-4 lg:pt-5">
            {children}
          </main>
          <MobileTabBar {...sidebar} />
          <CommandPalette slug={slug} />
          <AssistantWidget slug={slug} workspaceId={workspace.id} userId={user.id} canEdit={canCreate} />
          <BetaFeedback workspaceId={workspace.id} />
          <ProductRating workspaceId={workspace.id} />
          <FeedbackPrompt />
          <ErrorReporter workspaceId={workspace.id} />
        </div>
      </div>
    </ShellProvider>
  );
}
