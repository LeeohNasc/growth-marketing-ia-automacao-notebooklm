import Link from "next/link";
import { ArrowLeft, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Ambiente escuro do Zellon AI Studio (referências 01–03): barra superior com voltar, nome da ferramenta e ações reais
 * do editor; abaixo, o editor ocupa a altura útil. A classe .dark redefine os tokens só aqui dentro; o resto do app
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
        "dark mx-auto flex max-w-[85rem] flex-col gap-4 rounded-2xl border bg-background p-3 text-foreground shadow-lg sm:p-4",
        // Tablet: janela − barra superior (3.5rem) − respiros do <main>; desktop (sem barra superior): janela − respiros.
        "md:h-[calc(100dvh-3.5rem-3rem)] lg:h-[calc(100dvh-4.25rem)]",
      )}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b pb-3">
        <Link
          href={backHref}
          aria-label={backLabel}
          className="grid size-9 place-items-center rounded-lg border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft className="size-4" aria-hidden />
        </Link>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            Zellon AI Studio <Sparkles className="size-3.5 text-sidebar-sparkle" aria-hidden />
          </p>
          <h1 className="truncate text-lg font-semibold leading-tight">{tool}</h1>
          {description && <p className="truncate text-xs text-muted-foreground max-md:hidden">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      <div className="md:min-h-0 md:flex-1">{children}</div>
    </div>
  );
}
