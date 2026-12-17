"use client";
import { TIMEZONES } from "@/lib/timezones";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import {
  AlertTriangle,
  CalendarCheck,
  CalendarDays,
  Check,
  Clock3,
  Film,
  ImageIcon,
  Loader2,
  Newspaper,
  RefreshCw,
  Search,
  Upload,
} from "lucide-react";
import {
  composeCaption,
  extraHashtags,
  normalizeHashtags,
  resolveContent,
  SOCIAL_PLATFORM_LABELS,
  type SocialPlatform,
} from "@reelsflow/domain";
import { NetworkIcon } from "@/components/network-icon";
import { PageHeader } from "@/components/page-header";
import { ComposerFooter, ComposerModeSwitch, ComposerSection } from "@/components/composer/composer-ui";
import { PostPreview } from "@/components/post-preview";
import { AiComposerPanel } from "@/components/ai/ai-composer-panel";
import { takeAiDraft } from "@/components/ai/draft";
import type { AiNetwork } from "@reelsflow/domain";
import { CaptionField } from "@/components/caption-field";
import { Alert } from "@/components/ui/alert";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createCardAction } from "../actions";
import { Uploader } from "../../upload/uploader";
import { quickScheduleAction, type QuickResult } from "./actions";

export type QuickVideo = {
  id: string;
  name: string;
  kind: "video" | "image";
  durationMs: number | null;
  caption: string | null;
  hashtags: string[];
  fromCard: boolean;
  thumbUrl: string | null;
};
export type QuickAccount = {
  id: string;
  name: string;
  platform: string;
  username: string | null;
  avatarUrl: string | null;
  defaultCaption: string | null;
  defaultHashtags: string[];
  /** Publicações paradas até a conta ser retomada (Contas conectadas). */
  paused?: boolean;
  /** A rede pediu nova autorização: nada é publicado até reconectar. */
  needsReauth?: boolean;
};

const TITLE = "Publicação rápida";
const SUBTITLE = "Um vídeo ou imagem, um ou mais perfis, um horário. Nada vai ao ar antes do horário.";
const netLabel = (platform: string) =>
  platform === "mock" ? "Simulada" : (SOCIAL_PLATFORM_LABELS[platform as SocialPlatform] ?? platform);

/** Rótulo de conta sem ambiguidade: várias contas costumam ter o mesmo nome de exibição. */
export function accountLabel(a: {
  name: string;
  platform: string;
  username: string | null;
}) {
  const net =
    a.platform === "mock"
      ? "simulada"
      : (SOCIAL_PLATFORM_LABELS[a.platform as SocialPlatform] ?? a.platform);
  return `${a.name} · ${net}${a.username ? ` · @${a.username}` : ""}`;
}

/**
 * Publicação rápida (redesign, Fase 4): seções numeradas Conteúdo · Onde publicar · Legenda · Quando, prévia fixa
 * à direita por rede escolhida e barra de ações no rodapé. Cada perfil recebe a sua publicação (regra do servidor, inalterada).
 * A prévia do texto final usa as mesmas regras do worker (precedência + composição sem hashtag repetida).
 */

