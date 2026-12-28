"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutGrid, Layers, Server, Users } from "lucide-react";
import { cn } from "@/lib/utils";

const ITEMS = [
  { href: "/admin", label: "Visão geral", Icon: LayoutGrid },
  { href: "/admin/publicacoes", label: "Publicações", Icon: Layers },
  { href: "/admin/clientes", label: "Clientes e contas", Icon: Users },
  { href: "/admin/infraestrutura", label: "Infraestrutura e custos", Icon: Server },
] as const;

/** Navegação do painel: vertical no desktop; grade 2×2 no celular (sem menu sobreposto nem rolagem lateral). */
export function AdminNav({ variant }: { variant: "side" | "top" }) {
  const path = usePathname();
  return (
    <nav aria-label="Áreas do painel" className={variant === "side" ? "grid gap-1" : "grid grid-cols-2 gap-1.5"}>
      {ITEMS.map(({ href, label, Icon }) => {
        const active = href === "/admin" ? path === "/admin" : path.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center gap-2.5 rounded-lg px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
              variant === "side" ? "py-2" : "min-h-10 justify-center border py-2 text-center text-[13px]",
              active ? "bg-primary-soft font-medium text-primary-on-tint" : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden />
            <span className="leading-tight">{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
