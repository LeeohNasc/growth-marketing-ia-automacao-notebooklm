"use client";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { Bot, Check, Copy, Loader2, Minus, PenLine, RotateCcw, Send, Sparkles, Square, Trash2, X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { pageContext, quickSuggestions } from "@reelsflow/domain";
import { putAiDraft } from "@/components/ai/draft";
import { cn } from "@/lib/utils";
import { ActionCard, type PreparedActionView } from "./action-card";

/**
 * Zellon Assistant — widget flutuante em todas as telas do workspace.
 * - Conversa com streaming (/api/assistant); histórico só neste navegador, por pessoa e workspace, com validade.
 * - Navegação: só para caminhos internos /w/<slug>/… vindos do servidor, uma vez por resposta.
 * - Ações: o modelo só PROPÕE; a execução depende do clique (e, no nível C, de digitar CONFIRMAR) no cartão.
 */

const STORE_VERSION = "v1";
const TTL_MS = 7 * 86_400_000;
const MAX_STORED = 30;
const MAX_SENT = 20;

type Props = { slug: string; workspaceId: string; userId: string; canEdit: boolean };

const textOf = (m: UIMessage) =>
  m.parts
    .filter((p): p is { type: "text"; text: string } => p.type === "text")
    .map((p) => p.text)
    .join("")
    .trim();

function storeKey(userId: string, workspaceId: string) {
  return `zellon.assistant.${STORE_VERSION}:${userId}:${workspaceId}`;
}
function loadHistory(key: string): UIMessage[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const v = JSON.parse(raw) as { at?: number; messages?: UIMessage[] };
    if (!v.at || Date.now() - v.at > TTL_MS || !Array.isArray(v.messages)) {
      localStorage.removeItem(key);
      return [];
    }
    return v.messages.slice(-MAX_STORED);
  } catch {
    return [];
  }
}
function saveHistory(key: string, messages: UIMessage[]) {
  try {
    if (!messages.length) return localStorage.removeItem(key);
    let list = messages.slice(-MAX_STORED);
    let raw = JSON.stringify({ at: Date.now(), messages: list });
    while (raw.length > 200_000 && list.length > 2) {
      list = list.slice(2);
      raw = JSON.stringify({ at: Date.now(), messages: list });
    }
    localStorage.setItem(key, raw);
  } catch {
    /* sem armazenamento: a conversa só vive nesta aba */
  }
}

function friendly(error: Error | undefined): string | null {
  if (!error) return null;
  try {
    const j = JSON.parse(error.message) as { message?: string };
    if (j.message) return j.message;
  } catch {
    /* não era JSON */
  }
  if (/fetch|network/i.test(error.message)) return "Sem conexão com o servidor. Verifique a internet e tente de novo.";
  return error.message && error.message.length < 200 ? error.message : "Não foi possível responder agora. Tente de novo.";
}

