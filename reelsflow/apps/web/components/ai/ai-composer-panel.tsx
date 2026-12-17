"use client";
import { useState } from "react";
import { Check, Copy, Hash, Loader2, RefreshCw, Shuffle, Sparkles, Wand2 } from "lucide-react";
import type { AiNetwork, AiOutput } from "@reelsflow/domain";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AI_LANGUAGE_OPTIONS, AI_NETWORK_OPTIONS, AI_TONE_OPTIONS, callAi, useAiUsage } from "./client";
import { AiError, AiNotice, AiUnavailable, AiUsageBadge, Field, Select, TextArea, TextInput, aiReady } from "./ai-ui";

type Lang = "pt-BR" | "en" | "es";
const RATING_TEXT = { forte: "Forte", adequado: "Adequado", fraco: "Precisa melhorar" } as const;
const CRITERION_TEXT = { clareza: "Clareza", objetivo: "Objetivo", tom: "Tom", cta: "Chamada para ação", adequacao: "Adequação à rede" } as const;

/**
 * Painel de IA do Composer. Tudo o que a IA devolve aparece num campo EDITÁVEL; só vai para a legenda quando a pessoa
 * clica em "Aplicar ao Composer". Nada é publicado nem agendado daqui.
 */
export function AiComposerPanel({
  workspaceId,
  caption,
  network: initialNetwork,
  onApply,
}: {
  workspaceId: string;
  /** Texto atual da legenda no Composer (usado por Hashtags, Adaptar e Analisar). */
  caption: string;
  network?: AiNetwork;
  onApply: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { usage, refresh } = useAiUsage(workspaceId);
  const ready = aiReady(usage);
  const [networkChoice, setNetwork] = useState<AiNetwork | null>(null);
  const network: AiNetwork = networkChoice ?? initialNetwork ?? "instagram";
  const [languageChoice, setLanguage] = useState<Lang | null>(null);
  const language: Lang = languageChoice ?? usage?.default_language ?? "pt-BR";

  // Legenda
  const [topic, setTopic] = useState("");
  const [goal, setGoal] = useState("");
  const [audience, setAudience] = useState("");
  const [tone, setTone] = useState<(typeof AI_TONE_OPTIONS)[number]["value"]>("profissional");
  const [details, setDetails] = useState("");
  const [draft, setDraft] = useState("");
  // Hashtags / adaptar / analisar
  const [tags, setTags] = useState("");
  const [targets, setTargets] = useState<AiNetwork[]>(["instagram", "tiktok"]);
  const [versions, setVersions] = useState<AiOutput<"adapt">["versions"]>([]);
  const [analysis, setAnalysis] = useState<AiOutput<"analyze"> | null>(null);

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const source = draft.trim() || caption.trim();

  async function run<T>(label: string, fn: () => Promise<{ ok: true; output: T } | { ok: false; message: string }>, onOk: (o: T) => void) {
    setBusy(label);
    setError(null);
    const r = await fn();
    setBusy(null);
    if (r.ok) onOk(r.output);
    else setError(r.message);
    void refresh();
  }

  const captionInput = { topic, goal, network, audience, tone, language, details };
  const generate = (regenerate: boolean) =>
    run("caption", () => callAi(workspaceId, "caption", captionInput, regenerate), (o) =>
      setDraft(`${o.caption}${o.hashtags.length ? `\n\n${o.hashtags.join(" ")}` : ""}`),
    );
  const rewrite = (action: "shorten" | "expand" | "improve" | "persuasive") =>
    run(action, () => callAi(workspaceId, "rewrite", { text: source, action, network, language }), (o) => setDraft(o.text));

  const apply = (text: string) => {
    onApply(text);
    setOpen(false);
  };
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("Não foi possível copiar. Selecione o texto e copie manualmente.");
    }
  };

  const disabled = !ready || busy !== null;
  const spin = (k: string) => (busy === k ? <Loader2 className="animate-spin" aria-hidden /> : null);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button type="button" variant="outline" size="sm" data-testid="ai-open">
          <Sparkles /> Criar com IA
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="max-w-xl overflow-y-auto" aria-describedby={undefined}>
        <div className="grid gap-4 p-4 pt-5 sm:p-6">
          <div className="grid gap-1 pr-8">
            <SheetTitle className="flex items-center gap-2 text-lg font-semibold">
              <Sparkles className="size-5 text-primary" aria-hidden /> Assistente de IA
            </SheetTitle>
            <AiUsageBadge usage={usage} />
          </div>
          <AiUnavailable usage={usage} />

          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="ai-network" label="Rede social">
              <Select id="ai-network" value={network} onChange={(e) => setNetwork(e.target.value as AiNetwork)}>
                {AI_NETWORK_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="ai-lang" label="Idioma da resposta">
              <Select id="ai-lang" value={language} onChange={(e) => setLanguage(e.target.value as Lang)}>
                {AI_LANGUAGE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Tabs defaultValue="caption" onValueChange={() => setError(null)}>
            <TabsList className="w-full overflow-x-auto">
              <TabsTrigger value="caption">Legenda</TabsTrigger>
              <TabsTrigger value="hashtags">Hashtags</TabsTrigger>
              <TabsTrigger value="adapt">Adaptar</TabsTrigger>
              <TabsTrigger value="analyze">Analisar</TabsTrigger>
            </TabsList>

            <TabsContent value="caption" className="grid gap-3 pt-3">
              <Field id="ai-topic" label="Tema">
                <TextInput id="ai-topic" value={topic} maxLength={300} onChange={(e) => setTopic(e.target.value)} placeholder="Ex.: lançamento do novo cardápio de verão" />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field id="ai-goal" label="Objetivo">
                  <TextInput id="ai-goal" value={goal} maxLength={200} onChange={(e) => setGoal(e.target.value)} placeholder="Ex.: reservas no fim de semana" />
                </Field>
                <Field id="ai-audience" label="Público-alvo">
                  <TextInput id="ai-audience" value={audience} maxLength={200} onChange={(e) => setAudience(e.target.value)} placeholder="Ex.: famílias do bairro" />
                </Field>
              </div>
              <Field id="ai-tone" label="Tom de voz">
                <Select id="ai-tone" value={tone} onChange={(e) => setTone(e.target.value as typeof tone)}>
                  {AI_TONE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field id="ai-details" label="Informações adicionais (opcional)">
                <TextArea id="ai-details" rows={2} maxLength={600} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="Preço, endereço, data — só o que for verdade." />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => generate(false)} disabled={disabled || !topic.trim()} data-testid="ai-generate">
                  {spin("caption") ?? <Sparkles />} Gerar
                </Button>
                {draft && (
                  <Button type="button" variant="outline" onClick={() => generate(true)} disabled={disabled || !topic.trim()}>
                    <RefreshCw /> Gerar de novo
                  </Button>
                )}
              </div>
              <ResultBox
                id="ai-draft"
                label="Resultado (editável)"
                value={draft}
                onChange={setDraft}
                busy={busy}
                actions={
                  <>
                    <Button type="button" size="xs" variant="outline" onClick={() => rewrite("shorten")} disabled={disabled || !source}>
                      {spin("shorten")}Encurtar
                    </Button>
                    <Button type="button" size="xs" variant="outline" onClick={() => rewrite("expand")} disabled={disabled || !source}>
                      {spin("expand")}Expandir
                    </Button>
                    <Button type="button" size="xs" variant="outline" onClick={() => rewrite("improve")} disabled={disabled || !source}>
                      {spin("improve") ?? <Wand2 />}Melhorar
                    </Button>
                    <Button type="button" size="xs" variant="outline" onClick={() => rewrite("persuasive")} disabled={disabled || !source}>
                      {spin("persuasive")}Mais persuasivo
                    </Button>
                  </>
                }
                onCopy={() => copy(draft)}
                copied={copied}
                onApply={() => apply(draft)}
              />
            </TabsContent>

            <TabsContent value="hashtags" className="grid gap-3 pt-3">
              <p className="text-sm text-muted-foreground">Usa o texto do resultado ou, se vazio, a legenda atual do Composer.</p>
              <Button
                type="button"
                className="justify-self-start"
                onClick={() => run("hashtags", () => callAi(workspaceId, "hashtags", { text: source, network, language, count: 8 }), (o) => setTags(o.hashtags.join(" ")))}
                disabled={disabled || !source}
                data-testid="ai-hashtags"
              >
                {spin("hashtags") ?? <Hash />} Sugerir hashtags
              </Button>
              <Field id="ai-tags" label="Hashtags sugeridas (editáveis)" hint="Sem promessa de alcance: são sugestões de relevância para o conteúdo.">
                <TextArea id="ai-tags" rows={3} value={tags} onChange={(e) => setTags(e.target.value)} />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => copy(tags)} disabled={!tags.trim()}>
                  {copied ? <Check /> : <Copy />} Copiar
                </Button>
                <Button type="button" size="sm" onClick={() => apply(`${(caption || draft).trim()}\n\n${tags.trim()}`.trim())} disabled={!tags.trim()}>
                  Adicionar à legenda
                </Button>
              </div>
            </TabsContent>

            <TabsContent value="adapt" className="grid gap-3 pt-3">
              <fieldset className="grid gap-2">
                <legend className="mb-1 text-sm font-medium">Adaptar para</legend>
                <div className="flex flex-wrap gap-3">
                  {AI_NETWORK_OPTIONS.map((o) => (
                    <label key={o.value} className="inline-flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={targets.includes(o.value)}
                        onChange={(e) => setTargets((cur) => (e.target.checked ? [...cur, o.value] : cur.filter((x) => x !== o.value)))}
                      />
                      {o.label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <Button
                type="button"
                className="justify-self-start"
                onClick={() => run("adapt", () => callAi(workspaceId, "adapt", { text: source, networks: targets, language }), (o) => setVersions(o.versions))}
                disabled={disabled || !source || targets.length === 0}
                data-testid="ai-adapt"
              >
                {spin("adapt") ?? <Shuffle />} Adaptar texto
              </Button>
              {versions.map((v, i) => (
                <ResultBox
                  key={v.network}
                  id={`ai-v-${v.network}`}
                  label={`${AI_NETWORK_OPTIONS.find((o) => o.value === v.network)?.label ?? v.network}${v.notes ? ` — ${v.notes}` : ""}`}
                  value={v.text}
                  onChange={(t) => setVersions((cur) => cur.map((x, j) => (j === i ? { ...x, text: t } : x)))}
                  busy={null}
                  onCopy={() => copy(v.text)}
                  copied={false}
                  onApply={() => apply(v.text)}
                />
              ))}
            </TabsContent>

            <TabsContent value="analyze" className="grid gap-3 pt-3">
              <p className="text-sm text-muted-foreground">
                Revisão editorial antes de agendar: clareza, objetivo, tom, chamada para ação e adequação à rede. Não é previsão de desempenho, e não usa o
                histórico de resultados do workspace.
              </p>
              <Button
                type="button"
                className="justify-self-start"
                onClick={() => run("analyze", () => callAi(workspaceId, "analyze", { text: source, network, language }), setAnalysis)}
                disabled={disabled || !source}
                data-testid="ai-analyze"
              >
                {spin("analyze") ?? <Wand2 />} Analisar texto
              </Button>
              {analysis && (
                <div className="grid gap-3" data-testid="ai-analysis">
                  <ul className="grid gap-2">
                    {analysis.criteria.map((c) => (
                      <li key={c.criterion} className="rounded-lg border bg-card px-3 py-2 text-sm">
                        <span className="font-medium">{CRITERION_TEXT[c.criterion]}:</span>{" "}
                        <span className={c.rating === "fraco" ? "text-warning" : c.rating === "forte" ? "text-success" : ""}>{RATING_TEXT[c.rating]}</span>
                        <p className="text-muted-foreground">{c.comment}</p>
                      </li>
                    ))}
                  </ul>
                  {analysis.improvements.length > 0 && (
                    <div>
                      <p className="text-sm font-medium">Melhorias sugeridas</p>
                      <ul className="list-disc pl-5 text-sm text-muted-foreground">
                        {analysis.improvements.map((m, i) => (
                          <li key={i}>{m}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {analysis.improvedVersion && (
                    <ResultBox
                      id="ai-improved"
                      label="Versão melhorada (editável)"
                      value={analysis.improvedVersion}
                      onChange={(t) => setAnalysis({ ...analysis, improvedVersion: t })}
                      busy={null}
                      onCopy={() => copy(analysis.improvedVersion)}
                      copied={false}
                      onApply={() => apply(analysis.improvedVersion)}
                    />
                  )}
                </div>
              )}
            </TabsContent>
          </Tabs>

          <AiError message={error} />
          <AiNotice />
        </div>
      </SheetContent>
    </Sheet>
  );
}

function ResultBox(props: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  busy: string | null;
  actions?: React.ReactNode;
  onCopy: () => void;
  copied: boolean;
  onApply: () => void;
}) {
  if (!props.value && !props.busy) return null;
  return (
    <div className="grid gap-2 rounded-xl border bg-muted/30 p-3">
      <Field id={props.id} label={props.label} hint={`${props.value.length}/2200`}>
        <TextArea id={props.id} rows={7} maxLength={2200} value={props.value} onChange={(e) => props.onChange(e.target.value)} aria-busy={Boolean(props.busy)} />
      </Field>
      <div className="flex flex-wrap gap-2">
        {props.actions}
        <Button type="button" size="xs" variant="ghost" onClick={props.onCopy} disabled={!props.value}>
          {props.copied ? <Check /> : <Copy />} {props.copied ? "Copiado" : "Copiar"}
        </Button>
        <Button type="button" size="xs" onClick={props.onApply} disabled={!props.value.trim()} data-testid={`${props.id}-apply`}>
          Aplicar ao Composer
        </Button>
      </div>
    </div>
  );
}
