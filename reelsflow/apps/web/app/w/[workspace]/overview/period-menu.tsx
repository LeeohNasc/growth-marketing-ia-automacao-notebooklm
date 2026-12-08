"use client";
import Link from "next/link";
import { Check, ChevronDown } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

const OPTIONS = [
  { days: 7, label: "Últimos 7 dias" },
  { days: 30, label: "Últimos 30 dias" },
  { days: 90, label: "Últimos 90 dias" },
];

/** Seletor de período do gráfico (referência 04: "Últimos 7 dias ⌄"). Cada opção é um link (?dias=). */
export function PeriodMenu({ base, days }: { base: string; days: number }) {
  const current = OPTIONS.find((o) => o.days === days) ?? OPTIONS[0]!;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="inline-flex h-10 items-center gap-2 rounded-xl border bg-card px-3.5 text-sm font-medium shadow-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {current.label} <ChevronDown className="size-4 text-muted-foreground" aria-hidden />
        <span className="sr-only">: mudar período do gráfico</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {OPTIONS.map((o) => (
          <DropdownMenuItem key={o.days} asChild>
            <Link href={`${base}?dias=${o.days}`} scroll={false} aria-current={o.days === current.days ? "true" : undefined}>
              <span className="flex-1">{o.label}</span>
              {o.days === current.days && <Check aria-hidden className="text-primary" />}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
