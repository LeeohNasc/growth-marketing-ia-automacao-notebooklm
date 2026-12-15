"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useI18n } from "@/components/i18n-provider";
import { useShell } from "@/components/shell-context";
import { itemLabel, sectionLabel } from "@/lib/i18n/nav";
import { locate } from "@/lib/nav";
import { cn } from "@/lib/utils";

/**
 * Abas da área atual (ex.: Fila → Fila · Publicadas). Cada aba é uma tela que já existia, no mesmo endereço.
 * Áreas com uma única tela não mostram abas. Fica logo abaixo do título da página.
 */
export function AreaTabs() {
  const pathname = usePathname();
  const shell = useShell();
  const { t } = useI18n();
  const here = shell ? locate(pathname, shell.slug) : null;
  if (!shell || !here || here.item.sections.length < 2) return null;
  return (
    <nav aria-label={t.nav.sectionsOf(itemLabel(t, here.item))} className="overflow-x-auto border-b">
      <ul className="flex min-w-max gap-1">
        {here.item.sections.map((s) => {
          const active = s.path === here.section.path;
          return (
            <li key={s.path}>
              <Link
                href={`/w/${shell.slug}/${s.path}`}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "-mb-px inline-flex h-10 items-center border-b-2 px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  active ? "border-primary text-primary-on-tint" : "border-transparent text-muted-foreground hover:border-border-strong hover:text-foreground",
                )}
              >
                {sectionLabel(t, s)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
