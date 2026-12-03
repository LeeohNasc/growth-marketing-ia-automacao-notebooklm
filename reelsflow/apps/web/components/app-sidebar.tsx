"use client";
import { useState } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { AppNav } from "@/components/app-nav";
import { Logo } from "@/components/logo";
import { WorkspaceSwitcher, type Ws } from "@/components/workspace-switcher";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export const SIDEBAR_COOKIE = "cf_sidebar";

/** Barra lateral (desktop). Recolhe para ícones; a escolha fica num cookie (o servidor já renderiza no estado certo). */
export function AppSidebar({
  slug,
  current,
  workspaces,
  initialCollapsed,
}: {
  slug: string;
  current: Ws;
  workspaces: Ws[];
  initialCollapsed: boolean;
}) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    document.cookie = `${SIDEBAR_COOKIE}=${next ? "collapsed" : "expanded"}; path=/; max-age=31536000; samesite=lax`;
  };
  const label = collapsed ? "Expandir menu lateral" : "Recolher menu lateral";
  return (
    // O fundo fica no contêiner que estica até o fim da página; o conteúdo é fixo no topo.
    <aside
      data-collapsed={collapsed}
      className={cn(
        "hidden shrink-0 border-r bg-sidebar text-sidebar-foreground transition-[width] duration-200 ease-out lg:block",
        collapsed
          ? "w-[var(--sidebar-width-collapsed)]"
          : "w-[var(--sidebar-width)]",
      )}
    >
      <div className="sticky top-0 flex h-dvh flex-col">
        <div
          className={cn(
            "flex h-14 items-center",
            collapsed ? "justify-center" : "justify-between pl-5 pr-2",
          )}
        >
          {!collapsed && <Logo href={`/w/${slug}/overview`} />}
          <Tooltip content={label} side="right">
            <button
              type="button"
              onClick={toggle}
              aria-label={label}
              aria-expanded={!collapsed}
              className="grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {collapsed ? (
                <PanelLeftOpen className="size-4" />
              ) : (
                <PanelLeftClose className="size-4" />
              )}
            </button>
          </Tooltip>
        </div>
        <div className={cn("pb-4", collapsed ? "px-2" : "px-3")}>
          <WorkspaceSwitcher
            current={current}
            workspaces={workspaces}
            compact={collapsed}
          />
        </div>
        <div className="scrollbar-rf flex-1 overflow-y-auto pb-4">
          <AppNav slug={slug} collapsed={collapsed} />
        </div>
      </div>
    </aside>
  );
}
