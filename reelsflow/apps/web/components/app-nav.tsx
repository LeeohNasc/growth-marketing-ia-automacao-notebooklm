"use client";
import { Fragment, useEffect, useRef, useState } from "react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { LoaderCircle } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { useShell } from "@/components/shell-context";
import { Tooltip } from "@/components/ui/tooltip";
import { itemLabel, shortcutLabel } from "@/lib/i18n/nav";
import { NAV_ITEMS, locate, type NavItem } from "@/lib/nav";
import { cn } from "@/lib/utils";

const GROUPS: { key: NavItem["group"]; titled: boolean }[] = [
  { key: "main", titled: false },
  { key: "workspace", titled: true },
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
  const { t } = useI18n();
  const badge = (key: string): { text?: string; label: string } | null => {
    if (key === "queue" && (shell?.problems ?? 0) > 0) return { text: String(shell!.problems), label: t.nav.problems(shell!.problems) };
    if (key === "accounts" && (shell?.accountsAttention ?? 0) > 0) return { label: t.nav.attention(shell!.accountsAttention) };
    return null;
  };
  return (
    <nav aria-label={t.nav.mainLabel} className={cn("flex h-full flex-col gap-3", collapsed ? "px-3" : "px-3")}>
      {GROUPS.map((g, gi) => (
        <Fragment key={g.key}>
          {gi > 0 && <div aria-hidden className="flex-1" />}
          <div className="grid gap-0.5">
            {g.titled &&
              (collapsed ? (
                <div aria-hidden className="mx-1 mb-2 h-px bg-sidebar-border" />
              ) : (
                <p className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-sidebar-muted/80">{t.nav.workspaceGroup}</p>
              ))}
            {NAV_ITEMS.filter((i) => i.group === g.key).map((item) => {
              const href = `/w/${slug}/${item.sections[0]!.path}`;
              const atUrl = here === item.key;
              const active = pendingKey ? pendingKey === item.key : atUrl;
              const b = badge(item.key);
              const label = itemLabel(t, item);
              const link = (
                <Link
                  key={item.key}
                  href={href}
                  onClick={(e) => {
                    if (!e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0 && !atUrl) setClicked({ key: item.key, from: pathname });
                    onNavigate?.();
                  }}
                  aria-current={atUrl ? "page" : undefined}
                  aria-label={collapsed ? label + (b ? ` (${b.label})` : "") : undefined}
                  className={cn(
                    "relative flex h-[2.375rem] items-center gap-2.5 rounded-[9px] text-[0.9375rem] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    collapsed ? "justify-center px-0" : "px-2.5",
                    active ? "bg-sidebar-active font-medium text-white" : "text-sidebar-muted hover:bg-sidebar-hover hover:text-white",
                  )}
                >
                  <NavItemContent item={item} label={label} collapsed={collapsed} onSettled={() => setClicked((c) => (c?.key === item.key ? null : c))} />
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
                  {shortcutLabel(t, sc)}
                </Link>
              );
              return (
                <Fragment key={item.key}>
                  {collapsed ? (
                    <Tooltip content={label} side="right">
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

function NavItemContent({ item, label, collapsed, onSettled }: { item: NavItem; label: string; collapsed: boolean; onSettled: () => void }) {
  const { pending } = useLinkStatus();
  const { t } = useI18n();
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
      {!collapsed && <span className="flex-1 truncate">{label}</span>}
      {pending && <span className="sr-only">{t.nav.loading}</span>}
    </>
  );
}
