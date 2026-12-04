"use client";
import * as React from "react";
import { AlertDialog as P } from "radix-ui";
import { TriangleAlert } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type ConfirmOptions = { title: string; description?: React.ReactNode; confirmLabel?: string; cancelLabel?: string; destructive?: boolean };
type Pending = ConfirmOptions & { resolve: (ok: boolean) => void };

const Ctx = React.createContext<((o: ConfirmOptions) => Promise<boolean>) | null>(null);

/**
 * Confirmação acessível para ações destrutivas (substitui window.confirm): foco no botão seguro,
 * Esc cancela, leitores de tela anunciam título e descrição.
 */
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [pending, setPending] = React.useState<Pending | null>(null);
  const confirm = React.useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => setPending({ ...o, resolve })), []);
  const close = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
  };
  return (
    <Ctx.Provider value={confirm}>
      {children}
      <P.Root open={!!pending} onOpenChange={(o) => !o && close(false)}>
        <P.Portal>
          <P.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
          <P.Content className="fixed left-1/2 top-1/2 z-50 grid w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl border bg-popover p-6 text-popover-foreground shadow-lg data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95">
            <div className="flex gap-3">
              {pending?.destructive && (
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-destructive/12 text-destructive">
                  <TriangleAlert className="size-4" aria-hidden />
                </span>
              )}
              <div className="grid gap-1.5">
                <P.Title className="text-section-title">{pending?.title}</P.Title>
                {pending?.description ? <P.Description className="text-sm text-muted-foreground">{pending.description}</P.Description> : <P.Description className="sr-only">Confirme para continuar.</P.Description>}
              </div>
            </div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <P.Cancel className={buttonVariants({ variant: "outline" })}>{pending?.cancelLabel ?? "Cancelar"}</P.Cancel>
              <P.Action className={cn(buttonVariants({ variant: pending?.destructive ? "destructive" : "default" }))} onClick={() => close(true)}>
                {pending?.confirmLabel ?? "Confirmar"}
              </P.Action>
            </div>
          </P.Content>
        </P.Portal>
      </P.Root>
    </Ctx.Provider>
  );
}

export function useConfirm() {
  const c = React.useContext(Ctx);
  if (!c) throw new Error("useConfirm fora do ConfirmProvider");
  return c;
}
