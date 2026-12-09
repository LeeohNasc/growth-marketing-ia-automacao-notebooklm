"use client";
import { TIMEZONES } from "@/lib/timezones";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import {
  CalendarCheck,
  CalendarDays,
  Check,
  ChevronRight,
  Film,
  ImagePlus,
  Loader2,
  Newspaper,
  RefreshCw,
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
import { PostPreview } from "@/components/post-preview";
import { CaptionField } from "@/components/caption-field";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
};

const step = "grid gap-4 rounded-2xl border bg-card p-5 shadow-card sm:p-6";
const stepTitle = "flex items-center gap-2 text-card-title";
const TITLE = "Publicação rápida";
const SUBTITLE =
  "Escolha o vídeo, personalize a legenda, revise a prévia e agende. Nada é publicado antes do horário.";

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
 * Criar publicação (referências 02/03) em UMA tela: progresso Conteúdo · Redes · Personalização · Prévia e agendamento,
 * derivado do que já foi preenchido. Uma conta por publicação (regra atual do servidor, inalterada).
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
  /** Edição de uma publicação existente (Calendário/Prévia do feed → Composer). */
  edit?: { jobId: string; caption: string; hashtags: string; timezone: string; accounts: string[]; planned: boolean };
}) {
  const canSchedule = props.canSchedule ?? true;
  const router = useRouter();
  const [mediaId, setMediaId] = useState(props.defaults.media);
  const [q, setQ] = useState("");
  const [accountIds, setAccountIds] = useState<string[]>(props.edit?.accounts ?? (props.defaults.account ? [props.defaults.account] : []));
  const [tz, setTz] = useState(props.edit?.timezone ?? props.timezone);
  const [mode, setMode] = useState<"schedule" | "plan">("schedule");
  const toggleAccount = (id: string) =>
    setAccountIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const [date, setDate] = useState(props.defaults.date);
  const [time, setTime] = useState(props.defaults.time);
  const video = props.videos.find((v) => v.id === mediaId) ?? null;
  // a prévia usa o primeiro perfil escolhido (o texto padrão de cada conta pode variar)
  const chosen = useMemo(() => props.accounts.filter((a) => accountIds.includes(a.id)), [props.accounts, accountIds]);
  const account = chosen[0] ?? null;
  const [caption, setCaption] = useState(props.edit ? props.edit.caption : (video?.caption ?? ""));
  const [extra, setExtra] = useState(props.edit ? props.edit.hashtags : (video?.hashtags ?? []).join(" "));
  const [result, setResult] = useState<QuickResult | null>(null);
  const [pending, start] = useTransition();

  const pickVideo = (id: string) => {
    const v = props.videos.find((x) => x.id === id);
    setMediaId(id);
    setCaption(v?.caption ?? "");
    setExtra((v?.hashtags ?? []).join(" "));
    setResult(null);
  };

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    const list = (
      term
        ? props.videos.filter((v) => v.name.toLowerCase().includes(term))
        : props.videos
    ).slice(0, 60);
    // o vídeo escolhido fica sempre visível no topo (ex.: vindo do Card Editorial com ?media=)
    const sel = props.videos.find((v) => v.id === mediaId);
    return sel && (!term || sel.name.toLowerCase().includes(term))
      ? [sel, ...list.filter((v) => v.id !== sel.id)]
      : list;
  }, [q, props.videos, mediaId]);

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
        }),
      );
      router.refresh();
    });

  const steps = [
    { n: 1, label: "Conteúdo", href: "#qp-1", done: Boolean(video) },
    { n: 2, label: "Redes", href: "#qp-3", done: Boolean(account) },
    {
      n: 3,
      label: "Personalização",
      href: "#qp-2",
      done: Boolean(video && finalText),
    },
    { n: 4, label: "Prévia e agendamento", href: "#qp-4", done: false },
  ];
  const currentStep = steps.find((x) => !x.done)?.n ?? 4;
  const fmtDur = (ms: number | null) =>
    ms
      ? `${String(Math.floor(ms / 60000)).padStart(2, "0")}:${String(Math.round(ms / 1000) % 60).padStart(2, "0")}`
      : null;
  const [picking, setPicking] = useState(!props.defaults.media);

  const scheduleBtn = (cls?: string) => (
    <div className={cn("flex flex-wrap gap-2", cls)}>
      <Button
        type="button"
        size="lg"
        variant="outline"
        className="rounded-xl"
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
        className="flex-1 rounded-xl"
        disabled={!ready || pending}
        onClick={() => submit("schedule")}
      >
        {pending && mode === "schedule" ? <Loader2 className="animate-spin" /> : <CalendarCheck />}
        {pending && mode === "schedule"
          ? "Agendando…"
          : result && !result.ok && result.retry
            ? "Tentar de novo"
            : props.edit && !props.edit.planned
              ? "Salvar e manter agendado"
              : "Agendar"}
      </Button>
      )}
    </div>
  );

  if (result?.ok) {
    return (
      <>
        <PageHeader title={TITLE} description={SUBTITLE} global={false} />
        <section className={step} aria-live="polite">
          <h2 className={stepTitle}>
            <CalendarCheck className="size-5 text-success" aria-hidden />{" "}
            {result.planned ? "Planejado" : "Agendado"}
          </h2>
          <p className="text-sm">
            <strong>{video?.name}</strong>{" "}
            {result.planned ? "foi planejado para" : "será publicado em"}{" "}
            <strong>{chosen.map(accountLabel).join(", ")}</strong> no dia{" "}
            <strong>{whenLabel}</strong> ({tz.replaceAll("_", " ")}).
            {result.planned &&
              " Nada vai para a fila até um administrador aprovar e você agendar no Calendário."}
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
              onClick={() => (
                setResult(null),
                setMediaId(""),
                setPicking(true)
              )}
            >
              Agendar outro vídeo
            </Button>
          </div>
        </section>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={TITLE}
        description={SUBTITLE}
        global={false}
        actions={scheduleBtn("hidden xl:inline-flex")}
      />

      {props.edit && (
        <Alert>
          Editando uma publicação {props.edit.planned ? "planejada" : "agendada"}. Ao salvar, a nova versão é gravada primeiro e a anterior é cancelada — nada é publicado em dobro.
        </Alert>
      )}
      {!canSchedule && <Alert>Seu papel pode planejar conteúdo. Um administrador aprova e agenda no Calendário.</Alert>}

      {/* Progresso (referência 03): derivado do preenchimento; cada etapa leva à seção correspondente. */}
      <nav
        aria-label="Etapas da publicação"
        className="rounded-2xl border bg-card px-3 py-2 shadow-card"
      >
        <ol className="grid grid-cols-2 gap-1 sm:grid-cols-4">
          {steps.map((st, i) => {
            const active = st.n === currentStep;
            return (
              <li key={st.n} className="flex min-w-0 items-center">
                <a
                  href={st.href}
                  aria-current={active ? "step" : undefined}
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active
                      ? "font-semibold text-primary-on-tint"
                      : "text-foreground/80",
                  )}
                >
                  <span
                    className={cn(
                      "grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold",
                      st.done
                        ? "bg-success/12 text-success"
                        : active
                          ? "bg-primary text-primary-foreground"
                          : "bg-secondary text-muted-foreground",
                    )}
                  >
                    {st.done ? (
                      <Check className="size-3.5" aria-hidden />
                    ) : (
                      st.n
                    )}
                  </span>
                  <span className="truncate">{st.label}</span>
                  <span className="sr-only">
                    {st.done ? " (concluída)" : active ? " (etapa atual)" : ""}
                  </span>
                </a>
                {i < steps.length - 1 && (
                  <ChevronRight
                    aria-hidden
                    className="mx-1 hidden size-4 shrink-0 text-muted-foreground lg:block"
                  />
                )}
              </li>
            );
          })}
        </ol>
      </nav>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,0.85fr)]">
        {/* Coluna 1: Mídia + Legenda */}
        <div className="grid min-w-0 gap-5">
          <section className={step} aria-labelledby="qp-1">
            <h2 id="qp-1" className={stepTitle}>
              Mídia
            </h2>
            <div className="flex flex-wrap gap-3">
              {video && (
                <div className="relative h-32 w-36 overflow-hidden rounded-xl bg-muted">
                  {video.thumbUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- URL assinada temporária
                    <img
                      src={video.thumbUrl}
                      alt=""
                      className="size-full object-cover"
                    />
                  ) : (
                    <Film
                      className="absolute inset-0 m-auto size-6 text-muted-foreground"
                      aria-hidden
                    />
                  )}
                  {fmtDur(video.durationMs) && (
                    <span className="text-tech absolute bottom-2 right-2 rounded-md bg-black/65 px-1.5 py-0.5 text-xs font-medium text-white">
                      {fmtDur(video.durationMs)}
                    </span>
                  )}
                  <span className="sr-only">Vídeo escolhido: {video.name}</span>
                </div>
              )}
              <button
                type="button"
                onClick={() => setPicking((v) => !v)}
                aria-expanded={picking}
                aria-controls="qp-picker"
                className="grid h-32 w-36 place-items-center content-center gap-1.5 rounded-xl border-2 border-dashed border-primary/35 bg-primary-soft/40 text-sm font-medium text-primary-on-tint transition-colors hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ImagePlus className="size-5" aria-hidden />
                {video ? "Trocar vídeo" : "Escolher vídeo"}
              </button>
            </div>
            {video && (
              <p className="flex min-w-0 items-center gap-2 text-sm">
                <span className="truncate font-medium">{video.name}</span>
                {video.fromCard && (
                  <Badge variant="outline">Card Editorial</Badge>
                )}
              </p>
            )}
            <div id="qp-picker" hidden={!picking} className="grid gap-3">
              <Input
                type="search"
                placeholder="Buscar na Biblioteca…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                aria-label="Buscar vídeo na Biblioteca"
              />
              <div
                role="radiogroup"
                aria-label="Vídeos da Biblioteca"
                className="grid max-h-64 gap-1 overflow-y-auto rounded-xl border p-1"
              >
                {shown.length === 0 && (
                  <p className="p-3 text-sm text-muted-foreground">
                    Nenhum vídeo pronto encontrado.
                  </p>
                )}
                {shown.map((v) => (
                  <label
                    key={v.id}
                    className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-accent has-[:checked]:bg-primary-soft"
                  >
                    <input
                      type="radio"
                      name="media"
                      value={v.id}
                      checked={mediaId === v.id}
                      onChange={() => (pickVideo(v.id), setPicking(false))}
                      className="accent-[var(--primary)]"
                    />
                    <span className="grid h-10 w-[1.375rem] shrink-0 place-items-center overflow-hidden rounded bg-muted">
                      {v.thumbUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element -- URL assinada temporária
                        <img
                          src={v.thumbUrl}
                          alt=""
                          loading="lazy"
                          className="size-full object-cover"
                        />
                      ) : (
                        <Film
                          className="size-3 text-muted-foreground"
                          aria-hidden
                        />
                      )}
                    </span>
                    <span className="flex-1 truncate">{v.name}</span>
                    {v.fromCard && (
                      <Badge variant="outline">Card Editorial</Badge>
                    )}
                    {v.durationMs ? (
                      <span className="text-tech text-xs text-muted-foreground">
                        {Math.round(v.durationMs / 1000)} s
                      </span>
                    ) : null}
                  </label>
                ))}
              </div>
              {props.truncated && (
                <p className="text-xs text-muted-foreground">
                  Mostrando os 1.000 vídeos prontos mais recentes. Para um vídeo
                  mais antigo, use a Biblioteca.
                </p>
              )}
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground">
                  Enviar um vídeo novo
                </summary>
                <div className="mt-3 grid gap-2">
                  <Uploader
                    workspaceId={props.workspaceId}
                    slug={props.slug}
                    maxBytes={props.maxBytes}
                    embedded
                  />
                  <p className="text-xs text-muted-foreground">
                    Depois do envio, o vídeo passa por uma análise rápida e
                    aparece na lista acima.{" "}
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 underline"
                      onClick={() => router.refresh()}
                    >
                      <RefreshCw className="size-3" /> Atualizar lista
                    </button>
                  </p>
                </div>
              </details>
            </div>
          </section>

          <section className={step} aria-labelledby="qp-2">
            <h2 id="qp-2" className={stepTitle}>
              Legenda
            </h2>
            <CaptionField
              key={mediaId}
              caption={caption}
              hashtags={normalizeHashtags(extra)}
              label="Texto da publicação"
              onChange={(c, x) => (setCaption(c), setExtra(x))}
            />
            {video && !video.fromCard && (
              <form
                action={createCardAction}
                className="flex flex-wrap items-center gap-2 border-t pt-4 text-sm"
              >
                <input type="hidden" name="slug" value={props.slug} />
                <input type="hidden" name="media" value={video.id} />
                <Button type="submit" variant="outline" size="sm">
                  <Newspaper /> Aplicar Card Editorial (opcional)
                </Button>
                <span className="text-xs text-muted-foreground">
                  Abre o editor com este vídeo; ao terminar, “Agendar” volta
                  para cá.
                </span>
              </form>
            )}
          </section>
        </div>

        {/* Coluna 2: prévia na rede da conta escolhida */}
        <section
          id="previa"
          aria-labelledby="qp-prev"
          className={cn(step, "content-start")}
        >
          <div className="flex items-center gap-2 border-b pb-3">
            <NetworkIcon
              platform={account?.platform}
              className="size-5"
              decorative
            />
            <h2 id="qp-prev" className="text-sm font-semibold">
              Prévia{" "}
              {account
                ? `· ${account.platform === "mock" ? "Conta simulada" : (SOCIAL_PLATFORM_LABELS[account.platform as SocialPlatform] ?? account.platform)}`
                : ""}
            </h2>
          </div>
          <PostPreview
            account={account}
            caption={video ? finalText : caption}
            thumbUrl={video?.thumbUrl ?? null}
            durationMs={video?.durationMs}
            className="mx-auto w-full max-w-[15rem]"
          />
        </section>

        {/* Coluna 3: configurações */}
        <section className={cn(step, "content-start")} aria-labelledby="qp-4">
          <h2 id="qp-4" className={stepTitle}>
            Configurações
          </h2>
          <div className="grid gap-2">
            <p className="flex items-center gap-1.5 text-sm font-medium">
              <CalendarDays
                className="size-4 text-muted-foreground"
                aria-hidden
              />{" "}
              Data e hora
            </p>
            <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-2">
              <div className="grid gap-1">
                <Label htmlFor="qp-date" className="sr-only">
                  Data
                </Label>
                <Input
                  id="qp-date"
                  type="date"
                  min={props.defaults.today}
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="qp-time" className="sr-only">
                  Horário
                </Label>
                <Input
                  id="qp-time"
                  type="time"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                />
              </div>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="qp-tz" className="text-xs text-muted-foreground">
                Fuso desta publicação
              </Label>
              <select
                id="qp-tz"
                value={tz}
                onChange={(e) => setTz(e.target.value)}
                className="h-9 rounded-md border bg-background px-2 text-sm"
              >
                {[...new Set([props.timezone, ...TIMEZONES])].map((z) => (
                  <option key={z} value={z}>
                    {z.replaceAll("_", " ")}
                    {z === props.timezone ? " (padrão do workspace)" : ""}
                  </option>
                ))}
              </select>
            </div>
            <p className="text-xs text-muted-foreground">
              Pelo menos 10 minutos a partir de agora, no fuso escolhido.
            </p>
          </div>

          <div className="border-t pt-4">
            <fieldset id="qp-3" className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">
                Perfis{accountIds.length > 1 ? ` (${accountIds.length})` : ""}
              </legend>
              <div
                role="group"
                aria-label="Perfis"
                className="grid max-h-72 gap-1.5 overflow-y-auto"
              >
                {props.accounts.map((a) => (
                  <label
                    key={a.id}
                    className="flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-sm transition-colors hover:bg-accent has-[:checked]:border-primary has-[:checked]:bg-primary-soft/60"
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
                    <NetworkIcon
                      platform={a.platform}
                      className="size-6"
                      decorative
                    />
                    <span className="grid min-w-0 flex-1">
                      <span className="truncate font-medium">{a.name}</span>
                      <span className="truncate text-xs text-muted-foreground">
                        {a.username
                          ? `@${a.username}`
                          : a.platform === "mock"
                            ? "Conta simulada (teste)"
                            : (SOCIAL_PLATFORM_LABELS[
                                a.platform as SocialPlatform
                              ] ?? a.platform)}
                      </span>
                    </span>
                    {accountIds.includes(a.id) && (
                      <Check
                        className="size-4 shrink-0 text-primary"
                        aria-hidden
                      />
                    )}
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Marque um ou mais perfis: cada um recebe a sua publicação no
                mesmo horário.
              </p>
            </fieldset>
          </div>

          <div className="grid gap-2 border-t pt-4">
            <p className="text-sm font-medium">Resumo</p>
            {ready ? (
              <dl className="grid gap-1.5 text-sm">
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">Quando</dt>
                  <dd className="text-right">{whenLabel}</dd>
                </div>
                <div className="grid gap-1">
                  <dt className="text-muted-foreground">Texto publicado</dt>
                  <dd>
                    <p
                      className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg bg-muted p-2 text-xs"
                      data-testid="final-text"
                    >
                      {finalText || "— (sem legenda)"}
                    </p>
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="text-sm text-muted-foreground">
                Escolha o vídeo, os perfis, a data e o horário.
              </p>
            )}
          </div>
          {result && !result.ok && (
            <Alert variant="destructive" role="alert">
              {result.message}
            </Alert>
          )}
          {scheduleBtn("w-full xl:hidden")}
        </section>
      </div>
    </>
  );
}
