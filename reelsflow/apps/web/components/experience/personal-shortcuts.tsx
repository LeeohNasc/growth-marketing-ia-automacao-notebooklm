import Link from "next/link";
import { BarChart3, Building2, CalendarDays, Captions, Clapperboard, FileText, FolderOpen, Layers, ListChecks, Megaphone, Palette, Scissors, Send, Upload, Users, type LucideIcon } from "lucide-react";
import type { PersonalShortcut, ShortcutIcon } from "@reelsflow/domain";

const ICONS: Record<ShortcutIcon, LucideIcon> = {
  scissors: Scissors, clapperboard: Clapperboard, layers: Layers, upload: Upload, folder: FolderOpen, palette: Palette, send: Send,
  calendar: CalendarDays, megaphone: Megaphone, list: ListChecks, chart: BarChart3, users: Users, building: Building2, captions: Captions, template: FileText,
};

export const shortcutHref = (slug: string, path: string) => (path.startsWith("/") ? path : `/w/${slug}/${path}`);

/** Atalhos personalizados (somente telas existentes; a lista já vem filtrada por papel e plano). */
export function PersonalShortcuts({ slug, items }: { slug: string; items: PersonalShortcut[] }) {
  return (
    <ul className="mt-3 grid gap-2" data-testid="personal-shortcuts">
      {items.map((s) => {
        const Icon = ICONS[s.icon];
        return (
          <li key={s.id}>
            <Link href={shortcutHref(slug, s.path)} className="flex min-w-0 items-start gap-2.5 rounded-xl border p-3 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`shortcut-${s.id}`}>
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-on-tint">
                <Icon className="size-4" aria-hidden />
              </span>
              <span className="grid min-w-0">
                <span className="text-sm font-medium">{s.label}</span>
                <span className="text-xs text-muted-foreground">{s.hint}</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
