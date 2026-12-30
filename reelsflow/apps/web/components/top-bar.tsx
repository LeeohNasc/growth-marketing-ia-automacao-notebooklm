"use client";
import { Fragment } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, ChevronRight, Search } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { LanguageSwitcher } from "@/components/language-switcher";
import { useShell } from "@/components/shell-context";
import { itemLabel, sectionLabel } from "@/lib/i18n/nav";
import { locate } from "@/lib/nav";
import { cn } from "@/lib/utils";

const openPalette = () => window.dispatchEvent(new Event("cf:command-palette"));

/**
 * Barra superior do desktop (redesign): onde estou (workspace › área › seção), busca (abre a paleta, Ctrl/⌘ K) e
 * avisos. As ações de cada página ficam no cabeçalho da própria página; "Criar" fica na barra lateral.
 */
export function TopBar({ workspaceName, className }: { workspaceName: string; className?: string }) {
  const shell = useShell();
  const pathname = usePathname();
  const { t } = useI18n();
  if (!shell) return null;
  const here = locate(pathname, shell.slug);
  const crumbs: { label: string; href?: string }[] = [{ label: workspaceName, href: `/w/${shell.slug}/overview` }];
  if (here) {
    crumbs.push({ label: itemLabel(t, here.item), href: `/w/${shell.slug}/${here.item.sections[0]!.path}` });
    if (here.section.path !== here.item.sections[0]!.path) crumbs.push({ label: sectionLabel(t, here.section) });
  }
  return (
    <header data-app-chrome className={cn("sticky top-0 z-30 h-[3.75rem] items-center gap-3 border-b bg-background/85 px-7 backdrop-blur-md", className)}>
      <nav aria-label={t.shell.youAreHere} className="min-w-0">
        <ol className="flex min-w-0 items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
          {crumbs.map((c, i) => {
            const last = i === crumbs.length - 1;
            return (
              <Fragment key={i}>
                {i > 0 && <ChevronRight className="size-3.5 shrink-0" aria-hidden />}
                <li className="min-w-0 truncate">
                  {last || !c.href ? (
                    <span aria-current={last ? "page" : undefined} className={cn(last && "font-semibold text-foreground")}>
                      {c.label}
                    </span>
                  ) : (
                    <Link href={c.href} className="rounded hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      {c.label}
                    </Link>
                  )}
                </li>
              </Fragment>
            );
          })}
        </ol>
      </nav>
      <button
        type="button"
        onClick={openPalette}
        aria-label={t.shell.search}
        className="ml-auto flex h-9 w-80 max-w-[40vw] items-center gap-2 rounded-[10px] border bg-card px-2.5 text-sm text-muted-foreground shadow-xs transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Search className="size-4 shrink-0" aria-hidden />
        <span className="truncate">{t.shell.searchPlaceholder}</span>
        <kbd className="ml-auto rounded-[5px] border px-1.5 font-mono text-[11px]" aria-hidden>
          Ctrl K
        </kbd>
      </button>
      <LanguageSwitcher className="shrink-0" />
      <Link
        href={`/w/${shell.slug}/notifications`}
        aria-label={shell.unread > 0 ? t.shell.noticesUnread(shell.unread) : t.shell.notices}
        className="relative grid size-9 shrink-0 place-items-center rounded-[10px] border bg-card text-foreground shadow-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Bell className="size-[1.125rem]" aria-hidden />
        {shell.unread > 0 && <span aria-hidden className="absolute right-[7px] top-[6px] size-2 rounded-full bg-destructive ring-2 ring-card" />}
      </Link>
    </header>
  );
}
