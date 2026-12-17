"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, FolderClosed, House, ListChecks, Menu } from "lucide-react";
import type { SidebarProps } from "@/components/app-sidebar";
import { CreateMenu } from "@/components/create-menu";
import { useI18n } from "@/components/i18n-provider";
import { MobileNav } from "@/components/mobile-nav";
import { cn } from "@/lib/utils";

/**
 * Barra inferior do celular (abaixo de 1024 px), conforme o protótipo aprovado: Início, Calendário, Criar,
 * Biblioteca e Mais (abre o menu completo). Some nas telas de tarefa focada — Composer e editores do Studio —,
 * que têm a própria barra de ações no pé da página.
 */
const FOCUSED = /\/create\/(quick|batch|studio\/|editorial\/|split\/)/;

export function MobileTabBar(p: SidebarProps) {
  const pathname = usePathname() ?? "";
  const { t } = useI18n();
  if (FOCUSED.test(pathname)) return null;
  const base = `/w/${p.slug}`;
  const tab = (href: string, label: string, Icon: typeof House, match: RegExp) => {
    const on = match.test(pathname);
    return (
      <Link
        href={href}
        aria-current={on ? "page" : undefined}
        className={cn(
          "flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-semibold text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          on && "text-primary",
        )}
      >
        <Icon className="size-5" aria-hidden />
        {label}
      </Link>
    );
  };
  return (
    <nav
      aria-label={t.nav.mainLabel}
      data-mobile-tabbar
      className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 items-center border-t bg-background/95 px-1 pb-[max(0.375rem,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur-md lg:hidden"
    >
      {tab(`${base}/overview`, t.nav.items.overview!.label, House, /\/overview/)}
      {tab(`${base}/calendar`, t.nav.items.calendar!.label, CalendarDays, /\/(calendar|campaigns)/)}
      {p.canCreate ? <CreateMenu slug={p.slug} variant="fab" /> : tab(`${base}/queue`, t.nav.items.queue!.label, ListChecks, /\/(queue|history)/)}
      {tab(`${base}/library`, t.nav.items.library!.label, FolderClosed, /\/library/)}
      <MobileNav
        {...p}
        trigger={
          <button
            type="button"
            className="flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-semibold text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Menu className="size-5" aria-hidden />
            {t.shell.more}
          </button>
        }
      />
    </nav>
  );
}
