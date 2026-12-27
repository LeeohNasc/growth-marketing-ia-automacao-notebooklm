"use client";
import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronsLeft, ChevronsRight } from "lucide-react";
import { AppNav } from "@/components/app-nav";
import { CreateMenu } from "@/components/create-menu";
import { useI18n } from "@/components/i18n-provider";
import { Logo, LogoMark } from "@/components/logo";
import { SidebarAccount, type Ws } from "@/components/sidebar-account";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export const SIDEBAR_COOKIE = "cf_sidebar";

/** Editores imersivos do Studio: o menu principal entra recolhido (a pessoa pode expandir; não altera a preferência salva). */
const IMMERSIVE = /\/create\/(?:(?:editorial|studio|split)\/[0-9a-f-]{36}|clips)\/?$/;

export type SidebarProps = {
  slug: string;
  current: Ws;
  workspaces: Ws[];
  planName: string | null;
  user: { name: string; email: string };
  canCreate: boolean;
};

/**
 * Barra lateral azul-marinho (desktop, redesign): logo, botão Criar, 6 áreas, grupo Workspace e cartão do workspace.
 * Recolhe para ícones (alça na borda); a escolha fica num cookie (o servidor já renderiza no estado certo).
 */
export function AppSidebar({ initialCollapsed, ...p }: SidebarProps & { initialCollapsed: boolean }) {
  const [saved, setSaved] = useState(initialCollapsed);
  const pathname = usePathname() ?? "";
  const immersive = IMMERSIVE.test(pathname);
  // Numa tela imersiva a escolha vale só para aquela tela (não muda a preferência salva no cookie).
  const [override, setOverride] = useState<{ path: string; collapsed: boolean } | null>(null);
  const collapsed = immersive ? (override?.path === pathname ? override.collapsed : true) : saved;
  const { t } = useI18n();
  const toggle = () => {
    const next = !collapsed;
    if (immersive) return setOverride({ path: pathname, collapsed: next });
    setSaved(next);
    document.cookie = `${SIDEBAR_COOKIE}=${next ? "collapsed" : "expanded"}; path=/; max-age=31536000; samesite=lax`;
  };
  const label = collapsed ? t.shell.expandSidebar : t.shell.collapseSidebar;
  return (
    <aside
      data-app-chrome
      data-collapsed={collapsed}
      className={cn(
        "cf-sidebar relative z-40 hidden shrink-0 transition-[width] duration-200 ease-out lg:block",
        collapsed ? "w-[var(--sidebar-width-collapsed)]" : "w-[var(--sidebar-width)]",
      )}
    >
      <div className="sticky top-0 flex h-dvh flex-col">
        <SidebarBody {...p} collapsed={collapsed} />
      </div>
      <Tooltip content={label} side="right">
        <button
          type="button"
          onClick={toggle}
          aria-label={label}
          aria-expanded={!collapsed}
          className="absolute -right-3 top-[1.125rem] z-10 grid size-6 place-items-center rounded-full border border-sidebar-border bg-sidebar text-sidebar-muted shadow-sm transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {collapsed ? <ChevronsRight className="size-3.5" aria-hidden /> : <ChevronsLeft className="size-3.5" aria-hidden />}
        </button>
      </Tooltip>
    </aside>
  );
}

/** Conteúdo da barra (também usado na gaveta do celular). */
export function SidebarBody({ slug, current, workspaces, planName, user, canCreate, collapsed = false, onNavigate }: SidebarProps & { collapsed?: boolean; onNavigate?: () => void }) {
  const { t } = useI18n();
  return (
    <>
      <div className={cn("flex h-[3.75rem] shrink-0 items-center", collapsed ? "justify-center" : "pl-4 pr-4")}>
        {collapsed ? (
          <Link href={`/w/${slug}/overview`} aria-label={t.shell.homeLink} className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <LogoMark className="size-8" />
          </Link>
        ) : (
          <Logo href={`/w/${slug}/overview`} className="text-[1.1875rem] text-white" markClassName="size-7" />
        )}
      </div>
      {canCreate && (
        <div className={cn("shrink-0 pb-3 pt-1", collapsed ? "flex justify-center px-3" : "px-3")}>
          <CreateMenu slug={slug} collapsed={collapsed} onNavigate={onNavigate} />
        </div>
      )}
      <div className="scrollbar-rf min-h-0 flex-1 overflow-y-auto pb-3">
        <AppNav slug={slug} collapsed={collapsed} onNavigate={onNavigate} />
      </div>
      <div className={cn("shrink-0 pb-4 pt-2", collapsed ? "px-3" : "px-3")}>
        <SidebarAccount current={current} workspaces={workspaces} planName={planName} user={user} collapsed={collapsed} />
      </div>
    </>
  );
}
