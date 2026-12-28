"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutGrid, Layers, MessageSquareHeart, Server, Settings2, ShieldCheck, Users, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";

const ITEMS = [
  { href: "/admin", label: "Visão geral", short: "Visão geral", Icon: LayoutGrid },
  { href: "/admin/clientes", label: "Gestão de clientes", short: "Clientes", Icon: Users },
  { href: "/admin/financeiro", label: "Financeiro", short: "Financeiro", Icon: Wallet },
  { href: "/admin/publicacoes", label: "Publicações e automações", short: "Publicações", Icon: Layers },
  { href: "/admin/infraestrutura", label: "Infraestrutura", short: "Infra", Icon: Server },
  { href: "/admin/satisfacao", label: "Satisfação e feedbacks", short: "Satisfação", Icon: MessageSquareHeart },
  { href: "/admin/seguranca", label: "Segurança e LGPD", short: "Segurança", Icon: ShieldCheck },
  { href: "/admin/configuracoes", label: "Configurações administrativas", short: "Config.", Icon: Settings2 },
] as const;

/** Navegação do painel: vertical no desktop; grade 4×2 com rótulos curtos no celular (sem menu sobreposto nem rolagem lateral). */
export function AdminNav({ variant }: { variant: "side" | "top" }) {
  const path = usePathname();
  return (
    <nav aria-label="Áreas do painel" className={variant === "side" ? "grid gap-1" : "grid grid-cols-4 gap-1.5"}>
      {ITEMS.map(({ href, label, short, Icon }) => {
        const active = href === "/admin" ? path === "/admin" : path.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            title={variant === "top" ? label : undefined}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center gap-2.5 rounded-lg px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
              variant === "side" ? "py-2" : "min-h-12 flex-col justify-center gap-1 border px-1 py-1.5 text-center text-[11px]",
              active ? "bg-primary-soft font-medium text-primary-on-tint" : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden />
            <span className="leading-tight">{variant === "side" ? label : short}</span>
          </Link>
        );
      })}
    </nav>
  );
}
