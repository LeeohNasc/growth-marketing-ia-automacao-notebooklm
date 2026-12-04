import * as React from "react";
import { AreaTabs } from "@/components/area-tabs";
import { GlobalActions } from "@/components/global-actions";
import { cn } from "@/lib/utils";

/**
 * Cabeçalho de página (referências 02 e 04): título grande e subtítulo à esquerda; ações da página e ações globais
 * (busca, avisos, criar) à direita, na mesma linha. Abaixo, as abas da área quando houver mais de uma tela.
 * `global={false}` esconde as ações globais (telas com ações próprias fortes, como Criar publicação).
 */
export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
  global = true,
  tabs = true,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  eyebrow?: React.ReactNode;
  global?: boolean;
  tabs?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("grid gap-5", className)}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 max-w-3xl">
          {eyebrow && <div className="mb-1.5 text-sm text-muted-foreground">{eyebrow}</div>}
          <h1 className="text-page-title">{title}</h1>
          {description && <p className="mt-1 text-[0.9375rem] text-muted-foreground">{description}</p>}
        </div>
        {(actions || global) && (
          <div className="flex flex-wrap items-center gap-3">
            {actions}
            {global && <GlobalActions className="hidden lg:flex" />}
          </div>
        )}
      </div>
      {tabs && <AreaTabs />}
    </div>
  );
}
