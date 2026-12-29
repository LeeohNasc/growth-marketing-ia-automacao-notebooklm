"use client";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { STUDIO_SHORTCUTS } from "@/lib/studio/shortcuts";

const GROUPS = ["Reprodução", "Edição", "Linha do tempo", "Tela"] as const;

/** V5.0: ajuda dos atalhos do Studio (mesma lista que o teclado usa). */
export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" data-testid="studio-shortcuts">
        <DialogHeader>
          <DialogTitle>Atalhos do teclado</DialogTitle>
          <DialogDescription>Funcionam com o cursor fora de campos de texto e de listas. Com Alt pressionado, nenhum atalho age.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 text-sm">
          {GROUPS.map((g) => (
            <section key={g} aria-label={g} className="grid gap-1">
              <h3 className="text-xs font-medium text-muted-foreground">{g}</h3>
              <dl className="grid gap-1">
                {STUDIO_SHORTCUTS.filter((s) => s.group === g).map((s) => (
                  <div key={s.label} className="flex items-center justify-between gap-3">
                    <dt>{s.label}</dt>
                    <dd className="flex shrink-0 flex-wrap justify-end gap-1">
                      {s.keys.map((k) => (
                        <kbd key={k} className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px]">
                          {k}
                        </kbd>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
