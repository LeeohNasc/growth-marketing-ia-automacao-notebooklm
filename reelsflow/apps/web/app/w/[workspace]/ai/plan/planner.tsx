"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarRange, Copy, Loader2, RefreshCw, Send } from "lucide-react";
import type { AiNetwork, AiOutput } from "@reelsflow/domain";
import { Button } from "@/components/ui/button";
import { AI_LANGUAGE_OPTIONS, AI_NETWORK_OPTIONS, callAi, useAiUsage } from "@/components/ai/client";
import { AiError, AiNotice, AiUnavailable, AiUsageBadge, Field, Select, TextInput, aiReady } from "@/components/ai/ai-ui";
import { putAiDraft } from "@/components/ai/draft";

type Lang = "pt-BR" | "en" | "es";
const FORMAT_TEXT: Record<string, string> = {
  reels: "Reels",
  carrossel: "Carrossel",
  imagem: "Imagem",
  story: "Story",
  video_curto: "Vídeo curto",
  video_longo: "Vídeo longo",
  texto: "Texto",
};

/**
 * Planejamento sugerido pela IA. Fica só na tela: cada item pode ser copiado ou levado ao Composer, onde a pessoa
 * escolhe mídia, perfil e horário e confirma. Nenhuma publicação ou agendamento é criado aqui.
 */
export function AiPlanner({ workspaceId, slug }: { workspaceId: string; slug: string }) {
  const router = useRouter();
  const { usage, refresh } = useAiUsage(workspaceId);
  const [days, setDays] = useState<7 | 15 | 30>(7);
  const [theme, setTheme] = useState("");
  const [goal, setGoal] = useState("");
  const [audience, setAudience] = useState("");
  const [networks, setNetworks] = useState<AiNetwork[]>(["instagram"]);
  const [postsPerWeek, setPostsPerWeek] = useState(3);
  const [languageChoice, setLanguage] = useState<Lang | null>(null);
  const language: Lang = languageChoice ?? usage?.default_language ?? "pt-BR";
  const [items, setItems] = useState<AiOutput<"plan">["items"]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function generate(regenerate: boolean) {
    setBusy(true);
    setError(null);
    const r = await callAi(workspaceId, "plan", { days, theme, goal, audience, networks, postsPerWeek, language }, regenerate);
    setBusy(false);
    void refresh();
    if (r.ok) setItems(r.output.items);
    else setError(r.message);
  }
  const ready = aiReady(usage);
  const full = (it: (typeof items)[number]) => `${it.caption}${it.cta && !it.caption.includes(it.cta) ? `\n\n${it.cta}` : ""}`;

  return (
    <div className="grid gap-5">
      <form
        className="grid gap-4 rounded-2xl border bg-card p-4 shadow-card sm:p-5"
        onSubmit={(e) => {
          e.preventDefault();
          void generate(false);
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <AiUsageBadge usage={usage} />
        </div>
        <AiUnavailable usage={usage} />
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">Período</legend>
          <div className="inline-flex w-fit rounded-xl border bg-card p-1">
            {([7, 15, 30] as const).map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={days === d}
                onClick={() => setDays(d)}
                className={`h-9 rounded-lg px-4 text-sm font-medium ${days === d ? "bg-primary-soft text-primary-on-tint" : "text-muted-foreground hover:bg-accent"}`}
              >
                {d} dias
              </button>
            ))}
          </div>
        </fieldset>
        <Field id="pl-theme" label="Tema ou negócio">
          <TextInput id="pl-theme" required maxLength={300} value={theme} onChange={(e) => setTheme(e.target.value)} placeholder="Ex.: padaria artesanal com entrega no bairro" />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="pl-goal" label="Objetivo">
            <TextInput id="pl-goal" maxLength={200} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Ex.: mais pedidos pelo WhatsApp" />
          </Field>
          <Field id="pl-aud" label="Público-alvo">
            <TextInput id="pl-aud" maxLength={200} value={audience} onChange={(e) => setAudience(e.target.value)} />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <fieldset className="grid gap-2 sm:col-span-2">
            <legend className="mb-1 text-sm font-medium">Redes</legend>
            <div className="flex flex-wrap gap-3">
              {AI_NETWORK_OPTIONS.map((o) => (
                <label key={o.value} className="inline-flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={networks.includes(o.value)}
                    onChange={(e) => setNetworks((cur) => (e.target.checked ? [...cur, o.value] : cur.filter((x) => x !== o.value)))}
                  />
                  {o.label}
                </label>
              ))}
            </div>
          </fieldset>
          <Field id="pl-ppw" label="Posts por semana">
            <Select id="pl-ppw" value={postsPerWeek} onChange={(e) => setPostsPerWeek(Number(e.target.value))}>
              {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field id="pl-lang" label="Idioma">
          <Select id="pl-lang" className="sm:w-64" value={language} onChange={(e) => setLanguage(e.target.value as Lang)}>
            {AI_LANGUAGE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!ready || busy || !theme.trim() || networks.length === 0} data-testid="ai-plan">
            {busy ? <Loader2 className="animate-spin" /> : <CalendarRange />} Gerar planejamento
          </Button>
          {items.length > 0 && (
            <Button type="button" variant="outline" onClick={() => generate(true)} disabled={!ready || busy}>
              <RefreshCw /> Gerar de novo
            </Button>
          )}
        </div>
        {busy && <p className="text-xs text-muted-foreground">Planejamentos maiores podem levar até um minuto.</p>}
        <AiError message={error} />
        <AiNotice />
      </form>

      {items.length > 0 && (
        <ol className="grid gap-3" data-testid="ai-plan-items">
          {items.map((it, i) => (
            <li key={`${it.day}-${i}`} className="grid gap-2 rounded-2xl border bg-card p-4 shadow-card">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="rounded-full bg-primary-soft px-2.5 py-0.5 font-semibold text-primary-on-tint">Dia {it.day}</span>
                <span className="font-medium">{AI_NETWORK_OPTIONS.find((o) => o.value === it.network)?.label}</span>
                <span className="text-muted-foreground">· {FORMAT_TEXT[it.format] ?? it.format}</span>
              </div>
              <p className="font-medium">{it.theme}</p>
              <p className="text-sm text-muted-foreground">Objetivo: {it.goal}</p>
              <p className="whitespace-pre-wrap break-words text-sm">{it.caption}</p>
              {it.cta && <p className="text-sm"><span className="font-medium">Chamada:</span> {it.cta}</p>}
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="xs" variant="ghost" onClick={() => navigator.clipboard?.writeText(full(it)).catch(() => undefined)}>
                  <Copy /> Copiar
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    putAiDraft(full(it));
                    router.push(`/w/${slug}/create/quick`);
                  }}
                >
                  <Send /> Usar no Composer
                </Button>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
