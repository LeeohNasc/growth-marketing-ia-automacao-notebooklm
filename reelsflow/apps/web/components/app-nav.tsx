"use client";
import { Fragment, useEffect, useRef, useState } from "react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { LoaderCircle } from "lucide-react";
import { useShell } from "@/components/shell-context";
import { Tooltip } from "@/components/ui/tooltip";
import { NAV_ITEMS, locate, type NavItem } from "@/lib/nav";
import { cn } from "@/lib/utils";

const GROUPS: { key: NavItem["group"]; label: string | null }[] = [
  { key: "main", label: null },
  { key: "workspace", label: "Workspace" },
];

/**
 * Menu lateral escuro (redesign): 6 áreas de trabalho no alto e o grupo "Workspace" (contas, configurações) no fim.
 * Sinais reais do banco: número de publicações com problema em Publicações; ponto em Contas quando alguma conta
 * precisa de reconexão ou está pausada. Atalhos fixos (ex.: Campanhas) ficam logo abaixo da área a que pertencem.
 * O item clicado é destacado no mesmo instante e mostra um indicador enquanto a página carrega.
 * `collapsed` = só ícones, com o nome em dica e em aria-label.
 */
export function AppNav({ slug, onNavigate, collapsed = false }: { slug: string; onNavigate?: () => void; collapsed?: boolean }) {
  const pathname = usePathname();
  const [clicked, setClicked] = useState<{ key: string; from: string } | null>(null);
  const pendingKey = clicked && clicked.from === pathname ? clicked.key : null;
  const loc = locate(pathname, slug);
  const here = loc?.item.key ?? null;
  const shell = useShell();
  const badge = (key: string): { text?: string; label: string } | null => {
    if (key === "queue" && (shell?.problems ?? 0) > 0) return { text: String(shell!.problems), label: `${shell!.problems} com problema` };
    if (key === "accounts" && (shell?.accountsAttention ?? 0) > 0) return { label: `${shell!.accountsAttention} precisam de atenção` };
    return null;
  };
  return (
    <nav aria-label="Navegação principal" className={cn("flex h-full flex-col gap-3", collapsed ? "px-3" : "px-3")}>
      {GROUPS.map((g, gi) => (
        <Fragment key={g.key}>
          {gi > 0 && <div aria-hidden className="flex-1" />}
          <div className="grid gap-0.5">
            {g.label &&
              (collapsed ? (
                <div aria-hidden className="mx-1 mb-2 h-px bg-sidebar-border" />
              ) : (
                <p className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-sidebar-muted/80">{g.label}</p>
              ))}
            {NAV_ITEMS.filter((i) => i.group === g.key).map((item) => {
              const href = `/w/${slug}/${item.sections[0]!.path}`;
              const atUrl = here === item.key;
              const active = pendingKey ? pendingKey === item.key : atUrl;
              const b = badge(item.key);
              const link = (
                <Link
                  key={item.key}
                  href={href}
                  onClick={(e) => {
                    if (!e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0 && !atUrl) setClicked({ key: item.key, from: pathname });
                    onNavigate?.();
                  }}
                  aria-current={atUrl ? "page" : undefined}
                  aria-label={collapsed ? item.label + (b ? ` (${b.label})` : "") : undefined}
                  className={cn(
                    "relative flex h-[2.375rem] items-center gap-2.5 rounded-[9px] text-[0.9375rem] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    collapsed ? "justify-center px-0" : "px-2.5",
                    active ? "bg-sidebar-active font-medium text-white" : "text-sidebar-muted hover:bg-sidebar-hover hover:text-white",
                  )}
                >
                  <NavItemContent item={item} collapsed={collapsed} onSettled={() => setClicked((c) => (c?.key === item.key ? null : c))} />
                  {b &&
                    (b.text ? (
                      <span className={cn("rounded-full bg-destructive px-1.5 text-[11px] font-semibold leading-[18px] text-white", collapsed && "absolute -right-1 -top-1")}>
                        {b.text}
                        <span className="sr-only"> {b.label}</span>
                      </span>
                    ) : (
                      <span className={cn("size-[7px] rounded-full bg-attention-dot", collapsed && "absolute right-1.5 top-1.5")}>
                        <span className="sr-only">{b.label}</span>
                      </span>
                    ))}
                </Link>
              );
              const sc = item.shortcut;
              const scActive = !!sc && loc?.section.path === sc.path;
              const shortcut = sc && !collapsed && (
                <Link
                  key={`${item.key}-sc`}
                  href={`/w/${slug}/${sc.path}`}
                  onClick={() => onNavigate?.()}
                  aria-current={scActive ? "page" : undefined}
                  className={cn(
                    "ml-[1.375rem] flex h-8 items-center gap-2 rounded-[8px] border-l border-sidebar-border pl-3.5 pr-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    scActive ? "font-medium text-white" : "text-sidebar-muted hover:bg-sidebar-hover hover:text-white",
                  )}
                >
                  <sc.icon className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
                  {sc.label}
                </Link>
              );
              return (
                <Fragment key={item.key}>
                  {collapsed ? (
                    <Tooltip content={item.label} side="right">
                      {link}
                    </Tooltip>
                  ) : (
                    link
                  )}
                  {shortcut}
                </Fragment>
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
