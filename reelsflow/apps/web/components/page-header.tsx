import * as React from "react";
import { AreaTabs } from "@/components/area-tabs";
import { cn } from "@/lib/utils";

/**
 * Cabeçalho de página (redesign): título grande e subtítulo à esquerda; ações da própria página à direita.
 * Busca e avisos agora ficam na barra superior global (TopBar) e "Criar" na barra lateral.
 * Abaixo, as abas da área quando houver mais de uma tela. `global` é mantido só por compatibilidade (sem efeito).
 */
export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
  tabs = true,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  eyebrow?: React.ReactNode;
  /** @deprecated sem efeito desde o redesign (ações globais saíram do cabeçalho). */
  global?: boolean;
  tabs?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("grid gap-5", className)}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 max-w-3xl flex-[1_1_24rem]">
          {eyebrow && <div className="mb-1.5 text-sm text-muted-foreground">{eyebrow}</div>}
          <h1 className="text-page-title">{title}</h1>
          {description && <p className="mt-1 text-[0.9375rem] text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-3">{actions}</div>}
      </div>
      {tabs && <AreaTabs />}
    </div>
  );
}
