"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, Loader2, Send, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AI_LANGUAGE_OPTIONS, callAi, useAiUsage } from "@/components/ai/client";
import { AiError, AiNotice, AiUnavailable, AiUsageBadge, Field, Select, TextArea, aiReady } from "@/components/ai/ai-ui";
import { putAiDraft } from "@/components/ai/draft";

type Msg = { role: "user" | "assistant"; content: string; suggestions?: string[] };
type Lang = "pt-BR" | "en" | "es";
const STARTERS = [
  "Me dê 5 ideias de Reels para esta semana.",
  "Sugira uma campanha de 2 semanas para um lançamento.",
  "Como variar o conteúdo sem perder a identidade da marca?",
];

/**
 * Conversa curta e contextual. Para economizar tokens, só as últimas 4 mensagens vão junto (cada uma cortada);
 * a conversa vive só nesta tela (não é gravada no banco).
 */
export function AiAssistant({ workspaceId, slug }: { workspaceId: string; slug: string }) {
  const router = useRouter();
  const { usage, refresh } = useAiUsage(workspaceId);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [question, setQuestion] = useState("");
  const [languageChoice, setLanguage] = useState<Lang | null>(null);
  const language: Lang = languageChoice ?? usage?.default_language ?? "pt-BR";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Sem retornar o resultado: em navegadores recentes scrollIntoView devolve uma Promise, não uma função de limpeza.
    end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [messages.length]);

  async function ask(q: string) {
    const text = q.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    const history = messages.slice(-4).map((m) => ({ role: m.role, content: m.content.slice(0, 1500) }));
    setMessages((cur) => [...cur, { role: "user", content: text }]);
    setQuestion("");
    const r = await callAi(workspaceId, "assistant", { question: text, history, language });
    setBusy(false);
    void refresh();
    if (r.ok) setMessages((cur) => [...cur, { role: "assistant", content: r.output.answer, suggestions: r.output.suggestions }]);
    else {
      setError(r.message);
      setMessages((cur) => cur.slice(0, -1));
      setQuestion(text);
    }
  }

  const ready = aiReady(usage);
  return (
    <div className="grid gap-4 rounded-2xl border bg-card p-4 shadow-card sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <AiUsageBadge usage={usage} />
        <div className="flex items-center gap-2">
          <label htmlFor="as-lang" className="text-xs text-muted-foreground">
            Idioma
          </label>
          <Select id="as-lang" className="h-9 w-auto" value={language} onChange={(e) => setLanguage(e.target.value as Lang)}>
            {AI_LANGUAGE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
          {messages.length > 0 && (
            <Button type="button" variant="ghost" size="sm" onClick={() => setMessages([])}>
              <Trash2 /> Limpar
            </Button>
          )}
        </div>
      </div>
      <AiUnavailable usage={usage} />

      <div className="grid max-h-[60vh] min-h-40 gap-3 overflow-y-auto" aria-live="polite" data-testid="ai-chat">
        {messages.length === 0 && (
          <div className="grid gap-2">
            <p className="text-sm text-muted-foreground">Comece com uma pergunta ou escolha uma sugestão:</p>
            <div className="flex flex-wrap gap-2">
              {STARTERS.map((s) => (
                <Button key={s} type="button" variant="outline" size="sm" className="h-auto whitespace-normal py-1.5 text-left" onClick={() => ask(s)} disabled={!ready || busy}>
                  {s}
                </Button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={m.role === "user" ? "justify-self-end rounded-2xl bg-primary-soft px-3 py-2 text-sm text-primary-on-tint sm:max-w-[80%]" : "grid gap-2 rounded-2xl border bg-background px-3 py-2 text-sm sm:max-w-[90%]"}>
            <p className="whitespace-pre-wrap break-words">{m.content}</p>
            {m.role === "assistant" && (
              <div className="flex flex-wrap gap-1.5">
                {[...new Set(m.suggestions ?? [])].map((s) => (
                  <Button key={s} type="button" size="xs" variant="outline" className="h-auto whitespace-normal py-1 text-left" onClick={() => ask(s)} disabled={!ready || busy}>
                    {s}
                  </Button>
                ))}
                <Button type="button" size="xs" variant="ghost" onClick={() => navigator.clipboard?.writeText(m.content).catch(() => undefined)}>
                  <Copy /> Copiar
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    putAiDraft(m.content);
                    router.push(`/w/${slug}/create/quick`);
                  }}
                >
                  <Sparkles /> Usar no Composer
                </Button>
              </div>
            )}
          </div>
        ))}
        {busy && (
          <p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Pensando…
          </p>
        )}
        <div ref={end} />
      </div>

      <form
        className="grid gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(question);
        }}
      >
        <Field id="as-q" label="Sua pergunta">
          <TextArea
            id="as-q"
            rows={2}
            maxLength={1000}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void ask(question);
              }
            }}
            placeholder="Ex.: revise esta ideia de post e sugira 3 variações…"
          />
        </Field>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <AiNotice />
          <Button type="submit" disabled={!ready || busy || !question.trim()} data-testid="ai-ask">
            {busy ? <Loader2 className="animate-spin" /> : <Send />} Enviar
          </Button>
        </div>
      </form>
      <AiError message={error} />
    </div>
  );
}
