"use client";
import { TIMEZONES } from "@/lib/timezones";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useEffect, useMemo, useState, useTransition } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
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
  formatDuration,
  formatBytes,
} from "@reelsflow/domain";
import type { StorageCapacity } from "@/lib/limits";
import { StorageMeter } from "@/components/media/storage-meter";
import { NetworkIcon } from "@/components/network-icon";
import { PageHeader } from "@/components/page-header";
import { ComposerFooter, ComposerModeSwitch, Stepper } from "@/components/composer/composer-ui";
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
  sizeBytes?: number | null;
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
  storage?: StorageCapacity | null;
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
  const blocked = chosen.filter((a) => a.paused || a.needsReauth);
  const n = accountIds.length;
  const isBlocked = (a: QuickAccount) => Boolean(a.paused || a.needsReauth);

  // Etapas: Conteúdo · Destinos · Legenda · Horário e revisão. Só organização visual: o servidor revalida tudo.
  const STEPS = ["Conteúdo", "Destinos", "Legenda", "Horário e revisão"] as const;
  const [step, setStep] = useState(props.edit ? 3 : props.defaults.media ? 1 : 0);
  const [stepError, setStepError] = useState<string | null>(null);
  const stepOk = [Boolean(video), n > 0 && (blocked.length === 0 || acceptBlocked), Boolean(video), Boolean(date && time)];
  const stepMsg = ["Escolha um vídeo ou imagem para continuar.", n === 0 ? "Marque pelo menos um perfil." : "Remova o perfil pausado ou confirme o agendamento mesmo assim.", "", "Escolha a data e o horário."];
  // etapa mais avançada já aberta: só ela e as anteriores aparecem como concluídas
  const [maxStep, setMaxStep] = useState(props.edit ? 3 : props.defaults.media ? 1 : 0);
  const reached = (i: number) => i <= step || stepOk.slice(0, i).every(Boolean);
  const go = (i: number) => {
    setStepError(null);
    setStep(i);
    setMaxStep((m) => Math.max(m, i));
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const next = () => {
    if (!stepOk[step]) return setStepError(stepMsg[step] || null);
    go(Math.min(step + 1, STEPS.length - 1));
  };
  // Erro do servidor leva direto à etapa do campo com problema.
  useEffect(() => {
    if (result && !result.ok && result.field) {
      const i = { media: 0, account: 1, when: 3 }[result.field as "media" | "account" | "when"];
      if (i !== undefined) void Promise.resolve().then(() => setStep(i));
    }
  }, [result]);

  // Horário no passado (aviso imediato; o servidor confere de novo com o fuso exato). Só no navegador, para não divergir na hidratação.
  const [nowWall, setNowWall] = useState<string | null>(null);
  useEffect(() => {
    if (step !== 3) return;
    const tick = () => {
      try {
        setNowWall(new Intl.DateTimeFormat("sv-SE", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(Date.now() + 10 * 60_000)));
      } catch {
        setNowWall(null);
      }
    };
    tick();
    const t = setInterval(tick, 30_000);
    return () => clearInterval(t);
  }, [step, tz]);
  const tooSoon = Boolean(nowWall && date && time && `${date} ${time}` < nowWall);

  const issues: { msg: string; step: number }[] = [];
  if (!video) issues.push({ msg: "Escolha o conteúdo.", step: 0 });
  if (n === 0) issues.push({ msg: "Escolha pelo menos um perfil.", step: 1 });
  if (blocked.length > 0 && !acceptBlocked) issues.push({ msg: "Há perfil pausado ou sem autorização: remova-o ou confirme.", step: 1 });
  if (!date || !time) issues.push({ msg: "Escolha a data e o horário.", step: 3 });
  else if (tooSoon) issues.push({ msg: "Escolha um horário a pelo menos 10 minutos de agora.", step: 3 });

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

  const fmtDur = (ms: number | null) => (ms ? formatDuration(ms) : null);
  const [uploading, setUploading] = useState(false);
  const last = step === STEPS.length - 1;

  const planBtn = (primary: boolean) => (
    <Button
      type="button"
      size="lg"
      variant={primary ? "default" : "outline"}
      className="flex-1 rounded-xl sm:flex-none"
      disabled={!ready || pending}
      title={!ready ? "Escolha conteúdo, perfil, data e horário" : undefined}
      onClick={() => submit("plan")}
    >
      {pending && mode === "plan" ? <Loader2 className="animate-spin" /> : <CalendarDays />}
      {pending && mode === "plan" ? "Salvando…" : "Salvar como planejado"}
    </Button>
  );

  const actions = (
    <>
      {step > 0 && (
        <Button type="button" size="lg" variant="ghost" className="rounded-xl" onClick={() => go(step - 1)}>
          <ArrowLeft /> Voltar
        </Button>
      )}
      {!(last && !canSchedule) && planBtn(false)}
      {!last ? (
        <Button type="button" size="lg" className="flex-1 rounded-xl sm:flex-none" onClick={next}>
          {step === 2 ? "Revisar agendamento" : "Continuar"} <ArrowRight />
        </Button>
      ) : canSchedule ? (
        <Button
          type="button"
          size="lg"
          className="flex-1 rounded-xl sm:flex-none"
          disabled={!ready || pending || issues.length > 0}
          title={issues[0]?.msg}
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
      ) : (
        planBtn(true)
      )}
    </>
  );

  const header = (
    <PageHeader
      title={props.edit ? "Editar publicação" : "Nova publicação"}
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
              onClick={() => (setResult(null), setMediaId(""), setStep(0))}
            >
              Agendar outro conteúdo
            </Button>
          </div>
        </section>
      </>
    );
  }

  const reviewRow = (label: string, value: React.ReactNode, to: number) => (
    <div className="grid grid-cols-[7rem_minmax(0,1fr)_auto] items-start gap-3 py-2.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
      <button type="button" onClick={() => go(to)} className="text-xs font-medium text-primary-on-tint underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded">
        Alterar<span className="sr-only"> {label.toLowerCase()}</span>
      </button>
    </div>
  );

  return (
    <>
      {header}

      {props.edit && (
        <Alert>
          Editando uma publicação {props.edit.planned ? "planejada" : "agendada"}. Ao salvar, a nova versão é gravada primeiro e a anterior é cancelada — nada é publicado em dobro.
        </Alert>
      )}
      {!canSchedule && <Alert>Seu papel pode planejar conteúdo. Um administrador aprova e agenda no Calendário.</Alert>}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_21rem] xl:grid-cols-[minmax(0,1fr)_22.5rem]">
        <section aria-labelledby="qp-step-title" className="grid min-w-0 gap-5 rounded-2xl border bg-card p-4 shadow-card sm:p-6" data-testid="composer-steps">
          <Stepper
            label="Etapas da publicação"
            current={step}
            onSelect={(i) => (reached(i) ? go(i) : setStepError(stepMsg[step] || null))}
            steps={STEPS.map((l, i) => ({ label: l, done: Boolean(i < maxStep && stepOk[i]), enabled: reached(i) }))}
          />
          <div className="grid min-w-0 gap-4 border-t pt-5">
            <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
              <h2 id="qp-step-title" className="text-card-title" tabIndex={-1}>
                {["Escolha o conteúdo", "Onde publicar", "Escreva a legenda", "Quando publicar e revisão"][step]}
              </h2>
              <span className="text-xs text-muted-foreground">
                {step === 0 && (video ? `Selecionado: ${video.name}` : `${props.videos.length} ${props.videos.length === 1 ? "item pronto" : "itens prontos"} na Biblioteca`)}
                {step === 1 && (n ? `${n} ${n === 1 ? "perfil selecionado" : "perfis selecionados"}` : "Marque um ou mais perfis")}
                {step === 2 && "Hashtags no próprio texto"}
                {step === 3 && "Mínimo de 10 minutos a partir de agora"}
              </span>
            </div>

            {step === 0 && (
              <>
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
              className="grid max-h-[22rem] auto-rows-max grid-cols-3 content-start gap-2 overflow-y-auto p-0.5 sm:grid-cols-[repeat(auto-fill,minmax(6rem,1fr))]"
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
                    <span className="text-tech absolute left-1.5 top-1.5 whitespace-nowrap rounded-md bg-black/55 px-1.5 text-[0.625rem] leading-4 text-white">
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
                      {v.sizeBytes ? <span className="block text-[0.625rem] text-white/80">{formatBytes(v.sizeBytes)}</span> : null}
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
              <StorageMeter cap={props.storage} compact />
              <p className="text-xs text-muted-foreground">
                Depois do envio, o arquivo passa por uma análise rápida e aparece na grade acima.{" "}
                <button type="button" className="inline-flex items-center gap-1 underline" onClick={() => router.refresh()}>
                  <RefreshCw className="size-3" aria-hidden /> Atualizar lista
                </button>
              </p>
            </div>
              </>
            )}

            {step === 1 && (
              <>
                {props.accounts.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Nenhum perfil conectado.{" "}
                    <Link href={`/w/${props.slug}/accounts`} className="font-medium text-primary-on-tint underline-offset-2 hover:underline">Conectar uma conta</Link>
                  </p>
                ) : (
                  <ul role="group" aria-labelledby="qp-step-title" className="divide-y rounded-xl border">
                    {props.accounts.map((a) => {
                      const on = accountIds.includes(a.id);
                      // perfil pausado/sem autorização não entra em seleção nova; se já vier marcado (edição), pode ser desmarcado
                      const off = isBlocked(a) && !on;
                      return (
                        <li key={a.id}>
                          <label
                            className={cn(
                              "flex min-h-14 items-center gap-3 px-3 py-2.5 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-ring",
                              off ? "cursor-not-allowed bg-muted/40 text-muted-foreground" : "cursor-pointer hover:bg-accent/60",
                              on && "bg-primary-soft/40",
                            )}
                          >
                            <input
                              type="checkbox"
                              name="account"
                              value={a.id}
                              checked={on}
                              disabled={off}
                              onChange={() => toggleAccount(a.id)}
                              className="size-4 shrink-0 accent-primary"
                              aria-label={accountLabel(a)}
                              aria-describedby={`acc-${a.id}`}
                            />
                            <NetworkIcon platform={a.platform} className={cn("size-6 shrink-0", off && "opacity-50")} decorative />
                            <span className="grid min-w-0 flex-1">
                              <span className="truncate font-medium">{a.name}</span>
                              <span id={`acc-${a.id}`} className="truncate text-xs text-muted-foreground">
                                {netLabel(a.platform)}
                                {a.username ? ` · @${a.username}` : ""}
                                {a.platform === "mock" ? " · não publica de verdade" : ""}
                              </span>
                            </span>
                            {a.needsReauth ? (
                              <span className="shrink-0 rounded-full bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning">Reconectar · não elegível</span>
                            ) : a.paused ? (
                              <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">Pausada · não elegível</span>
                            ) : a.platform === "mock" ? (
                              <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">Simulada</span>
                            ) : null}
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {props.accounts.some(isBlocked) && blocked.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    Perfis pausados ou sem autorização não podem ser escolhidos.{" "}
                    <Link href={`/w/${props.slug}/accounts`} className="font-medium text-primary-on-tint underline-offset-2 hover:underline">Gerenciar contas</Link>
                  </p>
                )}
                {blocked.length > 0 && (
                  <div className="grid gap-2 rounded-xl border border-warning/30 bg-warning/5 p-3 text-sm">
                    <p className="flex items-start gap-1.5 text-warning">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                      {blocked.length === 1 ? "1 perfil escolhido está" : `${blocked.length} perfis escolhidos estão`} pausado
                      {blocked.length === 1 ? "" : "s"} ou sem autorização. A publicação fica parada até a conta ser retomada.
                    </p>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" data-testid="accept-blocked" className="size-4 accent-primary" checked={acceptBlocked} onChange={(e) => setAcceptBlocked(e.target.checked)} />
                      Agendar mesmo assim (fica parada até a conta voltar)
                    </label>
                  </div>
                )}
              </>
            )}

            {step === 2 && (
              <>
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
              </>
            )}

            {step === 3 && (
              <>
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
                {tooSoon && (
                  <p className="flex items-center gap-1.5 text-sm text-warning" role="status">
                    <AlertTriangle className="size-4 shrink-0" aria-hidden /> Esse horário está a menos de 10 minutos de agora. Escolha um horário mais à frente.
                  </p>
                )}
                <div className="grid gap-1 border-t pt-4">
                  <h3 className="text-sm font-semibold">Revisão</h3>
                  <dl className="divide-y" data-testid="composer-review">
                    {reviewRow("Conteúdo", video ? `${video.name} · ${video.kind === "image" ? "Imagem" : `Vídeo${fmtDur(video.durationMs) ? ` ${fmtDur(video.durationMs)}` : ""}`}` : <span className="text-destructive">Não escolhido</span>, 0)}
                    {reviewRow("Destinos", chosen.length ? chosen.map(accountLabel).join("; ") : <span className="text-destructive">Nenhum perfil</span>, 1)}
                    {reviewRow("Legenda", finalText ? <span className="line-clamp-2">{finalText}</span> : <span className="text-muted-foreground">Sem legenda</span>, 2)}
                    {reviewRow("Quando", date && time ? `${whenLabel} · ${tz.replaceAll("_", " ")}` : <span className="text-destructive">Não definido</span>, 3)}
                  </dl>
                  {issues.length > 0 ? (
                    <ul className="mt-2 grid gap-1 text-sm" aria-label="O que falta antes de agendar">
                      {issues.map((i) => (
                        <li key={i.msg} className="flex items-center gap-1.5 text-warning">
                          <AlertTriangle className="size-4 shrink-0" aria-hidden /> {i.msg}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 flex items-center gap-1.5 text-sm text-success">
                      <Check className="size-4" aria-hidden /> Tudo pronto para {canSchedule ? "agendar" : "salvar como planejado"}.
                    </p>
                  )}
                </div>
              </>
            )}

            {stepError && (
              <p className="flex items-center gap-1.5 text-sm text-warning" role="alert">
                <AlertTriangle className="size-4 shrink-0" aria-hidden /> {stepError}
              </p>
            )}
          </div>
        </section>

        {/* Prévia fixa ao rolar (desktop) */}
        <aside id="previa" aria-labelledby="qp-prev" className={`${step < 2 ? "max-lg:hidden " : ""}grid min-w-0 gap-3 rounded-2xl border bg-card p-4 shadow-card lg:sticky lg:top-[4.75rem]`}>
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="qp-prev" className="text-[0.9375rem] font-semibold">
              Prévia
            </h2>
            {!account && <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">Perfil de exemplo</span>}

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
          {ready && (
            <details className="border-t pt-3 text-sm">
              <summary className="cursor-pointer font-medium">Texto que será publicado{chosen.length > 1 && account ? ` · ${netLabel(account.platform)}` : ""}</summary>
              <p className="mt-2 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg bg-muted p-2 text-xs" data-testid="final-text">
                {finalText || "— (sem legenda)"}
              </p>
            </details>
          )}
        </aside>
      </div>

      {result && !result.ok && (
        <Alert variant="destructive" role="alert">
          {result.message}
        </Alert>
      )}

      <ComposerFooter checks={[]} note={`Etapa ${step + 1} de ${STEPS.length} · ${STEPS[step]}`}>
        {actions}
      </ComposerFooter>
    </>
  );
}
