"use client";
import { useEffect, useRef, useState } from "react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { LoaderCircle } from "lucide-react";
import { Tooltip } from "@/components/ui/tooltip";
import { NAV_ITEMS, locate, type NavItem } from "@/lib/nav";
import { cn } from "@/lib/utils";

const GROUPS: { key: NavItem["group"]; label: string }[] = [
  { key: "main", label: "Conteúdo" },
  { key: "workspace", label: "Workspace" },
];

/**
 * Menu lateral em dois grupos. O item clicado é destacado no mesmo instante (sem esperar o servidor) e
 * mostra um indicador enquanto a página carrega. `collapsed` = só ícones, com o nome em dica e em aria-label.
 */
export function AppNav({ slug, onNavigate, collapsed = false }: { slug: string; onNavigate?: () => void; collapsed?: boolean }) {
  const pathname = usePathname();
  const [clicked, setClicked] = useState<{ key: string; from: string } | null>(null);
  const pendingKey = clicked && clicked.from === pathname ? clicked.key : null;
  const here = locate(pathname, slug)?.item.key ?? null;
  return (
    <nav aria-label="Navegação principal" className="flex h-full flex-col gap-5 px-3">
      {GROUPS.map((g) => (
        <div key={g.key} className={cn("grid gap-0.5", g.key === "workspace" && "mt-auto")}>
          {collapsed ? (
            <div aria-hidden className="mx-auto mb-1 h-px w-6 bg-border" />
          ) : (
            <p className="text-eyebrow mb-1 px-3 text-muted-foreground/80">{g.label}</p>
          )}
          {NAV_ITEMS.filter((i) => i.group === g.key).map((item) => {
            const href = `/w/${slug}/${item.sections[0]!.path}`;
            const atUrl = here === item.key;
            const active = pendingKey ? pendingKey === item.key : atUrl;
            const link = (
              <Link
                key={item.key}
                href={href}
                onClick={(e) => {
                  if (!e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0 && !atUrl) setClicked({ key: item.key, from: pathname });
                  onNavigate?.();
                }}
                aria-current={atUrl ? "page" : undefined}
                aria-label={collapsed ? item.label : undefined}
                className={cn(
                  "group relative flex h-9 items-center gap-3 rounded-md text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  collapsed ? "justify-center px-0" : "px-3",
                  active ? "bg-card font-medium text-foreground shadow-xs ring-1 ring-border" : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                {active && !collapsed && <span aria-hidden className="absolute inset-y-2 -left-3 w-0.5 rounded-r-full bg-primary" />}
                <NavItemContent item={item} active={active} collapsed={collapsed} onSettled={() => setClicked((c) => (c?.key === item.key ? null : c))} />
              </Link>
            );
            return collapsed ? (
              <Tooltip key={item.key} content={item.label} side="right">
                {link}
              </Tooltip>
            ) : (
              link
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function NavItemContent({ item, active, collapsed, onSettled }: { item: NavItem; active: boolean; collapsed: boolean; onSettled: () => void }) {
  const { pending } = useLinkStatus();
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !pending) onSettled();
    was.current = pending;
  }, [pending, onSettled]);
  const Icon = item.icon;
  return (
    <>
      {pending ? (
        <LoaderCircle className="size-4 shrink-0 text-primary motion-safe:animate-spin" aria-hidden />
      ) : (
        <Icon className={cn("size-4 shrink-0", active && "text-primary")} aria-hidden />
      )}
      {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
      {pending && <span className="sr-only">(carregando)</span>}
    </>
  );
}
