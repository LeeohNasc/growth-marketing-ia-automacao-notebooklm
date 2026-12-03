"use client";
import * as React from "react";
import { Toast as P } from "radix-ui";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";

type Kind = "success" | "error" | "info";
type Item = { id: number; kind: Kind; title: string; description?: string };
const Ctx = React.createContext<((t: Omit<Item, "id">) => void) | null>(null);

/** Avisos temporários (salvo, agendado, cancelado…). Anunciados a leitores de tela; pausam ao passar o mouse. */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = React.useState<Item[]>([]);
  const push = React.useCallback((t: Omit<Item, "id">) => setItems((x) => [...x.slice(-2), { ...t, id: Date.now() + Math.random() }]), []);
  const Icon = { success: CircleCheck, error: CircleAlert, info: Info };
  return (
    <Ctx.Provider value={push}>
      <P.Provider swipeDirection="right" duration={5000} label="Notificação">
        {children}
        {items.map((t) => {
          const I = Icon[t.kind];
          return (
            <P.Root
              key={t.id}
              type={t.kind === "error" ? "foreground" : "background"}
              onOpenChange={(o) => !o && setItems((x) => x.filter((i) => i.id !== t.id))}
              className="group pointer-events-auto relative flex w-full items-start gap-3 rounded-lg border bg-popover p-4 pr-9 text-popover-foreground shadow-lg data-[state=open]:animate-in data-[state=open]:slide-in-from-right-4 data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[swipe=end]:animate-out"
            >
              <I aria-hidden className={cn("mt-0.5 size-4 shrink-0", t.kind === "success" && "text-success", t.kind === "error" && "text-destructive", t.kind === "info" && "text-info")} />
              <div className="grid gap-0.5">
                <P.Title className="text-sm font-medium">{t.title}</P.Title>
                {t.description && <P.Description className="text-sm text-muted-foreground">{t.description}</P.Description>}
              </div>
              <P.Close className="absolute right-2 top-2 rounded-md p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Fechar">
                <X className="size-4" />
              </P.Close>
            </P.Root>
          );
        })}
        <P.Viewport className="fixed bottom-0 right-0 z-[60] flex max-h-dvh w-full flex-col gap-2 p-4 outline-none sm:max-w-sm" />
      </P.Provider>
    </Ctx.Provider>
  );
}

export function useToast() {
  const c = React.useContext(Ctx);
  if (!c) throw new Error("useToast fora do ToastProvider");
  return c;
}
