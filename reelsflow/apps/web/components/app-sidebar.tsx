"use client";
import { useState } from "react";
import Link from "next/link";
import { ChevronsLeft, ChevronsRight, Plus } from "lucide-react";
import { AppNav } from "@/components/app-nav";
import { Logo, LogoMark } from "@/components/logo";
import { SidebarAccount, type Ws } from "@/components/sidebar-account";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export const SIDEBAR_COOKIE = "cf_sidebar";

export type SidebarProps = {
  slug: string;
  current: Ws;
  workspaces: Ws[];
  planName: string | null;
  user: { name: string; email: string };
  canCreate: boolean;
};

/**
 * Barra lateral azul-marinho (desktop), como nas referências: logo + atalho de criar, menu, cartão do workspace.
 * Recolhe para ícones (alça na borda); a escolha fica num cookie (o servidor já renderiza no estado certo).
 */
export function AppSidebar({ initialCollapsed, ...p }: SidebarProps & { initialCollapsed: boolean }) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    document.cookie = `${SIDEBAR_COOKIE}=${next ? "collapsed" : "expanded"}; path=/; max-age=31536000; samesite=lax`;
  };
  const label = collapsed ? "Expandir menu lateral" : "Recolher menu lateral";
  return (
    <aside
      data-collapsed={collapsed}
      className={cn(
        "cf-sidebar relative hidden shrink-0 transition-[width] duration-200 ease-out lg:block",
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
          className="absolute -right-3 top-[4.75rem] z-10 grid size-6 place-items-center rounded-full border border-sidebar-border bg-sidebar text-sidebar-muted shadow-sm transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {collapsed ? <ChevronsRight className="size-3.5" aria-hidden /> : <ChevronsLeft className="size-3.5" aria-hidden />}
        </button>
      </Tooltip>
    </aside>
  );
}

/** Conteúdo da barra (também usado na gaveta do celular). */
export function SidebarBody({ slug, current, workspaces, planName, user, canCreate, collapsed = false, onNavigate }: SidebarProps & { collapsed?: boolean; onNavigate?: () => void }) {
  return (
    <>
      <div className={cn("flex h-[4.5rem] shrink-0 items-center", collapsed ? "justify-center" : "justify-between pl-5 pr-4")}>
        {collapsed ? (
          <Link href={`/w/${slug}/overview`} aria-label="Zellon AI, Visão geral" className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <LogoMark className="size-8" />
          </Link>
        ) : (
          <Logo href={`/w/${slug}/overview`} className="text-[1.375rem] text-white" markClassName="size-[2.125rem]" />
        )}
        {canCreate && !collapsed && (
          <Tooltip content="Criar publicação" side="right">
            <Link
              href={`/w/${slug}/create/quick`}
              onClick={onNavigate}
              aria-label="Criar publicação"
              className="grid size-7 place-items-center rounded-full bg-sidebar-card text-white transition-colors hover:bg-sidebar-card-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="size-4" aria-hidden />
            </Link>
          </Tooltip>
        )}
      </div>
      <div className="scrollbar-rf min-h-0 flex-1 overflow-y-auto pb-4 pt-2">
        <AppNav slug={slug} collapsed={collapsed} onNavigate={onNavigate} />
      </div>
      <div className={cn("shrink-0 pb-4 pt-2", collapsed ? "px-3" : "px-4")}>
        <SidebarAccount current={current} workspaces={workspaces} planName={planName} user={user} collapsed={collapsed} />
      </div>
    </>
  );
}
