"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { locate } from "@/lib/nav";

/** Contexto da página no topo: workspace › área › seção, e a ação principal (criar) quando permitida. */
export function HeaderContext({ slug, workspaceName, canCreate }: { slug: string; workspaceName: string; canCreate: boolean }) {
  const pathname = usePathname();
  const here = locate(pathname, slug);
  const inCreate = here?.item.key === "create";
  return (
    <>
      <nav aria-label="Você está em" className="flex min-w-0 items-center gap-1.5 text-sm">
        <span className="hidden truncate text-muted-foreground sm:inline">{workspaceName}</span>
        {here && (
          <>
            <ChevronRight aria-hidden className="hidden size-3.5 shrink-0 text-muted-foreground/60 sm:block" />
            <span className="truncate font-medium">{here.item.label}</span>
            {here.item.sections.length > 1 && (
              <>
                <ChevronRight aria-hidden className="hidden size-3.5 shrink-0 text-muted-foreground/60 md:block" />
                <span className="hidden truncate text-muted-foreground md:inline">{here.section.label}</span>
              </>
            )}
          </>
        )}
      </nav>
      {canCreate && !inCreate && (
        <Button asChild size="sm" className="ml-auto hidden sm:inline-flex">
          <Link href={`/w/${slug}/create/quick`}>
            <Plus aria-hidden /> Criar publicação
          </Link>
        </Button>
      )}
    </>
  );
}
