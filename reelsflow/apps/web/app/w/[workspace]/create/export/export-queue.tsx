"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CalendarPlus, CheckCircle2, Download, FolderOpen, Loader2, Play, RotateCcw, Square, Trash2, X } from "lucide-react";
import {
  DEFAULT_EXPORT_OPTIONS,
  EXPORT_QUEUE_MAX,
  STUDIO_FORMAT_LABEL,
  cancelPendingExports,
  createExportQueue,
  exportQueueStorageKey,
  estimateStudioExportBytes,
  exportSummary,
  formatBytes,
  formatDuration,
  markExportCanceled,
  markExportDone,
  markExportError,
  markExportProgress,
  markExportRunning,
  nextExportItem,
  parseExportQueue,
  removeExportItem,
  retryFailedExports,
  serializeExportQueue,
  type BrandKit,
  type ExportItem,
  type ExportOptions,
  type ExportQueue,
  type StudioFormat,
} from "@reelsflow/domain";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import { SplitRenderError } from "@/lib/split/render";
import { SourceCache, detectBrowserLimits, exportProjectItem, mediaNeeded, type BrowserLimits } from "@/lib/studio/batch-export";
import { cn } from "@/lib/utils";
import { getPlaybackAction } from "../../library/actions";

export type ExportProject = {
  id: string;
  title: string;
  durationS: number;
  format: StudioFormat;
  clips: number;
  exported: boolean;
  renderedMediaId: string | null;
  thumbUrl: string | null;
  flagged: number;
  problem: string | null;
  updatedAt: string;
};

const STATUS_LABEL: Record<ExportItem["status"], string> = { pending: "Na fila", running: "Exportando", done: "Concluído", error: "Falhou", canceled: "Cancelado" };
const FORMAT_SHORT: Record<StudioFormat, string> = { "9:16": "9:16", "1:1": "1:1", "4:5": "4:5", "16:9": "16:9" };

function Thumb({ url, className }: { url: string | null; className?: string }) {
  return (
    <span className={cn("block shrink-0 overflow-hidden rounded bg-muted", className)} aria-hidden>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- URL assinada temporária
        <img src={url} alt="" className="h-full w-full object-cover" loading="lazy" />
      ) : null}
    </span>
  );
}

