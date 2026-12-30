"use client";
import { useRef } from "react";
import Link from "next/link";
import { useTheme } from "next-themes";
import { Check, ChevronRight, CreditCard, LifeBuoy, LogOut, Monitor, Moon, Plus, Settings, Star, Sun, UserRound } from "lucide-react";
import { OPEN_FEEDBACK_EVENT } from "@/components/beta-feedback";
import { OPEN_RATING_EVENT } from "@/components/product-rating";
import type { WorkspaceRole } from "@reelsflow/domain";
import { useI18n } from "@/components/i18n-provider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type Ws = { id: string; name: string; slug: string; role: WorkspaceRole };

const THEMES = [
  { value: "light", key: "themeLight", icon: Sun },
  { value: "dark", key: "themeDark", icon: Moon },
  { value: "system", key: "themeSystem", icon: Monitor },
] as const;

/**
 * Nome do workspace: até 2 linhas antes de cortar; o nome completo fica na dica (title) e no menu.
 * Cartão do rodapé da sidebar (referências 01–04: avatar, workspace e plano). O plano vem do banco
 * (workspace_entitlements); sem plano conhecido, mostra o papel do usuário. Abre o menu de workspace e conta.
 */
export function SidebarAccount({
  current,
  workspaces,
  planName,
  user,
  collapsed = false,
}: {
  current: Ws;
  workspaces: Ws[];
  planName: string | null;
  user: { name: string; email: string };
  collapsed?: boolean;
}) {
  const signOut = useRef<HTMLFormElement>(null);
  const { theme, setTheme } = useTheme();
  const { t } = useI18n();
  const subtitle = planName ? t.shell.plan(planName) : t.roles[current.role];
  return (
    <>
      <form ref={signOut} action="/auth/signout" method="post" hidden />
      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(
            "flex w-full items-center gap-3 rounded-xl bg-sidebar-card text-left transition-colors hover:bg-sidebar-card-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            collapsed ? "justify-center p-2" : "gap-2.5 p-2.5",
          )}
          title={`${current.name} · ${subtitle}`}
          aria-label={t.shell.openAccountMenu(current.name, subtitle)}
        >
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-avatar-from to-avatar-to text-[0.9375rem] font-semibold uppercase text-white">
            {current.name.replace(/^@/, "").slice(0, 1)}
          </span>
          {!collapsed && (
            <>
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 break-words text-[0.9375rem] font-semibold leading-tight text-white">{current.name}</span>
                <span className="mt-0.5 block truncate text-[0.8125rem] text-sidebar-muted">{subtitle}</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-sidebar-muted" aria-hidden />
            </>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="end" sideOffset={12} className="w-64">
          <DropdownMenuLabel className="text-foreground">
            <span className="block truncate font-medium">{user.name || t.shell.noName}</span>
            <span className="block truncate text-xs font-normal text-muted-foreground">{user.email}</span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{t.shell.workspaces}</DropdownMenuLabel>
          {workspaces.map((w) => (
            <DropdownMenuItem key={w.id} asChild>
              <Link href={`/w/${w.slug}/overview`}>
                <span className="flex-1 truncate">{w.name}</span>
                {w.id === current.id && <Check aria-label={t.shell.current} />}
              </Link>
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem asChild>
            <Link href="/onboarding">
              <Plus aria-hidden /> {t.shell.newWorkspace}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href="/account">
              <UserRound aria-hidden /> {t.shell.myAccount}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={`/w/${current.slug}/settings`}>
              <Settings aria-hidden /> {t.shell.workspaceSettings}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={`/w/${current.slug}/billing`}>
              <CreditCard aria-hidden /> {t.shell.planBilling}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{t.common.theme}</DropdownMenuLabel>
          {THEMES.map(({ value, key, icon: Icon }) => (
            <DropdownMenuItem key={value} onSelect={(e) => { e.preventDefault(); setTheme(value); }} role="menuitemradio" aria-checked={theme === value}>
              <Icon aria-hidden /> <span className="flex-1">{t.common[key]}</span>
              {theme === value && <Check aria-hidden className="text-primary" />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => window.dispatchEvent(new CustomEvent(OPEN_FEEDBACK_EVENT))} data-testid="open-feedback">
            <LifeBuoy aria-hidden /> {t.feedback.menu}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => window.dispatchEvent(new CustomEvent(OPEN_RATING_EVENT, { detail: { mode: "rating" } }))} data-testid="open-rating">
            <Star aria-hidden /> {t.rating.menu}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => signOut.current?.requestSubmit()}>
            <LogOut aria-hidden /> {t.shell.signOut}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
