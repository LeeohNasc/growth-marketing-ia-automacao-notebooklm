"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useShell } from "@/components/shell-context";
import { cn } from "@/lib/utils";

const openPalette = () => window.dispatchEvent(new Event("cf:command-palette"));

/**
 * Ações globais no canto superior direito de cada página (referências 02 e 04): busca, avisos e "Criar publicação".
 * O ponto no sino só aparece com aviso não lido de verdade. Nas telas de criação o botão de criar some
 * (lá as ações são da própria tela, como na referência 02).
 */
export function GlobalActions({ className, compact = false }: { className?: string; compact?: boolean }) {
  const shell = useShell();
  const pathname = usePathname();
  if (!shell) return null;
  const inCreate = pathname.startsWith(`/w/${shell.slug}/create`);
  const box = compact ? "size-10" : "size-11";
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <button
        type="button"
        onClick={openPalette}
        aria-label="Buscar telas e ações (Ctrl K)"
        className={cn(box, "grid place-items-center rounded-xl border bg-card text-foreground shadow-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
      >
        <Search className="size-5" aria-hidden />
      </button>
      <Link
        href={`/w/${shell.slug}/notifications`}
        aria-label={shell.unread > 0 ? `Avisos: ${shell.unread} não ${shell.unread === 1 ? "lido" : "lidos"}` : "Avisos"}
        className={cn(box, "relative grid place-items-center rounded-xl border bg-card text-foreground shadow-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
      >
        <Bell className="size-5" aria-hidden />
        {shell.unread > 0 && <span aria-hidden className="absolute right-2.5 top-2.5 size-2 rounded-full bg-destructive ring-2 ring-card" />}
      </Link>
      {shell.canCreate && !inCreate && !compact && (
        <Button asChild size="lg" className="rounded-xl px-5 text-[0.9375rem]">
          <Link href={`/w/${shell.slug}/create/quick`}>
            <Plus className="size-5" aria-hidden /> Criar publicação
          </Link>
        </Button>
      )}
    </div>
  );
}