function Bar({ value, className, label }: { value: number; className?: string; label: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-muted", className)} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={label}>
      <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${pct}%` }} />
    </div>
  );
}

export function ExportQueuePanel({
  slug,
  workspaceId,
  userId,
  canEdit,
  projects,
  kits,
  preselect,
  storageFreeBytes,
}: {
  slug: string;
  workspaceId: string;
  /** V6.0: a fila salva no navegador é por usuário E workspace (contas diferentes no mesmo navegador não se veem) */
  userId: string;
  canEdit: boolean;
  projects: ExportProject[];
  kits: { id: string; name: string; kit: BrandKit }[];
  preselect: string[];
  storageFreeBytes: number | null;
}) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const storeKey = exportQueueStorageKey(userId, workspaceId);
  const byId = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(preselect));
  const [opts, setOpts] = useState<ExportOptions>(DEFAULT_EXPORT_OPTIONS);
  const [rights, setRights] = useState(false);
  const [capsOk, setCapsOk] = useState(false);
  const [mobileOk, setMobileOk] = useState(false);
  const [query, setQuery] = useState("");
  const [limits, setLimits] = useState<BrowserLimits | null>(null);
  const [queue, setQueue] = useState<ExportQueue | null>(null);
  const [restored, setRestored] = useState(false);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const qRef = useRef<ExportQueue | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const stopRef = useRef(false);

  // estado da fila: memória + localStorage (sobrevive a recarregar; nunca roda com a aba fechada)
  const commit = useCallback(
    (q: ExportQueue | null) => {
      qRef.current = q;
      setQueue(q);
      try {
        if (q) localStorage.setItem(storeKey, serializeExportQueue(q));
        else localStorage.removeItem(storeKey);
      } catch {
        /* armazenamento indisponível: a fila vale só nesta aba */
      }
    },
    [storeKey],
  );
  useEffect(() => {
    // lido depois da montagem (o servidor não tem localStorage); nada é retomado sem clique
    void Promise.resolve().then(() => {
      let q: ExportQueue | null = null;
      try {
        // chave antiga (V5.1, só por workspace) é descartada: não dá para saber de qual usuário era
        localStorage.removeItem(`zellon:export-queue:${workspaceId}`);
        q = parseExportQueue(localStorage.getItem(storeKey));
      } catch {
        q = null;
      }
      // só projetos que ainda existem neste workspace
      if (q) q = { ...q, items: q.items.filter((x) => byId.has(x.id)) };
      if (q?.items.length && !qRef.current) {
        qRef.current = q;
        setQueue(q);
        setRestored(q.items.some((x) => x.status === "pending"));
      }
    });
    void detectBrowserLimits().then(setLimits, () => setLimits(null));
  }, [storeKey, byId, workspaceId]);

  // aviso ao fechar a aba durante a exportação
  useEffect(() => {
    if (!running) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [running]);

  const chosen = projects.filter((p) => selected.has(p.id));
  const flagged = chosen.some((p) => p.flagged > 0);
  const estBytes = chosen.reduce((n, p) => n + estimateStudioExportBytes(p.durationS, opts.resolution, "high"), 0);
  const overStorage = storageFreeBytes != null && estBytes > storageFreeBytes;
  const blockedBrowser = limits ? !limits.webcodecs : false;
  // Beta controlado: sem validação em aparelho físico, a exportação em lote fica só no computador (chave de ambiente).
  const desktopOnly = process.env.NEXT_PUBLIC_BETA_DESKTOP_ONLY === "1" && !!limits?.mobile;
  const mobileGate = !!limits?.mobile && (desktopOnly || !mobileOk);
  const shown = projects.filter((p) => !query.trim() || p.title.toLowerCase().includes(query.trim().toLowerCase()));
  const summary = queue ? exportSummary(queue) : null;
  const canStart = canEdit && !running && chosen.length > 0 && rights && (!flagged || capsOk) && !overStorage && !blockedBrowser && !mobileGate;

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else if (n.size < EXPORT_QUEUE_MAX) n.add(id);
      return n;
    });

  /** Processa a fila: um item por vez; falha de um não interrompe os outros. */
  const run = useCallback(async () => {
    if (!qRef.current || abortRef.current) return;
    setRunning(true);
    setRestored(false);
    setNotice(null);
    stopRef.current = false;
    const cache = new SourceCache();
    const kit = qRef.current.options.brandKitId ? (kits.find((k) => k.id === qRef.current!.options.brandKitId)?.kit ?? null) : null;
    let lock: { release: () => Promise<void> } | null = null;
    try {
      lock = await (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request("screen").catch(() => null) ?? null;
    } catch {
      lock = null;
    }
    try {
      for (let item = nextExportItem(qRef.current); item && !stopRef.current; item = nextExportItem(qRef.current!)) {
        const ac = new AbortController();
        abortRef.current = ac;
        const id = item.id;
        commit(markExportRunning(qRef.current!, id));
        let lastTick = 0;
        try {
          const r = await exportProjectItem({
            supabase,
            slug,
            workspaceId,
            projectId: id,
            title: item.title,
            options: qRef.current!.options,
            brand: kit,
            cache,
            getPlayback: getPlaybackAction,
            signal: ac.signal,
            onProgress: (p) => {
              // atualiza a tela no máximo ~6×/s (sem gravar no localStorage a cada quadro)
              const now = performance.now();
              if (now - lastTick < 160 && p < 1) return;
              lastTick = now;
              qRef.current = markExportProgress(qRef.current!, id, p);
              setQueue(qRef.current);
            },
          });
          commit(markExportDone(qRef.current!, id, r));
        } catch (e) {
          if (ac.signal.aborted || (e instanceof SplitRenderError && e.code === "canceled")) commit(markExportCanceled(qRef.current!, id));
          else commit(markExportError(qRef.current!, id, e instanceof Error ? e.message : "Falha inesperada."));
        } finally {
          abortRef.current = null;
          // libera as origens que o próximo item não usa
          const next = nextExportItem(qRef.current!);
          cache.keepOnly(next && !stopRef.current ? await neededFor(next.id) : []);
        }
      }
    } finally {
      cache.clear();
      await lock?.release().catch(() => undefined);
      setRunning(false);
      const s = qRef.current ? exportSummary(qRef.current) : null;
      if (s?.done) router.refresh(); // atualiza "já exportado" na lista de projetos
      if (s && s.pending === 0) setNotice(s.failed ? `${s.done} de ${s.total} concluídos; ${s.failed} com falha.` : `${s.done} vídeo(s) prontos na Biblioteca.`);
    }

    async function neededFor(projectId: string): Promise<string[]> {
      const { data } = await supabase.from("studio_projects").select("config").eq("id", projectId).eq("workspace_id", workspaceId).maybeSingle();
      return data ? mediaNeeded(data.config, kit) : [];
    }
  }, [commit, kits, router, slug, supabase, workspaceId]);

  const start = () => {
    if (!canStart) return;
    const q = createExportQueue(
      chosen.map((p) => ({ id: p.id, title: p.title })),
      opts,
    );
    commit(q);
    setSelected(new Set());
    void run();
  };
  const stopAll = () => {
    stopRef.current = true;
    if (qRef.current) commit(cancelPendingExports(qRef.current));
    abortRef.current?.abort();
  };
  const download = async (mediaId: string, title: string) => {
    const { url } = await getPlaybackAction(slug, mediaId);
    if (!url) return setNotice("O arquivo ainda está sendo verificado na Biblioteca. Tente em instantes.");
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "video"}.mp4`;
    a.rel = "noopener";
    a.target = "_blank";
    a.click();
  };

  const tooMany = selected.size >= EXPORT_QUEUE_MAX;
  const warnings: string[] = [];
  if (limits?.mobile) warnings.push("No celular a exportação em lote ainda é experimental (não validada em aparelhos físicos). Prefira o computador.");
  if (limits?.deviceMemoryGb != null && limits.deviceMemoryGb <= 4 && opts.resolution === 1920) warnings.push(`Este aparelho informa ${limits.deviceMemoryGb} GB de memória: prefira 720p para evitar travamentos.`);
  if (blockedBrowser) warnings.push("Este navegador não tem os recursos de vídeo necessários (WebCodecs). Use Chrome ou Edge atualizados no computador.");

  return (
    <div className="grid gap-6" data-testid="export-queue">
      {queue && summary && (
        <section className="grid gap-3 rounded-xl border bg-card p-4" aria-label="Fila de exportação" data-testid="export-queue-list">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="grid gap-1">
              <h2 className="text-base font-semibold" data-testid="export-summary">
                {summary.done} de {summary.total - summary.canceled} concluído(s)
                {summary.failed ? ` · ${summary.failed} com falha` : ""}
                {summary.canceled ? ` · ${summary.canceled} cancelado(s)` : ""}
              </h2>
              <p className="text-xs text-muted-foreground">
                {running ? "Um vídeo por vez. Mantenha esta aba aberta até terminar." : restored ? "A fila anterior foi interrompida ao fechar ou recarregar a página." : summary.bytes ? `${formatBytes(summary.bytes)} gerados.` : ""}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {running ? (
                <Button type="button" variant="outline" onClick={stopAll} data-testid="export-stop">
                  <Square /> Parar e cancelar pendentes
                </Button>
              ) : (
                <>
                  {summary.pending > 0 && canEdit && (
                    <Button type="button" onClick={() => void run()} data-testid="export-resume">
                      <Play /> Continuar ({summary.pending})
                    </Button>
                  )}
                  {summary.failed > 0 && canEdit && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        commit(retryFailedExports(qRef.current!));
                        void run();
                      }}
                      data-testid="export-retry"
                    >
                      <RotateCcw /> Tentar de novo as falhas ({summary.failed})
                    </Button>
                  )}
                  <Button type="button" variant="ghost" onClick={() => commit(null)} data-testid="export-clear">
                    <X /> Limpar a fila
                  </Button>
                </>
              )}
            </div>
          </div>
          <Bar value={summary.progress} label="Progresso total" />
          <ul className="grid gap-2">
            {queue.items.map((it) => {
              const p = byId.get(it.id);
              return (
                <li key={it.id} className="flex items-center gap-3 rounded-lg border p-2" data-testid="export-item" data-status={it.status}>
                  <Thumb url={p?.thumbUrl ?? null} className="h-14 w-10" />
                  <div className="grid min-w-0 flex-1 gap-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-sm font-medium" title={it.title}>
                        {it.title}
                      </span>
                      <span className={cn("shrink-0 text-xs", it.status === "error" ? "text-destructive" : it.status === "done" ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}>
                        {it.status === "running" ? `${STATUS_LABEL.running} ${Math.round(it.progress * 100)}%` : STATUS_LABEL[it.status]}
                        {it.interrupted && it.status === "pending" ? " (interrompido)" : ""}
                      </span>
                    </div>
                    {(it.status === "running" || it.status === "pending") && <Bar value={it.progress} label={`Progresso de ${it.title}`} />}
                    {it.status === "error" && it.error && (
                      <p className="flex items-start gap-1 text-xs text-destructive" role="alert">
                        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {it.error}
                      </p>
                    )}
                    {it.status === "done" && (
                      <p className="text-xs text-muted-foreground">
                        {it.bytes ? formatBytes(it.bytes) : ""}
                        {it.ms ? ` · ${(it.ms / 1000).toFixed(1)} s` : ""}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {it.status === "done" && it.mediaId && (
                      <>
                        <Button type="button" size="icon" variant="ghost" onClick={() => void download(it.mediaId!, it.title)} aria-label={`Baixar ${it.title}`} title="Baixar">
                          <Download />
                        </Button>
                        <Button asChild size="icon" variant="ghost" title="Ver na Biblioteca">
                          <Link href={`/w/${slug}/library?q=${encodeURIComponent(it.title.slice(0, 40))}`} aria-label={`Ver ${it.title} na Biblioteca`}>
                            <FolderOpen />
                          </Link>
                        </Button>
                        <Button asChild size="icon" variant="ghost" title="Agendar publicação">
                          <Link href={`/w/${slug}/create/quick?media=${it.mediaId}`} aria-label={`Agendar ${it.title}`} data-testid="export-schedule">
                            <CalendarPlus />
                          </Link>
                        </Button>
                      </>
                    )}
                    {!running && (it.status === "pending" || it.status === "canceled") && (
                      <Button type="button" size="icon" variant="ghost" onClick={() => commit(removeExportItem(qRef.current!, it.id))} aria-label={`Tirar ${it.title} da fila`} title="Tirar da fila">
                        <Trash2 />
                      </Button>
                    )}
                    {it.status === "running" && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />}
                    {it.status === "done" && <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />}
                  </div>
                </li>
              );
            })}
          </ul>
          {notice && (
            <p className="text-sm text-muted-foreground" role="status" data-testid="export-notice">
              {notice}
            </p>
          )}
          {!running && summary.done > 0 && (
            <p className="text-xs text-muted-foreground">
              Os vídeos ficam na Biblioteca. Para agendar, use o botão de calendário de cada vídeo (nada é publicado automaticamente).
            </p>
          )}
        </section>
      )}

      {!running && canEdit && (
        <section className="grid gap-4 rounded-xl border bg-card p-4" aria-label="Nova exportação em lote">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="grid gap-1">
              <h2 className="text-base font-semibold">Escolha os projetos</h2>
              <p className="text-xs text-muted-foreground">
                Rascunhos da edição em massa, cortes do Auto Clips ou projetos do Studio. Até {EXPORT_QUEUE_MAX} por vez.{" "}
                <Link className="underline" href={`/w/${slug}/library`}>
                  Criar rascunhos a partir de vídeos da Biblioteca
                </Link>
              </p>
            </div>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar projeto"
              aria-label="Buscar projeto"
              className="h-9 w-56 rounded-md border bg-background px-3 text-sm"
            />
          </div>
          {projects.length === 0 ? (
            <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">Nenhum projeto ainda. Crie rascunhos pela edição em massa da Biblioteca ou gere cortes no Auto Clips.</p>
          ) : (
            <ul className="grid max-h-[26rem] gap-1 overflow-y-auto" data-testid="export-projects">
              {shown.map((p) => {
                const on = selected.has(p.id);
                const disabled = !!p.problem || (!on && tooMany);
                return (
                  <li key={p.id}>
                    <label className={cn("flex min-h-14 cursor-pointer items-center gap-3 rounded-lg border px-2 py-1.5 hover:bg-accent/40", on && "border-primary bg-primary/5", disabled && !on && "cursor-not-allowed opacity-60")}>
                      <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={on} disabled={disabled && !on} onChange={() => toggle(p.id)} aria-label={`Selecionar ${p.title}`} />
                      <Thumb url={p.thumbUrl} className="h-12 w-9" />
                      <span className="grid min-w-0 flex-1">
                        <span className="truncate text-sm font-medium">{p.title}</span>
                        <span className="text-xs text-muted-foreground">
                          {formatDuration(Math.round(p.durationS * 1000))} · {FORMAT_SHORT[p.format]} · {p.exported ? "já exportado" : "rascunho"}
                          {p.flagged ? " · revisar legenda" : ""}
                          {p.problem ? ` · ${p.problem}` : ""}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="grid gap-1 text-sm">
              Kit da marca
              <NativeSelect value={opts.brandKitId ?? ""} onChange={(e) => setOpts({ ...opts, brandKitId: e.target.value || null })} data-testid="export-kit">
                <option value="">Sem kit (como cada projeto está)</option>
                {kits.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.name}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="grid gap-1 text-sm">
              Formato
              <NativeSelect value={opts.format ?? ""} onChange={(e) => setOpts({ ...opts, format: (["9:16", "1:1", "4:5", "16:9"] as const).find((f) => f === e.target.value) ?? null })} data-testid="export-format">
                <option value="">Manter o de cada projeto</option>
                {(["9:16", "1:1", "4:5", "16:9"] as const).map((f) => (
                  <option key={f} value={f}>
                    {STUDIO_FORMAT_LABEL[f]}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="grid gap-1 text-sm">
              Resolução
              <NativeSelect value={String(opts.resolution)} onChange={(e) => setOpts({ ...opts, resolution: e.target.value === "1280" ? 1280 : 1920 })} data-testid="export-resolution">
                <option value="1920">Alta (1080p)</option>
                <option value="1280">Média (720p) — mais leve</option>
              </NativeSelect>
            </label>
          </div>
          {(opts.brandKitId || opts.format) && <p className="-mt-1 text-xs text-muted-foreground">O kit e o formato valem só para estes arquivos: os projetos salvos não mudam, e os vídeos gerados ficam na Biblioteca como versões separadas.</p>}

          {warnings.map((w) => (
            <p key={w} className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs" role="note" data-testid="export-warning">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {w}
            </p>
          ))}
          <div className="grid gap-1">
            {desktopOnly && (
              <p className="rounded-md border border-warning/40 bg-warning/10 p-2 text-sm" role="status" data-testid="export-desktop-only">
                Durante o beta, a exportação em lote está disponível só no computador. No celular, exporte um projeto por vez pelo Studio.
              </p>
            )}
            {limits?.mobile && !desktopOnly && (
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={mobileOk} onChange={(e) => setMobileOk(e.target.checked)} data-testid="export-mobile-ok" />
                Entendo que no celular é experimental e quero tentar mesmo assim
              </label>
            )}
            {flagged && (
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={capsOk} onChange={(e) => setCapsOk(e.target.checked)} data-testid="export-caps-ok" />
                Revisei as legendas marcadas (palavras que a transcrição pode ter ouvido errado)
              </label>
            )}
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={rights} onChange={(e) => setRights(e.target.checked)} data-testid="export-rights" />
              Tenho os direitos de uso destes vídeos, músicas e imagens
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" disabled={!canStart} onClick={start} data-testid="export-start">
              <Play /> Exportar {chosen.length || ""} vídeo{chosen.length === 1 ? "" : "s"}
            </Button>
            {chosen.length > 0 && (
              <span className={cn("text-xs", overStorage ? "text-destructive" : "text-muted-foreground")} data-testid="export-estimate">
                Estimativa: até {formatBytes(estBytes)}
                {storageFreeBytes != null ? ` · espaço livre ${formatBytes(storageFreeBytes)}` : ""}
                {overStorage ? " — não cabe: escolha menos vídeos ou 720p." : ""}
              </span>
            )}
            {queue && summary && summary.pending > 0 && <span className="text-xs text-muted-foreground">Começar uma nova fila substitui a atual.</span>}
          </div>
        </section>
      )}
      {!canEdit && <p className="text-sm text-muted-foreground">Exportar exige o papel de editor.</p>}
    </div>
  );
}
