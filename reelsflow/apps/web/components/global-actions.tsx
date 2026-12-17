"use client";
import Link from "next/link";
import { Bell, Search } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { LanguageSwitcher } from "@/components/language-switcher";
import { useShell } from "@/components/shell-context";
import { cn } from "@/lib/utils";

const openPalette = () => window.dispatchEvent(new Event("cf:command-palette"));

/**
 * Busca e avisos compactos da barra do celular. No desktop, a barra superior (TopBar) faz esse papel
 * e "Criar" fica na barra lateral (CreateMenu), inclusive na gaveta do celular.
 * O ponto no sino só aparece com aviso não lido de verdade.
 */
export function GlobalActions({ className, compact = false }: { className?: string; compact?: boolean }) {
  const shell = useShell();
  const { t } = useI18n();
  if (!shell) return null;
  const box = compact ? "size-10" : "size-11";
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <LanguageSwitcher />
      <button
        type="button"
        onClick={openPalette}
        aria-label={t.shell.search}
        className={cn(box, "grid place-items-center rounded-xl border bg-card text-foreground shadow-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
      >
        <Search className="size-5" aria-hidden />
      </button>
      <Link
        href={`/w/${shell.slug}/notifications`}
        aria-label={shell.unread > 0 ? t.shell.noticesUnread(shell.unread) : t.shell.notices}
        className={cn(box, "relative grid place-items-center rounded-xl border bg-card text-foreground shadow-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
      >
        <Bell className="size-5" aria-hidden />
        {shell.unread > 0 && <span aria-hidden className="absolute right-2.5 top-2.5 size-2 rounded-full bg-destructive ring-2 ring-card" />}
      </Link>
    </div>
  );
}
