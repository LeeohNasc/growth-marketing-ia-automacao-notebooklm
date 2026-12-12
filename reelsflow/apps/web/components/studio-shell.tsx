import Link from "next/link";
import { ArrowLeft, ChevronRight, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Ambiente escuro do Zellon AI Studio (redesign, protótipo studio-editor): barra compacta com voltar, trilha
 * "Studio › ferramenta" e ações reais do editor; abaixo, o editor ocupa toda a largura e a altura útil
 * (descontando a barra superior global de 3,75rem). A classe .dark redefine os tokens só aqui dentro; o resto do app
 * segue o tema escolhido. Nenhuma ação é inventada: `actions` recebe apenas o que o editor já faz.
 */
export function StudioShell({
  backHref,
  backLabel,
  tool,
  description,
  actions,
  children,
}: {
  backHref: string;
  backLabel: string;
  tool: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "dark flex w-full flex-col gap-3 rounded-2xl border bg-background p-3 text-foreground shadow-lg",
        // Tablet: janela − barra do celular (3.5rem) − respiros do <main>; desktop: janela − barra superior (3.75rem)
        // − respiros do <main> (1.25rem em cima, 3rem embaixo).
        "md:h-[calc(100dvh-3.5rem-3rem)] lg:h-[calc(100dvh-3.75rem-4.25rem)]",
      )}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b pb-3">
        <Link
          href={backHref}
          aria-label={backLabel}
          title={backLabel}
          className="grid size-9 place-items-center rounded-lg border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft className="size-4" aria-hidden />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="flex shrink-0 items-center gap-1 text-sm text-muted-foreground">
              Studio <Sparkles className="size-3.5 text-sidebar-sparkle" aria-hidden />
            </span>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <h1 className="truncate text-base font-semibold leading-tight">{tool}</h1>
          </div>
          {description && <p className="truncate text-xs text-muted-foreground max-md:hidden">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      <div className="md:min-h-0 md:flex-1">{children}</div>
    </div>
  );
}
