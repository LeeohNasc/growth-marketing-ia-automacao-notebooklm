import Link from "next/link";
import { CheckCircle2, ChevronRight } from "lucide-react";
import type { JourneyStep } from "@reelsflow/domain";
import { cn } from "@/lib/utils";

/** Importar → Criar → Editar → Revisar → Exportar → Agendar → Analisar: atalhos para as telas que já existem. */
export function JourneyStrip({ slug, steps }: { slug: string; steps: JourneyStep[] }) {
  if (steps.length < 2) return null;
  return (
    <nav aria-label="Jornada de criação" data-testid="journey">
      <ol className="scrollbar-rf flex items-stretch gap-1 overflow-x-auto pb-1">
        {steps.map((s, i) => (
          <li key={s.id} className="flex shrink-0 items-center gap-1">
            <Link
              href={`/w/${slug}/${s.path}`}
              title={s.hint}
              className={cn(
                "relative flex min-h-11 items-center gap-1.5 rounded-lg border bg-card px-3 text-sm font-medium transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                s.done === true && "text-muted-foreground",
              )}
              data-testid={`journey-${s.id}`}
            >
              <span className="text-xs tabular-nums text-muted-foreground">{i + 1}</span>
              {s.label}
              {s.done === true && (
                <>
                  <CheckCircle2 className="size-3.5 text-success" aria-hidden />
                  <span className="sr-only"> (já feito neste workspace)</span>
                </>
              )}
            </Link>
            {i < steps.length - 1 && <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60" aria-hidden />}
          </li>
        ))}
      </ol>
    </nav>
  );
}