/** Texto do modelo sem marcação pesada (negrito/títulos), preservando quebras de linha. */
function plain(text: string) {
  return text.replace(/\*\*(.+?)\*\*/g, "$1").replace(/^#{1,4}\s+/gm, "");
}

const TOOL_LABEL: Record<string, string> = {
  get_help: "Consultando a ajuda",
  navigate: "Abrindo a tela",
  get_connections: "Verificando contas",
  get_campaigns: "Consultando campanhas",
  get_queue: "Consultando a fila",
  get_job_attempts: "Lendo tentativas",
  get_calendar: "Consultando o calendário",
  get_metrics: "Lendo resultados",
  get_library: "Consultando a Biblioteca",
  prepare_campaign: "Preparando o lote",
  prepare_caption_updates: "Preparando legendas",
  prepare_reschedule: "Preparando reagendamento",
  prepare_campaign_status: "Preparando mudança na campanha",
  prepare_schedule_campaign: "Preparando agendamento",
  prepare_retry_jobs: "Preparando nova tentativa",
  prepare_cancel_jobs: "Preparando cancelamento",
};

export function AssistantWidget({ slug, workspaceId, userId, canEdit }: Props) {
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const page = pathname.startsWith(`/w/${slug}/`) ? pathname.slice(`/w/${slug}/`.length) : "";
  const ctx = pageContext(page);
  const suggestions = quickSuggestions(ctx.key, canEdit);
  const key = storeKey(userId, workspaceId);

  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);

  const [transport] = useState(
    () =>
      new DefaultChatTransport<UIMessage>({
        api: "/api/assistant",
        prepareSendMessagesRequest: ({ messages, body }) => ({
          body: {
            workspace: workspaceId,
            page: typeof body?.page === "string" ? body.page : "",
            messages: messages
              .slice(-MAX_SENT)
              .map((m) => ({ role: m.role, text: textOf(m).slice(0, 2000) }))
              .filter((m) => (m.role === "user" || m.role === "assistant") && m.text),
          },
        }),
      }),
  );

  // Navegação segura: só ao TERMINAR uma resposta nova (nunca a partir do histórico) e só para /w/<slug>/….
  const onFinish = ({ message, isAbort, isError }: { message: UIMessage; isAbort: boolean; isError: boolean }) => {
    if (isAbort || isError || message.role !== "assistant") return;
    const href = message.parts.map(navHref).find((h): h is string => Boolean(h));
    if (!href || !new RegExp(`^/w/${slug}/[a-z0-9/-]*$`).test(href)) return;
    router.push(href);
    // No celular o painel ocupa a tela: minimiza para a pessoa ver a tela aberta.
    if (window.matchMedia("(max-width: 639px)").matches) setOpen(false);
  };

  const { messages, sendMessage, status, error, stop, setMessages, clearError } = useChat({ transport, id: `assistant-${workspaceId}`, onFinish });
  const busy = status === "submitted" || status === "streaming";

  // Histórico: carrega uma vez (sem re-navegar para links antigos) e salva a cada mudança estável.
  const loaded = useRef(false);
  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    const restored = loadHistory(key);
    if (restored.length) setMessages(restored);
  }, [key, setMessages]);
  useEffect(() => {
    if (!loaded.current || busy) return;
    saveHistory(key, messages);
  }, [key, messages, busy]);

  // Editores em tela cheia reservam um lugar no cabeçalho ([data-assistant-slot]): o botão fica ali, sem cobrir nada.
  const [slot, setSlot] = useState<{ top: number; left: number; size: number } | null>(null);
  useEffect(() => {
    if (open) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const el = document.querySelector<HTMLElement>("[data-assistant-slot]");
      const r = el?.getBoundingClientRect();
      const next = r && r.width > 0 && r.height > 0 ? { top: Math.round(r.top), left: Math.round(r.left), size: Math.round(Math.min(r.width, r.height)) } : null;
      setSlot((cur) => (cur?.top === next?.top && cur?.left === next?.left && cur?.size === next?.size ? cur : next));
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    schedule();
    const timer = window.setInterval(schedule, 500);
    window.addEventListener("resize", schedule);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.clearInterval(timer);
      window.removeEventListener("resize", schedule);
    };
  }, [open, pathname]);

  // O botão nunca cobre controles de barras fixas/aderentes (ex.: "Agendar" no rodapé do Composer): sobe acima delas.
  const [lift, setLift] = useState(0);
  const liftRef = useRef(0);
  useEffect(() => {
    if (open) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const btn = launcherRef.current;
      if (!btn) return;
      const r = btn.getBoundingClientRect();
      const base = { left: r.left - 8, right: r.right + 8, top: r.top + liftRef.current - 8, bottom: r.bottom + liftRef.current + 8 };
      // Geometria (não elementsFromPoint): botões desabilitados não recebem ponteiro, mas continuam sendo controles.
      // Página que não rola (editores imersivos que ocupam a janela): nenhum controle sai de baixo do botão ao rolar,
      // então todos contam como fixos.
      const pageFixed = document.documentElement.scrollHeight <= window.innerHeight + 1;
      const persistent = (el: Element) => {
        if (pageFixed) return true;
        for (let node: Element | null = el; node && node !== document.body; node = node.parentElement) {
          const pos = getComputedStyle(node).position;
          if (pos === "fixed" || pos === "sticky") return true;
        }
        return false;
      };
      // Alças de redimensionar ([role=separator]) também são controles: o botão não pode pousar sobre elas.
      const controls = [...document.querySelectorAll("button, a[href], input, select, textarea, [role=button], [role=separator]")].filter(
        (c) => !btn.contains(c) && !c.closest("[data-testid=assistant-panel]"),
      );
      const height = base.bottom - base.top;
      let bottom = base.bottom;
      for (let k = 0; k < 12; k++) {
        const top = bottom - height;
        let hitTop = Infinity;
        for (const control of controls) {
          const c = control.getBoundingClientRect();
          if (!c.width || !c.height || c.right < base.left || c.left > base.right || c.bottom < top || c.top > bottom) continue;
          if (persistent(control)) hitTop = Math.min(hitTop, c.top);
        }
        if (hitTop === Infinity) break;
        bottom = hitTop - 4;
      }
      const next = Math.min(Math.max(0, base.bottom - bottom), window.innerHeight * 0.7);
      if (Math.abs(next - liftRef.current) > 2) {
        liftRef.current = next;
        setLift(next);
      }
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    schedule();
    const timer = window.setInterval(schedule, 700);
    window.addEventListener("scroll", schedule, { passive: true, capture: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.clearInterval(timer);
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
    };
  }, [open, pathname]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages, open]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const close = () => {
    setOpen(false);
    setTimeout(() => launcherRef.current?.focus(), 0);
  };

  const send = (text: string) => {
    const t = text.trim().slice(0, 2000);
    if (!t || busy) return;
    clearError();
    setInput("");
    void sendMessage({ text: t }, { body: { page } });
  };

  const newConversation = () => {
    if (busy) stop();
    setMessages([]);
    clearError();
    saveHistory(key, []);
    inputRef.current?.focus();
  };

  const copy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      setTimeout(() => setCopied((c) => (c === id ? null : c)), 1500);
    } catch {
      /* sem permissão de área de transferência */
    }
  };

  const applyToComposer = (text: string) => {
    putAiDraft(text);
    setOpen(false);
    router.push(`/w/${slug}/create/quick`);
  };

  const errorText = friendly(error);

  return (
    <>
      {!open && (
        <button
          ref={launcherRef}
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={false}
          aria-label="Abrir o Zellon Assistant"
          data-testid="assistant-launcher"
          data-slotted={slot ? "" : undefined}
          style={
            slot
              ? { top: slot.top, left: slot.left, width: slot.size, height: slot.size, bottom: "auto", right: "auto" }
              : lift
                ? { transform: `translateY(-${lift}px)` }
                : undefined
          }
          className="assistant-fab fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-3 z-[45] flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg ring-1 ring-black/5 transition-[transform,box-shadow] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 lg:bottom-6 lg:right-6 lg:size-14"
        >
          <Sparkles className="size-5 lg:size-6" aria-hidden />
        </button>
      )}

      {open && (
        <section
          role="dialog"
          aria-modal="false"
          aria-labelledby="assistant-title"
          data-testid="assistant-panel"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              close();
            }
          }}
          className="fixed inset-0 z-[45] flex flex-col bg-background pb-[env(safe-area-inset-bottom)] sm:inset-auto sm:bottom-6 sm:right-6 sm:h-[min(640px,calc(100dvh-3rem))] sm:w-[400px] sm:rounded-2xl sm:border sm:shadow-2xl"
        >
          <header className="flex items-center gap-2 border-b px-3 py-2.5">
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Bot className="size-4" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <h2 id="assistant-title" className="text-sm font-semibold leading-tight">
                Zellon Assistant
              </h2>
              <p className="truncate text-xs text-muted-foreground">Em {ctx.label}</p>
            </div>
            <IconButton label="Nova conversa" onClick={newConversation} disabled={!messages.length && !busy}>
              <RotateCcw className="size-4" aria-hidden />
            </IconButton>
            <IconButton label="Minimizar" onClick={close}>
              <Minus className="size-4" aria-hidden />
            </IconButton>
            <IconButton
              label="Fechar e apagar o histórico deste navegador"
              onClick={() => {
                newConversation();
                close();
              }}
            >
              <X className="size-4" aria-hidden />
            </IconButton>
          </header>

          <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto overscroll-contain px-3 py-3" aria-live="polite" aria-busy={busy}>
            {!messages.length && (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Pergunte sobre o Zellon AI, consulte suas contas, fila, calendário e resultados, ou peça textos. Ações só acontecem depois da sua confirmação.
                </p>
                <div className="flex flex-wrap gap-2">
                  {suggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => send(s)}
                      className="rounded-full border px-3 py-1.5 text-left text-xs hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => (
              <div key={m.id} className={cn("flex flex-col gap-1.5", m.role === "user" ? "items-end" : "items-start")}>
                {m.parts.map((p, i) => {
                  if (p.type === "text") {
                    if (!p.text.trim()) return null;
                    return m.role === "user" ? (
                      <p key={i} className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-primary px-3 py-2 text-sm text-primary-foreground">
                        {p.text}
                      </p>
                    ) : (
                      <div key={i} className="max-w-[92%] rounded-2xl rounded-bl-sm bg-muted px-3 py-2 text-sm">
                        <p className="whitespace-pre-wrap break-words">{plain(p.text)}</p>
                      </div>
                    );
                  }
                  if (p.type.startsWith("tool-")) {
                    const tp = p as unknown as { type: string; state: string; output?: { ok?: boolean; action?: PreparedActionView; error?: string; label?: string } };
                    const name = tp.type.slice(5);
                    if (tp.state === "output-available" && tp.output?.action) {
                      return <ActionCard key={i} action={tp.output.action} onNavigate={(href) => router.push(href)} slug={slug} />;
                    }
                    const done = tp.state === "output-available" || tp.state === "output-error";
                    return (
                      <span key={i} className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">
                        {done ? <Check className="size-3" aria-hidden /> : <Loader2 className="size-3 animate-spin" aria-hidden />}
                        {TOOL_LABEL[name] ?? "Consultando"}
                        {tp.state === "output-available" && tp.output?.ok === false && tp.output.error ? ` — ${tp.output.error}` : ""}
                      </span>
                    );
                  }
                  return null;
                })}
                {m.role === "assistant" && textOf(m) && !(busy && m.id === messages[messages.length - 1]?.id) && (
                  <div className="flex gap-1">
                    <SmallButton onClick={() => copy(m.id, plain(textOf(m)))} label={copied === m.id ? "Copiado" : "Copiar"}>
                      {copied === m.id ? <Check className="size-3" aria-hidden /> : <Copy className="size-3" aria-hidden />}
                    </SmallButton>
                    {canEdit && (
                      <SmallButton onClick={() => applyToComposer(plain(textOf(m)))} label="Usar no Composer">
                        <PenLine className="size-3" aria-hidden />
                      </SmallButton>
                    )}
                  </div>
                )}
              </div>
            ))}

            {status === "submitted" && (
              <p className="inline-flex items-center gap-2 text-xs text-muted-foreground" role="status">
                <Loader2 className="size-3.5 animate-spin" aria-hidden /> Pensando…
              </p>
            )}
            {errorText && (
              <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {errorText}
              </p>
            )}
          </div>

          <form
            className="flex items-end gap-2 border-t p-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <label htmlFor="assistant-input" className="sr-only">
              Mensagem para o assistente
            </label>
            <textarea
              id="assistant-input"
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value.slice(0, 2000))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send(input);
                }
              }}
              rows={1}
              maxLength={2000}
              placeholder="Pergunte ou peça algo…"
              className="max-h-32 min-h-10 flex-1 resize-none rounded-xl border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            {busy ? (
              <button type="button" onClick={() => stop()} aria-label="Parar a resposta" className="flex size-10 items-center justify-center rounded-xl border hover:bg-accent">
                <Square className="size-4" aria-hidden />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                aria-label="Enviar"
                className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground disabled:opacity-50"
              >
                <Send className="size-4" aria-hidden />
              </button>
            )}
          </form>
          <p className="flex items-center justify-between gap-2 px-3 pb-2 text-[11px] text-muted-foreground">
            <span>IA pode errar: confira antes de usar.</span>
            <button type="button" onClick={newConversation} className="inline-flex items-center gap-1 hover:underline" disabled={!messages.length}>
              <Trash2 className="size-3" aria-hidden /> Apagar histórico
            </button>
          </p>
        </section>
      )}
    </>
  );
}

function navHref(p: UIMessage["parts"][number]): string | null {
  if (p.type === "data-navigate") {
    const d = (p as { data?: { href?: unknown } }).data;
    return typeof d?.href === "string" ? d.href : null;
  }
  if (p.type === "tool-navigate") {
    const t = p as { state?: string; output?: { href?: unknown } };
    return t.state === "output-available" && typeof t.output?.href === "string" ? t.output.href : null;
  }
  return null;
}

function IconButton({ label, children, ...props }: { label: string; children: React.ReactNode } & React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
      {...props}
    >
      {children}
    </button>
  );
}

function SmallButton({ label, children, onClick }: { label: string; children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
      {label}
    </button>
  );
}
