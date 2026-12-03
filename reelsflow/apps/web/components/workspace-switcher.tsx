"use client";
import Link from "next/link";
import { Check, ChevronsUpDown, Plus } from "lucide-react";
import { ROLE_LABELS, type WorkspaceRole } from "@reelsflow/domain";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type Ws = { id: string; name: string; slug: string; role: WorkspaceRole };

export function WorkspaceSwitcher({ current, workspaces, compact = false }: { current: Ws; workspaces: Ws[]; compact?: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={
          compact
            ? "mx-auto grid size-9 place-items-center rounded-md border bg-card text-xs font-semibold uppercase shadow-xs hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            : "flex w-full items-center gap-2.5 rounded-lg border bg-card px-2.5 py-2 text-left text-sm shadow-xs transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        }
        title={compact ? current.name : undefined}
      >
        {compact ? (
          <span aria-hidden>{current.name.slice(0, 1)}</span>
        ) : (
          <>
            <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-md bg-primary/12 text-xs font-semibold uppercase text-primary-on-tint">
              {current.name.slice(0, 1)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium leading-tight">{current.name}</span>
              <span className="block truncate text-xs text-muted-foreground">{ROLE_LABELS[current.role]}</span>
            </span>
            <ChevronsUpDown className="size-4 text-muted-foreground" aria-hidden />
          </>
        )}
        <span className="sr-only">{compact ? `Workspace ${current.name}. ` : ""}Trocar de workspace</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
        {workspaces.map((w) => (
          <DropdownMenuItem key={w.id} asChild>
            <Link href={`/w/${w.slug}/overview`}>
              <span className="flex-1 truncate">{w.name}</span>
              {w.id === current.id && <Check aria-label="atual" />}
            </Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/onboarding">
            <Plus aria-hidden /> Novo workspace
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
