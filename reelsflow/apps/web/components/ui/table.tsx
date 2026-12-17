import * as React from "react";
import { cn } from "@/lib/utils";

/** Tabela com rolagem horizontal própria (nunca a página). Em telas pequenas, prefira listas em cards. */
export function Table({ className, ...props }: React.TableHTMLAttributes<HTMLTableElement>) {
  return (
    <div className="relative w-full overflow-x-auto rounded-xl border bg-card shadow-xs">
      <table className={cn("w-full caption-bottom text-sm", className)} {...props} />
    </div>
  );
}
export function THead({ className, ...props }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className={cn("bg-surface-2 text-xs text-muted-foreground [&_th]:h-10 [&_th]:px-4 [&_th]:text-left [&_th]:font-medium", className)} {...props} />;
}
export function TBody({ className, ...props }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={cn("divide-y [&_td]:px-4 [&_td]:py-3 [&_tr]:transition-colors [&_tr:hover]:bg-accent/40", className)} {...props} />;
}