export function QuickPublish(props: {
  slug: string;
  workspaceId: string;
  maxBytes: number;
  timezone: string;
  videos: QuickVideo[];
  accounts: QuickAccount[];
  defaults: {
    media: string;
    account: string;
    date: string;
    time: string;
    today: string;
  };
  workspaceDefaults: { caption: string | null; hashtags: string[] };
  /** A Biblioteca tem mais vídeos prontos do que os carregados aqui. */
  truncated?: boolean;
  /** Agendar direto exige quem aprova conteúdo; os demais só planejam (política V4.1). */
  canSchedule?: boolean;
  /** Mostra o assistente de IA (editor ou acima). */
  canUseAi?: boolean;
  /** Edição de uma publicação existente (Calendário/Prévia do feed → Composer). */
  edit?: { jobId: string; caption: string; hashtags: string; timezone: string; accounts: string[]; planned: boolean };
}) {
  const canSchedule = props.canSchedule ?? true;
  const router = useRouter();
  const [mediaId, setMediaId] = useState(props.defaults.media);
  const [q, setQ] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | "video" | "image">("all");
  const [accountIds, setAccountIds] = useState<string[]>(props.edit?.accounts ?? (props.defaults.account ? [props.defaults.account] : []));
  const [tz, setTz] = useState(props.edit?.timezone ?? props.timezone);
  const [mode, setMode] = useState<"schedule" | "plan">("schedule");
  const [acceptBlocked, setAcceptBlocked] = useState(false);
  const toggleAccount = (id: string) =>
    setAccountIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const [date, setDate] = useState(props.defaults.date);
  const [time, setTime] = useState(props.defaults.time);
  const video = props.videos.find((v) => v.id === mediaId) ?? null;
  // a prévia usa o primeiro perfil escolhido (o texto padrão de cada conta pode variar)
  const chosen = useMemo(() => props.accounts.filter((a) => accountIds.includes(a.id)), [props.accounts, accountIds]);
  const [previewId, setPreviewId] = useState<string | null>(null);
  // a prévia (e o texto final mostrado) seguem o perfil escolhido na alternância; por padrão o primeiro marcado
  const account = chosen.find((a) => a.id === previewId) ?? chosen[0] ?? null;
  const [caption, setCaption] = useState(props.edit ? props.edit.caption : (video?.caption ?? ""));
  const [extra, setExtra] = useState(props.edit ? props.edit.hashtags : (video?.hashtags ?? []).join(" "));
  const [result, setResult] = useState<QuickResult | null>(null);
  const [pending, start] = useTransition();
  // Texto vindo da IA (painel ou "Usar no Composer" do planejamento): remonta o campo com o novo valor.
  const [captionNonce, setCaptionNonce] = useState(0);
  const applyAiText = (text: string) => {
    setCaption(text);
    setExtra("");
    setCaptionNonce((n) => n + 1);
  };
  useEffect(() => {
    // sessionStorage só existe no navegador; aplicado depois da hidratação.
    void Promise.resolve().then(() => {
      const d = takeAiDraft();
      if (d) applyAiText(d);
    });
  }, []);
  const aiNetwork = (["instagram", "facebook", "tiktok", "youtube"] as const).find((n) => n === account?.platform) as AiNetwork | undefined;

  const pickVideo = (id: string) => {
    const v = props.videos.find((x) => x.id === id);
    setMediaId(id);
    setCaption(v?.caption ?? "");
    setExtra((v?.hashtags ?? []).join(" "));
    setResult(null);
  };

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    const match = (v: QuickVideo) => (!term || v.name.toLowerCase().includes(term)) && (kindFilter === "all" || v.kind === kindFilter);
    const list = props.videos.filter(match).slice(0, 60);
    // o item escolhido fica sempre visível no topo (ex.: vindo do Card Editorial com ?media=)
    const sel = props.videos.find((v) => v.id === mediaId);
    return sel && match(sel)
      ? [sel, ...list.filter((v) => v.id !== sel.id)]
      : list;
  }, [q, kindFilter, props.videos, mediaId]);

  // Texto final exatamente como o worker vai montar: esta publicação > vídeo > conta > workspace.
  const finalText = useMemo(() => {
    if (!video) return "";
    const tags = extraHashtags(caption, normalizeHashtags(extra));
    const r = resolveContent({
      media: {
        caption: caption.trim() || video.caption,
        hashtags: tags.length ? tags : video.hashtags,
      },
      account: {
        caption: account?.defaultCaption ?? null,
        hashtags: account?.defaultHashtags ?? null,
      },
      global: {
        caption: props.workspaceDefaults.caption,
        hashtags: props.workspaceDefaults.hashtags,
      },
    });
    return composeCaption({
      caption: r.caption.value,
      hashtags: r.hashtags.value,
    }).text;
  }, [video, caption, extra, account, props.workspaceDefaults]);

  const whenLabel = useMemo(() => {
    if (!date || !time) return "";
    const [y, m, d] = date.split("-");
    return `${d}/${m}/${y} às ${time}`;
  }, [date, time]);

  const ready = Boolean(video && account && date && time);
  const submit = (m: "schedule" | "plan") =>
    start(async () => {
      setMode(m);
      setResult(
        await quickScheduleAction({
          slug: props.slug,
          mediaId,
          accountIds,
          date,
          time,
          timezone: tz,
          caption,
          hashtags: extra,
          mode: m,
          replaceJobId: props.edit?.jobId,
          acceptBlocked,
        }),
      );
      router.refresh();
    });

  const fmtDur = (ms: number | null) =>
    ms
      ? `${Math.floor(ms / 60000)}:${String(Math.round(ms / 1000) % 60).padStart(2, "0")}`
      : null;
  const [uploading, setUploading] = useState(false);
  const blocked = chosen.filter((a) => a.paused || a.needsReauth);
  const n = accountIds.length;

  const actions = (
    <>
      <Button
        type="button"
        size="lg"
        variant="outline"
        className="flex-1 rounded-xl sm:flex-none"
        disabled={!ready || pending}
        onClick={() => submit("plan")}
      >
        {pending && mode === "plan" ? <Loader2 className="animate-spin" /> : <CalendarDays />}
        {pending && mode === "plan" ? "Salvando…" : "Salvar como planejado"}
      </Button>
      {canSchedule && (
        <Button
          type="button"
          size="lg"
          className="flex-1 rounded-xl sm:flex-none"
          disabled={!ready || pending || (blocked.length > 0 && !acceptBlocked)}
          title={blocked.length > 0 && !acceptBlocked ? "Confirme o agendamento em perfil pausado ou sem autorização" : undefined}
          onClick={() => submit("schedule")}
        >
          {pending && mode === "schedule" ? <Loader2 className="animate-spin" /> : <CalendarCheck />}
          {pending && mode === "schedule"
            ? "Agendando…"
            : result && !result.ok && result.retry
              ? "Tentar de novo"
              : props.edit && !props.edit.planned
                ? "Salvar e manter agendado"
                : n > 1
                  ? `Agendar ${n} publicações`
                  : "Agendar"}
        </Button>
      )}
    </>
  );

  const header = (
    <PageHeader
      title={TITLE}
      description={SUBTITLE}
      tabs={false}
      actions={!props.edit && <ComposerModeSwitch slug={props.slug} current="quick" />}
    />
  );

  if (result?.ok) {
    return (
      <>
        {header}
        <section className="grid max-w-2xl gap-4 rounded-2xl border bg-card p-5 shadow-card sm:p-6" aria-live="polite">
          <h2 className="flex items-center gap-2 text-card-title">
            <CalendarCheck className="size-5 text-success" aria-hidden />{" "}
            {result.planned ? "Planejado" : "Agendado"}
          </h2>
          <p className="text-sm">
            <strong>{video?.name}</strong>{" "}
            {result.planned ? "foi planejado para" : "será publicado em"}{" "}
            <strong>{chosen.map(accountLabel).join(", ")}</strong> no dia{" "}
            <strong>{whenLabel}</strong> ({tz.replaceAll("_", " ")}).
            {result.planned &&
              " Nada vai para a fila até ser aprovado e agendado no Calendário."}
            {result.note === "already_scheduled" &&
              " Essa publicação já estava agendada — nada foi duplicado."}
            {result.replaced && " A versão anterior foi substituída (cancelada) — não há duplicata."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href={`/w/${props.slug}/calendar`}>Ver no Calendário</Link>
            </Button>
            <Button
              variant="outline"
              onClick={() => (setResult(null), setMediaId(""))}
            >
              Agendar outro conteúdo
            </Button>
          </div>
        </section>
      </>
    );
  }

  return (
    <>
      {header}

      {props.edit && (
        <Alert>
          Editando uma publicação {props.edit.planned ? "planejada" : "agendada"}. Ao salvar, a nova versão é gravada primeiro e a anterior é cancelada — nada é publicado em dobro.
        </Alert>
      )}
      {!canSchedule && <Alert>Seu papel pode planejar conteúdo. Um administrador aprova e agenda no Calendário.</Alert>}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_23.75rem]">
        <div className="grid min-w-0 gap-4">
          {/* 1. Conteúdo: grade da Biblioteca com busca, filtro por tipo e envio de arquivo */}
          <ComposerSection
            n={1}
            id="qp-1"
            title="Conteúdo"
            done={Boolean(video)}
            hint={
              video ? (
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate">{video.name}</span>
                  <span>· {video.kind === "image" ? "Imagem" : `Vídeo${fmtDur(video.durationMs) ? ` ${fmtDur(video.durationMs)}` : ""}`}</span>
                </span>
              ) : (
                "Escolha um item da Biblioteca"
              )
            }
          >
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-0 flex-1 basis-full sm:basis-0 sm:max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  type="search"
                  placeholder="Buscar na Biblioteca"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  aria-label="Buscar vídeo ou imagem na Biblioteca"
                  className="pl-9"
                />
              </div>
              <div className="inline-flex rounded-lg border bg-background p-0.5" role="group" aria-label="Tipo de mídia">
                {(["all", "video", "image"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={kindFilter === k}
                    onClick={() => setKindFilter(k)}
                    className={cn(
                      "h-8 rounded-md px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      kindFilter === k ? "bg-primary-soft font-medium text-primary-on-tint" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {k === "all" ? "Todos" : k === "video" ? "Vídeos" : "Imagens"}
                  </button>
                ))}
              </div>
              <span className="ml-auto hidden text-xs text-muted-foreground sm:inline">
                {props.videos.length} {props.videos.length === 1 ? "item" : "itens"} · recentes primeiro
              </span>
            </div>
            <div
              role="radiogroup"
              aria-label="Itens da Biblioteca"
              className="grid max-h-[26rem] auto-rows-max grid-cols-3 content-start gap-2 overflow-y-auto p-0.5 sm:grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))]"
            >
              <button
                type="button"
                onClick={() => setUploading((v) => !v)}
                aria-expanded={uploading}
                aria-controls="qp-upload"
                className="grid aspect-[4/5] place-items-center content-center gap-1 rounded-xl border-[1.5px] border-dashed border-border-strong bg-card p-2 text-center text-xs font-semibold text-primary-on-tint transition-colors hover:bg-primary-soft/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Upload className="size-5" aria-hidden />
                Enviar arquivo
              </button>
              {shown.map((v) => {
                const sel = mediaId === v.id;
                return (
                  <label
                    key={v.id}
                    className={cn(
                      "relative block aspect-[4/5] cursor-pointer overflow-hidden rounded-xl border-2 bg-muted transition-shadow has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                      sel ? "border-primary shadow-[0_0_0_3px_var(--primary-soft)]" : "border-transparent hover:border-border-strong",
                    )}
                  >
                    <input
                      type="radio"
                      name="media"
                      value={v.id}
                      checked={sel}
                      onChange={() => pickVideo(v.id)}
                      className="sr-only"
                      aria-label={`${v.name}${v.fromCard ? " (Card Editorial)" : ""}`}
                    />
                    {v.thumbUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- URL assinada temporária
                      <img src={v.thumbUrl} alt="" loading="lazy" className="size-full object-cover" />
                    ) : (
                      <span className="grid size-full place-items-center text-muted-foreground">
                        {v.kind === "image" ? <ImageIcon className="size-5" aria-hidden /> : <Film className="size-5" aria-hidden />}
                      </span>
                    )}
                    <span className="text-tech absolute left-1.5 top-1.5 rounded-md bg-black/55 px-1.5 text-[0.625rem] leading-4 text-white">
                      {v.kind === "image" ? "Imagem" : fmtDur(v.durationMs) ?? "Vídeo"}
                    </span>
                    {sel && (
                      <span aria-hidden className="absolute right-1.5 top-1.5 grid size-5 place-items-center rounded-full bg-primary text-primary-foreground">
                        <Check className="size-3" />
                      </span>
                    )}
                    <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/65 to-transparent px-1.5 pb-1 pt-3 text-[0.6875rem] text-white">
                      {v.fromCard ? "Card · " : ""}
                      {v.name}
                    </span>
                  </label>
                );
              })}
            </div>
            {shown.length === 0 && (
              <p className="text-sm text-muted-foreground">
                Nenhum item pronto encontrado{q || kindFilter !== "all" ? " com esse filtro" : ""}. Envie um arquivo ou ajuste a busca.
              </p>
            )}
            {props.truncated && (
              <p className="text-xs text-muted-foreground">
                Mostrando os 1.000 itens prontos mais recentes. Para um mais antigo, use a Biblioteca.
              </p>
            )}
            <div id="qp-upload" hidden={!uploading} className="grid gap-2 rounded-xl border bg-background p-3">
              <Uploader workspaceId={props.workspaceId} slug={props.slug} maxBytes={props.maxBytes} embedded />
              <p className="text-xs text-muted-foreground">
                Depois do envio, o arquivo passa por uma análise rápida e aparece na grade acima.{" "}
                <button type="button" className="inline-flex items-center gap-1 underline" onClick={() => router.refresh()}>
                  <RefreshCw className="size-3" aria-hidden /> Atualizar lista
                </button>
              </p>
            </div>
          </ComposerSection>

          {/* 2. Onde publicar */}
          <ComposerSection
            n={2}
            id="qp-3"
            title="Onde publicar"
            done={n > 0}
            hint={n ? `${n} ${n === 1 ? "perfil selecionado" : "perfis selecionados"}` : "Marque um ou mais perfis"}
          >
            <div role="group" aria-labelledby="qp-3" className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">
              {props.accounts.map((a) => (
                <label
                  key={a.id}
                  className={cn(
                    "flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border bg-card px-3 py-2.5 text-sm transition-colors hover:bg-accent has-[:checked]:border-primary has-[:checked]:bg-primary-soft/50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                    a.platform === "mock" && "opacity-80",
                  )}
                >
                  <input
                    type="checkbox"
                    name="account"
                    value={a.id}
                    checked={accountIds.includes(a.id)}
                    onChange={() => toggleAccount(a.id)}
                    className="sr-only"
                    aria-label={accountLabel(a)}
                  />
                  <NetworkIcon platform={a.platform} className="size-6 shrink-0" decorative />
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate font-medium">{a.name}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {a.platform === "mock"
                        ? "Simulada · não publica de verdade"
                        : a.username
                          ? `@${a.username}`
                          : netLabel(a.platform)}
                      {a.needsReauth ? " · reconectar" : a.paused ? " · pausada" : ""}
                    </span>
                  </span>
                  <span
                    aria-hidden
                    className={cn(
                      "grid size-[1.125rem] shrink-0 place-items-center rounded-[5px] border-[1.5px]",
                      accountIds.includes(a.id) ? "border-primary bg-primary text-primary-foreground" : "border-border-strong",
                    )}
                  >
                    {accountIds.includes(a.id) && <Check className="size-3" />}
                  </span>
                </label>
              ))}
            </div>
            {blocked.length > 0 && (
              <p className="flex flex-wrap items-center gap-1.5 text-sm text-warning">
                <AlertTriangle className="size-4 shrink-0" aria-hidden />
                {blocked.length === 1 ? "1 perfil escolhido está" : `${blocked.length} perfis escolhidos estão`} pausado
                {blocked.length === 1 ? "" : "s"} ou sem autorização. A publicação fica parada até a conta ser retomada.
                <Link href={`/w/${props.slug}/accounts`} className="font-semibold text-primary-on-tint underline-offset-2 hover:underline">
                  Ver contas
                </Link>
                <label className="flex basis-full items-center gap-2 text-foreground">
                  <input type="checkbox" data-testid="accept-blocked" className="size-4 accent-primary" checked={acceptBlocked} onChange={(e) => setAcceptBlocked(e.target.checked)} />
                  Agendar mesmo assim (fica parada até a conta voltar)
                </label>
              </p>
            )}
          </ComposerSection>

          {/* 3. Legenda */}
          <ComposerSection n={3} id="qp-2" title="Legenda" done={Boolean(video && finalText)} hint="Hashtags no próprio texto">
            {props.canUseAi && <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">Sem ideia? Gere, melhore, adapte ou analise o texto com IA.</span>
              <AiComposerPanel workspaceId={props.workspaceId} caption={caption} network={aiNetwork} onApply={applyAiText} />
            </div>}
            <CaptionField
              key={`${mediaId}-${captionNonce}`}
              caption={caption}
              hashtags={normalizeHashtags(extra)}
              label="Texto da publicação"
              onChange={(c, x) => (setCaption(c), setExtra(x))}
            />
            {video && !video.fromCard && (
              <form action={createCardAction} className="flex flex-wrap items-center gap-2 border-t pt-4 text-sm">
                <input type="hidden" name="slug" value={props.slug} />
                <input type="hidden" name="media" value={video.id} />
                <Button type="submit" variant="outline" size="sm">
                  <Newspaper /> Aplicar Card Editorial (opcional)
                </Button>
                <span className="text-xs text-muted-foreground">Abre o editor com este conteúdo; ao terminar, “Agendar” volta para cá.</span>
              </form>
            )}
          </ComposerSection>

          {/* 4. Quando */}
          <ComposerSection n={4} id="qp-4" title="Quando" done={Boolean(date && time)} hint="Mínimo 10 minutos a partir de agora">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1.3fr)]">
              <div className="grid gap-1.5">
                <Label htmlFor="qp-date" className="flex items-center gap-1.5">
                  <CalendarDays className="size-4 text-muted-foreground" aria-hidden /> Data
                </Label>
                <Input id="qp-date" type="date" min={props.defaults.today} value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="qp-time" className="flex items-center gap-1.5">
                  <Clock3 className="size-4 text-muted-foreground" aria-hidden /> Horário
                </Label>
                <Input id="qp-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="qp-tz">Fuso desta publicação</Label>
                <select
                  id="qp-tz"
                  value={tz}
                  onChange={(e) => setTz(e.target.value)}
                  className="h-9 min-w-0 rounded-md border border-input bg-background px-2 text-sm"
                >
                  {[...new Set([props.timezone, ...TIMEZONES])].map((z) => (
                    <option key={z} value={z}>
                      {z.replaceAll("_", " ")}
                      {z === props.timezone ? " (padrão do workspace)" : ""}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </ComposerSection>
        </div>

        {/* Prévia fixa ao rolar (desktop) */}
        <aside id="previa" aria-labelledby="qp-prev" className="grid min-w-0 gap-3 rounded-2xl border bg-card p-4 shadow-card lg:sticky lg:top-[4.75rem]">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="qp-prev" className="text-[0.9375rem] font-semibold">
              Prévia
            </h2>
            {chosen.length > 1 ? (
              <div className="ml-auto flex flex-wrap gap-1" role="group" aria-label="Prévia por perfil">
                {chosen.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    aria-pressed={account?.id === a.id}
                    onClick={() => setPreviewId(a.id)}
                    title={accountLabel(a)}
                    className={cn(
                      "inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      account?.id === a.id ? "border-primary bg-primary-soft font-medium text-primary-on-tint" : "text-muted-foreground hover:bg-accent",
                    )}
                  >
                    <NetworkIcon platform={a.platform} className="size-3.5" decorative />
                    {netLabel(a.platform)}
                  </button>
                ))}
              </div>
            ) : account ? (
              <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <NetworkIcon platform={account.platform} className="size-3.5" decorative />
                {netLabel(account.platform)}
              </span>
            ) : null}
          </div>
          <PostPreview
            account={account}
            caption={video ? finalText : caption}
            thumbUrl={video?.thumbUrl ?? null}
            durationMs={video?.durationMs}
            className="mx-auto w-full max-w-[15rem]"
          />
          <p className="text-center text-xs text-muted-foreground">Prévia aproximada; cada rede pode cortar o texto e a imagem de outro jeito.</p>
          <div className="grid gap-1.5 border-t pt-3">
            <p className="text-sm font-medium">Texto que será publicado{chosen.length > 1 && account ? ` · ${netLabel(account.platform)}` : ""}</p>
            {ready ? (
              <p className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg bg-muted p-2 text-xs" data-testid="final-text">
                {finalText || "— (sem legenda)"}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">Escolha o conteúdo, os perfis, a data e o horário.</p>
            )}
          </div>
        </aside>
      </div>

      {result && !result.ok && (
        <Alert variant="destructive" role="alert">
          {result.message}
        </Alert>
      )}

      <ComposerFooter
        checks={[
          { label: "Conteúdo", ok: Boolean(video) },
          { label: n > 1 ? `${n} perfis` : n === 1 ? "1 perfil" : "Perfis", ok: n > 0 },
          { label: "Legenda", ok: Boolean(video && finalText) },
          { label: date && time ? whenLabel : "Data e hora", ok: Boolean(date && time) },
        ]}
      >
        {actions}
      </ComposerFooter>
    </>
  );
}
