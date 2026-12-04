"use client";
import { Fragment, useEffect, useRef, useState } from "react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { LoaderCircle, Sparkles } from "lucide-react";
import { Tooltip } from "@/components/ui/tooltip";
import { NAV_ITEMS, locate, type NavItem } from "@/lib/nav";
import { cn } from "@/lib/utils";

const GROUPS: { key: NavItem["group"]; label: string | null }[] = [
  { key: "main", label: null },
  { key: "studio", label: "Studio" },
  { key: "workspace", label: null },
];

/**
 * Menu lateral escuro (referências 01–04): itens principais, grupo "Studio" com estrela e Configurações, separados
 * por divisórias. Sempre dentro de `.cf-sidebar`. O item clicado é destacado no mesmo instante e mostra um
 * indicador enquanto a página carrega. `collapsed` = só ícones, com o nome em dica e em aria-label.
 */
export function AppNav({ slug, onNavigate, collapsed = false }: { slug: string; onNavigate?: () => void; collapsed?: boolean }) {
  const pathname = usePathname();
  const [clicked, setClicked] = useState<{ key: string; from: string } | null>(null);
  const pendingKey = clicked && clicked.from === pathname ? clicked.key : null;
  const here = locate(pathname, slug)?.item.key ?? null;
  return (
    <nav aria-label="Navegação principal" className={cn("grid gap-3", collapsed ? "px-3" : "px-4")}>
      {GROUPS.map((g, gi) => (
        <Fragment key={g.key}>
          {gi > 0 && <div aria-hidden className="mx-1 h-px bg-sidebar-border" />}
          <div className="grid gap-1">
            {g.label &&
              (collapsed ? null : (
                <p className="flex items-center gap-1.5 px-3 pb-1 pt-1 text-[0.9375rem] font-semibold text-white">
                  {g.label} <Sparkles className="size-4 text-sidebar-sparkle" aria-hidden />
                </p>
              ))}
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
                    "flex h-10 items-center gap-3 rounded-[9px] text-[0.9375rem] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    collapsed ? "justify-center px-0" : "px-3",
                    active ? "bg-sidebar-active font-medium text-white" : "text-white/90 hover:bg-sidebar-hover hover:text-white",
                  )}
                >
                  <NavItemContent item={item} collapsed={collapsed} onSettled={() => setClicked((c) => (c?.key === item.key ? null : c))} />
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
        </Fragment>
      ))}
    </nav>
  );
}

function NavItemContent({ item, collapsed, onSettled }: { item: NavItem; collapsed: boolean; onSettled: () => void }) {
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
        <LoaderCircle className="size-5 shrink-0 motion-safe:animate-spin" aria-hidden />
      ) : (
        <Icon className="size-5 shrink-0" strokeWidth={1.75} aria-hidden />
      )}
      {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
      {pending && <span className="sr-only">(carregando)</span>}
    </>
  );
}
