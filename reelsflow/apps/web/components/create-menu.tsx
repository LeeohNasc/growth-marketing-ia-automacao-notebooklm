"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Clapperboard, Columns2, Layers, Megaphone, Newspaper, Plus, Send } from "lucide-react";
import { createCardAction, createSplitAction, createStudioAction } from "@/app/w/[workspace]/create/actions";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { useI18n } from "@/components/i18n-provider";
import { cn } from "@/lib/utils";

/** Teclas digitadas em campos de texto não abrem o menu. */
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/**
 * Botão "Criar" da barra lateral (redesign): um só lugar para começar qualquer conteúdo. Só leva a telas e ações que
 * já existiam (Publicação rápida, Planejar em lote, Nova campanha e os 3 editores do Studio). Atalho: tecla C.
 */
export function CreateMenu({
  slug,
  collapsed = false,
  onNavigate,
  variant = "sidebar",
}: {
  slug: string;
  collapsed?: boolean;
  onNavigate?: () => void;
  /** "fab" = botão central da barra inferior do celular (sem atalho de teclado, para não abrir dois menus). */
  variant?: "sidebar" | "fab";
}) {
  const [open, setOpen] = useState(false);
  const { t } = useI18n();
  const fab = variant === "fab";
  useEffect(() => {
    if (fab) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "c" || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || typing(e.target)) return;
      if (document.querySelector("[role=dialog],[role=menu]")) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fab]);
  const go = () => {
    setOpen(false);
    onNavigate?.();
  };
  const trigger = fab ? (
    <DropdownMenuTrigger
      aria-label={t.shell.create}
      className="-mt-1.5 grid size-12 place-items-center justify-self-center rounded-2xl bg-primary text-primary-foreground shadow-[0_8px_18px_-6px_rgb(84_25_216/0.6)] transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
    >
      <Plus className="size-[1.375rem]" aria-hidden />
    </DropdownMenuTrigger>
  ) : (
    <DropdownMenuTrigger
      aria-label={t.shell.create}
      className={cn(
        "flex h-10 items-center gap-2 rounded-[10px] bg-primary font-semibold text-primary-foreground shadow-[0_6px_16px_-6px_rgb(84_25_216/0.6)] transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar",
        collapsed ? "w-10 justify-center" : "w-full px-3",
      )}
    >
      <Plus className="size-[1.125rem]" aria-hidden />
      {!collapsed && (
        <>
          <span>{t.shell.create}</span>
          <kbd className="ml-auto rounded-[5px] bg-white/15 px-1.5 font-mono text-[11px] font-medium" aria-hidden>
            C
          </kbd>
        </>
      )}
    </DropdownMenuTrigger>
  );
  const item = "flex items-center gap-2.5";
  const editor = (action: (fd: FormData) => Promise<void>, icon: React.ReactNode, label: string) => (
    <form action={action}>
      <input type="hidden" name="slug" value={slug} />
      <DropdownMenuItem asChild onSelect={(e) => e.preventDefault()}>
        <button type="submit" className={cn(item, "w-full")}>
          {icon} {label}
        </button>
      </DropdownMenuItem>
    </form>
  );
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      {collapsed ? (
        <Tooltip content={t.shell.createShortcut} side="right">
          {trigger}
        </Tooltip>
      ) : (
        trigger
      )}
      <DropdownMenuContent side={fab ? "top" : collapsed ? "right" : "bottom"} align={fab ? "center" : "start"} sideOffset={fab ? 10 : undefined} className="w-64">
        <DropdownMenuLabel>{t.shell.publish}</DropdownMenuLabel>
        <DropdownMenuItem asChild>
          <Link href={`/w/${slug}/create/quick`} onClick={go} className={item}>
            <Send className="size-4" aria-hidden /> {t.shell.quickPost}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href={`/w/${slug}/create/batch`} onClick={go} className={item}>
            <Layers className="size-4" aria-hidden /> {t.shell.batchPlan}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href={`/w/${slug}/campaigns/new`} onClick={go} className={item}>
            <Megaphone className="size-4" aria-hidden /> {t.shell.newCampaign}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Studio</DropdownMenuLabel>
        {editor(createStudioAction, <Clapperboard className="size-4" aria-hidden />, t.shell.newVideo)}
        {editor(createCardAction, <Newspaper className="size-4" aria-hidden />, t.shell.newCard)}
        {editor(createSplitAction, <Columns2 className="size-4" aria-hidden />, t.shell.newSplit)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
