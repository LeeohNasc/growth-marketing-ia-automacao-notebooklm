"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname } from "next/navigation";
import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";

export const OPEN_FEEDBACK_EVENT = "zellon:feedback";
const KINDS = ["bug", "ideia", "suporte", "outro"] as const;
type Kind = (typeof KINDS)[number];

/** Feedback e suporte da beta (tabela `feedback`, RLS: cada usuário só vê o que enviou). Aberto pelo menu da conta. */
export function BetaFeedback({ workspaceId }: { workspaceId: string }) {
  const { t } = useI18n();
  const f = t.feedback;
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>("bug");
  const [msg, setMsg] = useState("");
  const [state, setState] = useState<"idle" | "sent" | "fail">("idle");
  const [pending, start] = useTransition();
  const support = process.env.NEXT_PUBLIC_SUPPORT_EMAIL;
  useEffect(() => {
    const on = (e: Event) => {
      const k = (e as CustomEvent<Kind | undefined>).detail;
      if (k && KINDS.includes(k)) setKind(k);
      setState("idle");
      setOpen(true);
    };
    window.addEventListener(OPEN_FEEDBACK_EVENT, on);
    return () => window.removeEventListener(OPEN_FEEDBACK_EVENT, on);
  }, []);
  const send = () =>
    start(async () => {
      const { error } = await createClient()
        .from("feedback" as never)
        .insert({ workspace_id: workspaceId, kind, message: msg.trim(), page: path.slice(0, 500) } as never);
      setState(error ? "fail" : "sent");
      if (!error) setMsg("");
    });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{f.title}</DialogTitle>
          <DialogDescription>{f.desc}</DialogDescription>
        </DialogHeader>
        {state === "sent" ? (
          <p className="text-sm" role="status" data-testid="feedback-sent">
            {f.sent}
          </p>
        ) : (
          <div className="grid gap-3 text-sm">
            <label className="grid gap-1 text-xs text-muted-foreground">
              {f.kind}
              <NativeSelect value={kind} onChange={(e) => setKind(KINDS.find((k) => k === e.target.value) ?? "outro")}>
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {f[k]}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              {f.msg}
              <textarea
                className="min-h-28 rounded-md border bg-background p-2 text-sm text-foreground"
                maxLength={4000}
                value={msg}
                onChange={(e) => setMsg(e.target.value)}
                data-testid="feedback-message"
              />
            </label>
            {state === "fail" && (
              <p className="text-destructive" role="alert">
                {f.fail}
              </p>
            )}
            {support && (
              <p className="text-xs text-muted-foreground">
                {f.email}{" "}
                <a className="underline" href={`mailto:${support}`}>
                  {support}
                </a>
              </p>
            )}
          </div>
        )}
        <DialogFooter>
          {state !== "sent" && (
            <Button disabled={pending || msg.trim().length < 3} onClick={send} data-testid="feedback-send">
              {f.send}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Monitoramento de erros próprio (tabela `client_errors`, sem serviço externo): erros não tratados do navegador.
 * No máximo 10 por aba e sem repetir a mesma mensagem; o banco ainda limita 60/hora por usuário.
 */
export function ErrorReporter({ workspaceId }: { workspaceId: string }) {
  const seen = useRef(new Set<string>());
  useEffect(() => {
    const report = (message: string, stack?: string) => {
      const key = message.slice(0, 200);
      if (!message || seen.current.has(key) || seen.current.size >= 10) return;
      seen.current.add(key);
      void createClient()
        .from("client_errors" as never)
        .insert({
          workspace_id: workspaceId,
          message: message.slice(0, 1000),
          stack: stack?.slice(0, 8000) ?? null,
          url: location.pathname.slice(0, 500), // só o caminho: sem query string (pode conter dados)
          release: (process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA ?? "local").slice(0, 64),
          user_agent: navigator.userAgent.slice(0, 300),
        } as never)
        .then(() => undefined);
    };
    const onError = (e: ErrorEvent) => report(String(e.message || e.error), e.error instanceof Error ? e.error.stack : undefined);
    const onRejection = (e: PromiseRejectionEvent) =>
      report(e.reason instanceof Error ? e.reason.message : String(e.reason), e.reason instanceof Error ? e.reason.stack : undefined);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, [workspaceId]);
  return null;
}
