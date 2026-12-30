"use client";
import { useEffect, useState, useTransition } from "react";
import { usePathname } from "next/navigation";
import { Star, X } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect, Textarea } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

/** Abre a avaliação: `detail` = "rating" (padrão) ou "nps". */
export const OPEN_RATING_EVENT = "zellon:rating";
const CATEGORIES = ["facilidade", "design", "editor", "legendas", "ia", "agendamento", "publicacao", "conexao", "desempenho", "armazenamento", "preco", "sugestao", "erro", "outros"] as const;
type Mode = "rating" | "nps";
type Source = "manual" | "prompt";

/**
 * Avaliação nativa (tabelas product_ratings e nps_responses; RLS: cada usuário só vê o que enviou).
 * Nunca obrigatória; textos são guardados como texto puro e exibidos escapados.
 */
export function ProductRating({ workspaceId }: { workspaceId: string }) {
  const { t } = useI18n();
  const f = t.rating;
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("rating");
  const [source, setSource] = useState<Source>("manual");
  const [stars, setStars] = useState(0);
  const [score, setScore] = useState<number | null>(null);
  const [category, setCategory] = useState("");
  const [texts, setTexts] = useState({ liked: "", improve: "", problem: "", wish: "", comment: "" });
  const [state, setState] = useState<"idle" | "sent" | "limited" | "duplicate" | "fail">("idle");
  const [pending, start] = useTransition();

  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ mode?: Mode; source?: Source } | undefined>).detail;
      setMode(d?.mode === "nps" ? "nps" : "rating");
      setSource(d?.source === "prompt" ? "prompt" : "manual");
      setState("idle");
      setOpen(true);
    };
    window.addEventListener(OPEN_RATING_EVENT, on);
    return () => window.removeEventListener(OPEN_RATING_EVENT, on);
  }, []);

  const reset = () => {
    setStars(0);
    setScore(null);
    setCategory("");
    setTexts({ liked: "", improve: "", problem: "", wish: "", comment: "" });
  };
  const send = () =>
    start(async () => {
      const db = createClient();
      const clip = (s: string) => s.trim().slice(0, 1000) || null;
      const { error } =
        mode === "nps"
          ? await db.from("nps_responses" as never).insert({ workspace_id: workspaceId, score, comment: clip(texts.comment) } as never)
          : await db.from("product_ratings" as never).insert({
              workspace_id: workspaceId,
              stars,
              category: category || null,
              liked: clip(texts.liked),
              improve: clip(texts.improve),
              problem: clip(texts.problem),
              wish: clip(texts.wish),
              source,
            } as never);
      if (!error) {
        setState("sent");
        reset();
      } else setState(error.code === "54000" ? "limited" : error.code === "23505" ? "duplicate" : "fail");
    });

  const text = (k: keyof typeof texts, label: string) => (
    <label className="grid gap-1 text-xs text-muted-foreground">
      {label}
      <Textarea className="min-h-16" maxLength={1000} value={texts[k]} onChange={(e) => setTexts((s) => ({ ...s, [k]: e.target.value }))} />
    </label>
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{mode === "nps" ? f.npsTitle : f.title}</DialogTitle>
          <DialogDescription>{f.privacy}</DialogDescription>
        </DialogHeader>
        {state === "sent" ? (
          <p className="text-sm" role="status" data-testid="rating-sent">
            {f.sent}
          </p>
        ) : mode === "nps" ? (
          <div className="grid gap-3 text-sm">
            <div role="radiogroup" aria-label={f.npsTitle} className="grid grid-cols-11 gap-1">
              {Array.from({ length: 11 }, (_, i) => (
                <button
                  key={i}
                  type="button"
                  role="radio"
                  aria-checked={score === i}
                  onClick={() => setScore(i)}
                  className={cn("h-9 rounded-md border text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring", score === i ? "border-primary bg-primary text-primary-foreground" : "hover:bg-secondary")}
                >
                  {i}
                </button>
              ))}
            </div>
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>{f.npsLow}</span>
              <span>{f.npsHigh}</span>
            </div>
            {text("comment", f.npsComment)}
          </div>
        ) : (
          <div className="grid gap-3 text-sm">
            <div role="radiogroup" aria-label={f.title} className="flex items-center gap-1">
              {[1, 2, 3, 4, 5].map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={stars === s}
                  aria-label={`${s} — ${f.stars[s - 1]}`}
                  onClick={() => setStars(s)}
                  className="rounded-md p-1 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  data-testid={`rating-star-${s}`}
                >
                  <Star className={cn("size-7", s <= stars ? "fill-warning text-warning" : "text-muted-foreground")} aria-hidden />
                </button>
              ))}
              <span className="ml-2 text-sm text-muted-foreground" aria-live="polite">
                {stars ? f.stars[stars - 1] : ""}
              </span>
            </div>
            <label className="grid gap-1 text-xs text-muted-foreground">
              {f.category}
              <NativeSelect value={category} onChange={(e) => setCategory(CATEGORIES.find((c) => c === e.target.value) ?? "")}>
                <option value="">{f.none}</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {f.categories[c]}
                  </option>
                ))}
              </NativeSelect>
            </label>
            {text("liked", f.liked)}
            {text("improve", f.improve)}
            {text("problem", f.problem)}
            {text("wish", f.wish)}
          </div>
        )}
        {(state === "limited" || state === "duplicate" || state === "fail") && (
          <p className="text-sm text-destructive" role="alert">
            {state === "limited" ? (mode === "nps" ? f.npsLimited : f.limited) : state === "duplicate" ? f.duplicate : f.fail}
          </p>
        )}
        <DialogFooter>
          {state !== "sent" && (
            <Button disabled={pending || (mode === "nps" ? score === null : stars === 0)} onClick={send} data-testid="rating-send">
              {f.send}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Telas em que o convite nunca aparece (edição, exportação, publicação e configuração de contas). */
const BUSY = /\/(create|studio|editor|editorial|split|export|quick|publish|accounts|billing)(\/|$)/;

/**
 * Convite ocasional e discreto (não modal): o banco decide se é a hora (uso real, intervalo de 14 dias, adiamentos).
 * Aparece só fora das telas de trabalho e some sozinho se o usuário entrar numa delas.
 */
export function FeedbackPrompt() {
  const { t } = useI18n();
  const f = t.rating;
  const path = usePathname();
  const [kind, setKind] = useState<Mode | null>(null);
  const busy = BUSY.test(path);

  useEffect(() => {
    if (busy || kind) return;
    let alive = true;
    const timer = setTimeout(async () => {
      const db = createClient();
      const { data } = await db.rpc("feedback_prompt_due");
      const k = data === "rating" || data === "nps" ? (data as Mode) : null;
      if (!alive || !k) return;
      setKind(k);
      void db.rpc("feedback_prompt_mark", { p_kind: k, p_action: "shown" });
    }, 20_000);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [busy, kind]);

  if (!kind || busy) return null;
  const mark = (action: "snooze" | "dismiss") => {
    void createClient().rpc("feedback_prompt_mark", { p_kind: kind, p_action: action });
    setKind(null);
  };
  return (
    <div role="dialog" aria-label={kind === "nps" ? f.promptNps : f.promptRating} className="fixed bottom-4 right-4 z-40 w-[min(22rem,calc(100vw-2rem))] rounded-xl border bg-card p-4 shadow-lg" data-testid="feedback-prompt">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium">{kind === "nps" ? f.promptNps : f.promptRating}</p>
        <button type="button" aria-label={f.close} onClick={() => mark("snooze")} className="rounded p-0.5 text-muted-foreground hover:text-foreground">
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          size="sm"
          onClick={() => {
            window.dispatchEvent(new CustomEvent(OPEN_RATING_EVENT, { detail: { mode: kind, source: "prompt" } }));
            setKind(null);
          }}
        >
          {f.promptGo}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => mark("snooze")}>
          {f.promptLater}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => mark("dismiss")}>
          {f.promptNo}
        </Button>
      </div>
    </div>
  );
}
