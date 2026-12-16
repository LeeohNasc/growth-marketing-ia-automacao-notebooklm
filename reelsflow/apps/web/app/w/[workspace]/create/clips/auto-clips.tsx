"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, FileUp, Loader2, Play, Scissors, Send, Wand2, X } from "lucide-react";
import {
  CAPTION_PRESET_IDS,
  classifyImportUrl,
  CAPTION_PRESET_LABEL,
  CLIP_SCORE_DISCLAIMER,
  CLIP_DESTINATIONS,
  CLIP_DESTINATION_SPEC,
  CLIP_TARGETS,
  type ClipDestination,
  TRANSCRIBE_LANGUAGES,
  adjustCandidate,
  buildClipProject,
  findClipCandidates,
  mergeWithFallback,
  parseSrt,
  type CaptionPreset,
  type ClipCandidate,
  type ClipTarget,
  type TranscribeLanguage,
  type TranscriptSegment,
} from "@reelsflow/domain";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";
import { uploadToLibrary } from "@/lib/split/library";
import { SplitRenderError } from "@/lib/split/render";
import { createClient } from "@/lib/supabase/client";
import { probeStudioSource, renderStudioVideo } from "@/lib/studio/render";
import { transcribeMedia } from "@/lib/studio/transcribe-client";
import { analyzeClipsWithAi } from "@/lib/studio/clips-ai-client";
import type { Json } from "@/lib/database.types";
import { cn } from "@/lib/utils";
import { getPlaybackUrlAction } from "../../library/actions";
import { SmartImport } from "@/components/smart-import";

export type ClipSourceVideo = { id: string; name: string; durationS: number | null; hasAudio: boolean | null; status: string };

type Phase = "idle" | "queued" | "rendering" | "uploading" | "done" | "error" | "canceled";
type Job = { phase: Phase; progress: number; message?: string; projectId?: string; mediaId?: string; url?: string };
type Item = { c: ClipCandidate; approved: boolean; offsetX: number };

const LANG_LABEL: Record<TranscribeLanguage, string> = { pt: "Português", en: "Inglês", es: "Espanhol" };
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** Cortes gerados em sequência (um por vez): memória e CPU sob controle em aparelhos modestos. */
const MAX_BATCH = 10;

export function AutoClips({ slug, workspaceId, userId, canEdit, videos, captionsAvailable, aiAvailable = false, initialMediaId, maxBytes }: { slug: string; workspaceId: string; userId: string; canEdit: boolean; videos: ClipSourceVideo[]; captionsAvailable: boolean; aiAvailable?: boolean; initialMediaId?: string; maxBytes: number }) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  // Smart Import: vídeo importado → espera o worker analisar → seleciona → (opcional) transcreve e sugere cortes
  const [sourceMode, setSourceMode] = useState<"library" | "youtube" | "link">(videos.length ? "library" : "link");
  const [linkKind, setLinkKind] = useState<string | null>(null);
  const [imported, setImported] = useState<string | null>(null);
  const pendingImport = useRef<string | null>(null);
  const [autoRun, setAutoRun] = useState(true);
  const autoStage = useRef<"transcribe" | "cuts" | null>(null);
  const autoHandled = useRef<string | null>(null); // um vídeo importado dispara o processamento uma única vez
  const [mediaId, setMediaId] = useState<string>((initialMediaId && videos.some((v) => v.id === initialMediaId) ? initialMediaId : videos[0]?.id) ?? "");
  const video = videos.find((v) => v.id === mediaId) ?? null;
  const sourceReady = video?.status === "ready";
  const [lang, setLang] = useState<TranscribeLanguage>("pt");
  const [segments, setSegments] = useState<TranscriptSegment[] | null>(null);
  const [segSource, setSegSource] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<ClipTarget>(30);
  const [useAi, setUseAi] = useState(aiAvailable);
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [withCaptions, setWithCaptions] = useState(true);
  const [preset, setPreset] = useState<CaptionPreset>("bold");
  const [resolution, setResolution] = useState<1920 | 1280>(1920);
  const [destination, setDestination] = useState<ClipDestination>("reels");
  const [jobs, setJobs] = useState<Record<string, Job>>({});
  const [running, setRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const blobRef = useRef<{ id: string; blob: Blob; url: string; durationS: number } | null>(null);
  const videoEl = useRef<HTMLVideoElement>(null);
  const stopAt = useRef<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // trocou de vídeo: zera transcrição e cortes (pertencem ao vídeo anterior)
  const pickVideo = (id: string) => {
    autoStage.current = null;
    stopAt.current = null;
    videoEl.current?.pause();
    videoEl.current?.removeAttribute("src");
    if (videoEl.current) videoEl.current.load();
    if (blobRef.current) URL.revokeObjectURL(blobRef.current.url);
    blobRef.current = null;
    for (const job of Object.values(jobs)) if (job.url) URL.revokeObjectURL(job.url);
    setMediaId(id);
    setSegments(null);
    setSegSource(null);
    setItems([]);
    setJobs({});
    setAiNote(null);
    setError(null);
  };
  const clearLinkSelection = () => {
    pendingImport.current = null;
    setImported(null);
    autoHandled.current = null;
    pickVideo("");
  };
  const chooseSource = (mode: "library" | "youtube" | "link") => {
    if (mode === sourceMode || busy || running) return;
    clearLinkSelection();
    setLinkKind(null);
    setSourceMode(mode);
  };
  const linkChanged = (url: string) => {
    clearLinkSelection();
    setLinkKind(url.trim() ? classifyImportUrl(url).kind : null);
  };
  const linkImported = (id: string) => {
    pendingImport.current = id;
    setImported(id);
  };
  useEffect(() => () => abortRef.current?.abort(), []);

  // importado: aguarda ficar pronto (job 'probe' do worker), atualiza a lista e seleciona
  useEffect(() => {
    if (!imported || sourceMode !== "link") return;
    let stop = false;
    const tick = async () => {
      const { data } = await supabase.from("media_assets").select("status").eq("id", imported).maybeSingle();
      const st = (data as { status?: string } | null)?.status;
      if (stop || pendingImport.current !== imported) return;
      if (st === "ready") {
        if (autoHandled.current === imported) return;
        if (videos.some((v) => v.id === imported && v.status === "ready")) {
          autoHandled.current = imported;
          pickVideo(imported);
          autoStage.current = autoRun && canEdit ? "transcribe" : null;
          pendingImport.current = null;
          setImported(null);
        } else router.refresh();
      } else if (st === "failed") {
        setError("O vídeo importado não pôde ser analisado (formato ou arquivo com problema).");
        pendingImport.current = null;
        setImported(null);
      }
    };
    void tick();
    const t = setInterval(() => void tick(), 4000);
    return () => {
      stop = true;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imported, videos, sourceMode]);

  async function sourceBlob(): Promise<{ blob: Blob; url: string; durationS: number }> {
    if (!sourceReady || !mediaId) throw new SplitRenderError("fetch", "Selecione um arquivo de vídeo pronto para criar cortes.");
    if (blobRef.current?.id === mediaId) return blobRef.current;
    const signed = await getPlaybackUrlAction(slug, mediaId);
    if (!signed) throw new SplitRenderError("fetch", "Vídeo não encontrado na Biblioteca.");
    const res = await fetch(signed);
    if (!res.ok) throw new SplitRenderError("fetch", "Não foi possível baixar o vídeo da Biblioteca.");
    const blob = await res.blob();
    const info = await probeStudioSource(blob);
    if (blobRef.current) URL.revokeObjectURL(blobRef.current.url);
    blobRef.current = { id: mediaId, blob, url: URL.createObjectURL(blob), durationS: info.durationS };
    return blobRef.current;
  }

  async function loadSaved() {
    if (!sourceReady) return;
    setError(null);
    setBusy("Procurando transcrição salva…");
    const { data } = await supabase.from("studio_transcripts").select("segments, language").eq("media_id", mediaId).order("created_at", { ascending: false }).limit(1).maybeSingle();
    setBusy(null);
    const segs = (data as { segments: unknown } | null)?.segments;
    if (!Array.isArray(segs) || !segs.length) return setError("Este vídeo ainda não tem transcrição salva. Use “Transcrever” ou importe um SRT.");
    setSegments(segs as TranscriptSegment[]);
    setSegSource("transcrição salva");
  }

  async function transcribe() {
    if (!video || !sourceReady) return;
    setError(null);
    setBusy("Pedindo a transcrição…");
    const r = await transcribeMedia({
      supabase,
      workspaceId,
      mediaId,
      mediaName: video.name,
      language: lang,
      getBlob: async () => (await sourceBlob()).blob,
      onStep: (st, p) => setBusy(st === "extracting" ? `Extraindo o áudio… ${Math.round((p ?? 0) * 100)}%` : st === "uploading" ? "Enviando o áudio…" : st === "waiting" ? "Analisando o áudio…" : "Transcrevendo…"),
    });
    setBusy(null);
    if (!r.ok) return setError(r.message);
    if (!r.segments.length) return setError("Nenhuma fala encontrada no vídeo.");
    setSegments(r.segments);
    setSegSource(r.cached ? "transcrição salva" : "transcrição");
  }

  async function importSrt(file: File) {
    if (!sourceReady) return;
    setError(null);
    if (file.size > 2_000_000) return setError("Arquivo grande demais (máximo 2 MB).");
    setBusy("Lendo o SRT…");
    try {
      const r = parseSrt(await file.text());
      if (!r.ok || !r.cues.length) return setError("Não foi possível ler o arquivo SRT.");
      setSegments(r.cues.map((c) => ({ s: c.s, e: c.e, t: c.t })));
      setSegSource(`SRT (${r.cues.length} trechos)`);
    } catch {
      setError("Não foi possível ler o arquivo SRT.");
    } finally {
      setBusy(null);
    }
  }

  async function findCuts() {
    if (!segments || !sourceReady) return;
    setError(null);
    setBusy("Baixando o vídeo para a prévia…");
    try {
      const src = await sourceBlob();
      // mais sugestões para vídeos mais longos (1 a cada ~3 min de fala), entre 8 e 20
      const maxTotal = Math.max(8, Math.min(20, Math.round(src.durationS / 180)));
      const heuristic = findClipCandidates(segments, { mediaDurationS: src.durationS, target, max: maxTotal, language: lang });
      let found = heuristic;
      setAiNote(null);
      if (aiAvailable && useAi) {
        const ctl = new AbortController();
        abortRef.current = ctl;
        setAnalyzing(true);
        const ai = await analyzeClipsWithAi({
          workspaceId, mediaId, target, language: lang, segments, maxTotal, signal: ctl.signal,
          onProgress: (d, n) => setBusy(n > 1 ? `Analisando com IA: parte ${Math.min(d + 1, n)} de ${n}…` : "Analisando a transcrição com IA…"),
        });
        setAnalyzing(false);
        abortRef.current = null;
        const okW = ai.windows.filter((w) => w.ok).length;
        found = mergeWithFallback(ai.candidates, heuristic, maxTotal);
        const fromAi = found.filter((c) => c.source === "ai").length;
        const failed = ai.windows.filter((w) => !w.ok);
        setAiNote(
          okW === 0
            ? `IA indisponível (${failed[0]?.message ?? "cancelada"}) — usando a seleção automática.`
            : `${fromAi} sugestão(ões) da IA${found.length > fromAi ? ` + ${found.length - fromAi} da seleção automática` : ""} · ${okW} de ${ai.windows.length} parte(s) analisada(s)${failed.length ? ` (${failed.length} com falha: ${failed.map((w) => `${fmt(w.startS)}–${fmt(w.endS)}`).join(", ")})` : ""}.`,
        );
      }
      setItems(found.map((c) => ({ c, approved: false, offsetX: 0 })));
      setJobs({});
      if (!found.length) setError("Nenhum trecho com fala suficiente para essa duração. Tente uma duração menor.");
    } catch (e) {
      setError(e instanceof SplitRenderError ? e.message : "Falha ao preparar o vídeo.");
    } finally {
      setBusy(null);
      setAnalyzing(false);
    }
  }

  useEffect(() => {
    if (autoStage.current === "transcribe" && video && video.status === "ready" && !busy) {
      autoStage.current = "cuts";
      void transcribe();
    } else if (autoStage.current === "cuts" && segments && !busy) {
      autoStage.current = null;
      void findCuts();
    } else if (autoStage.current === "cuts" && error) autoStage.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaId, video?.status, segments, busy, error]);

  function preview(c: ClipCandidate) {
    const v = videoEl.current;
    if (!v || !sourceReady || blobRef.current?.id !== mediaId) return;
    if (v.src !== blobRef.current.url) v.src = blobRef.current.url;
    v.currentTime = c.startS;
    stopAt.current = c.endS;
    void v.play();
  }

  const update = (id: string, f: (x: Item) => Item) => setItems((xs) => xs.map((x) => (x.c.id === id ? f(x) : x)));
  const adjust = (id: string, patch: { startS?: number; endS?: number }) => {
    if (!segments || !blobRef.current) return;
    const d = blobRef.current.durationS;
    update(id, (x) => ({ ...x, c: adjustCandidate(x.c, patch, segments, d) }));
  };

  const approved = items.filter((x) => x.approved);

  async function generate() {
    if (!sourceReady || !approved.length || !segments || running) return;
    const list = approved.slice(0, MAX_BATCH);
    const ac = new AbortController();
    abortRef.current = ac;
    setRunning(true);
    setJobs(Object.fromEntries(list.map((x) => [x.c.id, { phase: "queued", progress: 0 } as Job])));
    const set = (id: string, j: Partial<Job>) => setJobs((s) => ({ ...s, [id]: { ...(s[id] ?? { phase: "queued", progress: 0 }), ...j } }));
    let src: { blob: Blob; durationS: number };
    try {
      src = await sourceBlob();
    } catch (e) {
      setRunning(false);
      return setError(e instanceof SplitRenderError ? e.message : "Falha ao baixar o vídeo.");
    }
    for (const x of list) {
      if (ac.signal.aborted) {
        set(x.c.id, { phase: "canceled" });
        continue;
      }
      const p = buildClipProject({
        candidate: x.c,
        mediaId,
        sourceDurationS: src.durationS,
        offsetX: x.offsetX,
        destination,
        captions: withCaptions ? { segments, language: lang, preset } : null,
      });
      let projectId: string | undefined;
      try {
        set(x.c.id, { phase: "rendering", progress: 0 });
        const row: { workspace_id: string; created_by: string; title: string; config: Json; captions?: Json } = {
          workspace_id: workspaceId,
          created_by: userId,
          title: p.title,
          config: JSON.parse(JSON.stringify(p.config)) as Json,
        };
        if (captionsAvailable && p.captions) row.captions = JSON.parse(JSON.stringify(p.captions)) as Json;
        const ins = await supabase.from("studio_projects").insert(row).select("id").single();
        if (ins.error || !ins.data) throw new SplitRenderError("create", "Não foi possível criar o projeto do corte.");
        projectId = ins.data.id;
        set(x.c.id, { projectId });
        await supabase.rpc("set_studio_render_state", { p_project: projectId, p_state: "rendering" });
        const r = await renderStudioVideo(p.config, { [mediaId]: src.blob }, { resolution, quality: "high", captions: p.captions, signal: ac.signal, onProgress: (v) => set(x.c.id, { progress: v }) });
        const url = URL.createObjectURL(r.blob);
        set(x.c.id, { phase: "uploading", progress: 1, url });
        const { mediaId: out } = await uploadToLibrary(supabase, { workspaceId, blob: r.blob, name: p.title, thumbnail: r.thumbnail });
        const at = await supabase.rpc("attach_studio_render", { p_project: projectId, p_media: out });
        if (at.error) throw new SplitRenderError("attach", "O vídeo foi para a Biblioteca, mas não foi possível ligá-lo ao projeto.");
        set(x.c.id, { phase: "done", mediaId: out });
      } catch (e) {
        const canceled = ac.signal.aborted || (e instanceof SplitRenderError && e.code === "canceled");
        const message = e instanceof SplitRenderError ? e.message : "Falha inesperada ao gerar o corte.";
        if (projectId) await supabase.rpc("set_studio_render_state", { p_project: projectId, p_state: canceled ? "draft" : "error", p_error: message });
        set(x.c.id, canceled ? { phase: "canceled" } : { phase: "error", message });
      }
    }
    abortRef.current = null;
    setRunning(false);
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]" data-testid="auto-clips">
      <section className="grid content-start gap-3 rounded-xl border bg-card p-3" aria-label="Vídeo e transcrição">
        <h2 className="text-sm font-semibold">1. Vídeo</h2>
        <div className="grid grid-cols-3 gap-1" role="group" aria-label="Origem do vídeo">
          <Button type="button" size="sm" variant={sourceMode === "library" ? "default" : "outline"} aria-pressed={sourceMode === "library"} disabled={Boolean(busy) || running} onClick={() => chooseSource("library")}>Biblioteca</Button>
          <Button type="button" size="sm" variant={sourceMode === "youtube" ? "default" : "outline"} aria-pressed={sourceMode === "youtube"} disabled={Boolean(busy) || running} onClick={() => chooseSource("youtube")}>YouTube</Button>
          <Button type="button" size="sm" variant={sourceMode === "link" ? "default" : "outline"} aria-pressed={sourceMode === "link"} disabled={Boolean(busy) || running} onClick={() => chooseSource("link")}>Outro link</Button>
        </div>
        {sourceMode === "library" ? (
          <>
            <NativeSelect value={mediaId} onChange={(e) => pickVideo(e.target.value)} disabled={Boolean(busy) || running} aria-label="Vídeo da Biblioteca">
              <option value="">Selecione um vídeo</option>
              {videos.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                  {v.durationS ? ` (${fmt(v.durationS)})` : ""}
                </option>
              ))}
            </NativeSelect>
            {!videos.length && <p className="text-xs text-muted-foreground">Envie um vídeo na <Link href={`/w/${slug}/library`} className="underline">Biblioteca</Link> ou importe por link.</p>}
          </>
        ) : (
          <div className="grid gap-2 rounded-lg border p-2">
            <SmartImport key={sourceMode} slug={slug} workspaceId={workspaceId} canEdit={canEdit} maxBytes={maxBytes} sourceFilter={sourceMode === "youtube" ? "youtube" : "file"} disabled={Boolean(busy) || running} onUrlChange={linkChanged} onImported={linkImported} />
            {sourceMode === "link" && linkKind !== "youtube" && (
              <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <input type="checkbox" checked={autoRun} disabled={Boolean(busy) || running} onChange={(e) => setAutoRun(e.target.checked)} className="size-3.5 accent-[var(--primary)]" />
                Ao terminar, transcrever e sugerir cortes automaticamente (usa a cota de transcrição)
              </label>
            )}
            {imported && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" aria-hidden /> Analisando o vídeo importado…</p>}
            {video && <p className="text-xs font-medium text-success">Vídeo selecionado: {video.name}</p>}
          </div>
        )}
        {!sourceReady && <Alert className="text-xs">{sourceMode === "youtube" ? (linkKind === "youtube" ? "Link do YouTube reconhecido. Para gerar cortes, é necessário o arquivo original autorizado. Nenhum vídeo da Biblioteca foi selecionado." : "Cole o link do YouTube para identificar o vídeo.") : "Selecione ou importe um vídeo antes de transcrever e gerar cortes."}</Alert>}
        {video?.hasAudio === false && <p className="text-xs text-warning">Este vídeo não tem áudio: não há fala para analisar.</p>}

        <h2 className="pt-1 text-sm font-semibold">2. Transcrição</h2>
        <label className="grid gap-1 text-[11px] text-muted-foreground">
          Idioma falado
          <NativeSelect value={lang} onChange={(e) => setLang(TRANSCRIBE_LANGUAGES.find((l) => l === e.target.value) ?? "pt")} disabled={running}>
            {TRANSCRIBE_LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {LANG_LABEL[l]}
              </option>
            ))}
          </NativeSelect>
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={() => void transcribe()} disabled={!sourceReady || !canEdit || Boolean(busy) || running}>
            <Wand2 aria-hidden /> Transcrever
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => void loadSaved()} disabled={!sourceReady || Boolean(busy) || running}>
            Usar salva
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => fileRef.current?.click()} disabled={!sourceReady || Boolean(busy) || running}>
            <FileUp aria-hidden /> Importar SRT
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".srt,application/x-subrip,text/plain"
            className="hidden"
            data-testid="clips-srt-input"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void importSrt(f);
            }}
          />
        </div>
        {segSource && segments && (
          <p className="text-xs text-success" data-testid="clips-transcript-ok">
            Pronto: {segSource}, {segments.length} trechos.
          </p>
        )}

        <h2 className="pt-1 text-sm font-semibold">3. Cortes</h2>
        <label className="grid gap-1 text-[11px] text-muted-foreground">
          Duração aproximada
          <NativeSelect value={String(target)} onChange={(e) => setTarget((CLIP_TARGETS.find((x) => String(x) === e.target.value) ?? 30) as ClipTarget)} disabled={running}>
            {CLIP_TARGETS.map((x) => (
              <option key={x} value={x}>
                {x} s
              </option>
            ))}
          </NativeSelect>
        </label>
        <Button type="button" onClick={() => void findCuts()} disabled={!sourceReady || !segments || Boolean(busy) || running} data-testid="clips-find">
          <Scissors aria-hidden /> Encontrar cortes
        </Button>
        {aiAvailable ? (
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} disabled={running || Boolean(busy)} data-testid="clips-use-ai" />
            Analisar com IA (usa a cota de IA do workspace)
          </label>
        ) : null}
        <p className="text-[11px] text-muted-foreground">
          {aiAvailable
            ? "A IA sugere trechos pela transcrição; os tempos são conferidos e encaixados em frases inteiras. Se a IA falhar, a seleção automática assume."
            : "A seleção usa a transcrição: frases inteiras, começo forte, ritmo de fala e final compreensível. A análise por IA está desligada neste ambiente."}
        </p>
        {aiNote && <p className="text-[11px] text-muted-foreground" data-testid="clips-ai-note">{aiNote}</p>}
        {busy && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
            <Loader2 className="size-3.5 animate-spin" aria-hidden /> {busy}
            {analyzing && (
              <Button type="button" size="sm" variant="ghost" onClick={() => abortRef.current?.abort()} data-testid="clips-ai-cancel">
                Cancelar
              </Button>
            )}
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
            {error}
          </p>
        )}
      </section>

      <section className="grid content-start gap-3" aria-label="Cortes sugeridos">
        <video ref={videoEl} className={cn("max-h-64 w-full rounded-lg bg-black", !items.length && "hidden")} controls playsInline onTimeUpdate={(e) => {
          if (stopAt.current !== null && e.currentTarget.currentTime >= stopAt.current) {
            e.currentTarget.pause();
            stopAt.current = null;
          }
        }} />
        {items.length > 0 && <p className="text-[11px] text-muted-foreground">{CLIP_SCORE_DISCLAIMER}</p>}
        {!sourceReady && <div className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground" data-testid="clips-source-empty">{sourceMode === "youtube" ? "Aguardando o arquivo original do vídeo escolhido. O YouTube não disponibiliza o MP4 por este link." : "Os cortes aparecerão aqui após selecionar o arquivo do vídeo escolhido."}</div>}
        <ul className="grid gap-2" data-testid="clips-list">
          {items.map((x) => {
            const j = jobs[x.c.id];
            return (
              <li key={x.c.id} className={cn("grid gap-2 rounded-xl border bg-card p-3", x.approved && "border-primary")}>
                <div className="flex flex-wrap items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{x.c.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {fmt(x.c.startS)}–{fmt(x.c.endS)} · {Math.round(x.c.durationS)} s · nota {x.c.score}/100 · {x.c.source === "ai" ? "IA" : "automático"}
                    </p>
                    <p className="text-xs text-muted-foreground">{x.c.reason}</p>
                  </div>
                  <Button type="button" size="sm" variant="ghost" onClick={() => preview(x.c)} aria-label="Ver trecho">
                    <Play aria-hidden />
                  </Button>
                  <Button type="button" size="sm" variant={x.approved ? "default" : "outline"} onClick={() => update(x.c.id, (y) => ({ ...y, approved: !y.approved }))} disabled={running} aria-pressed={x.approved}>
                    <Check aria-hidden /> {x.approved ? "Aprovado" : "Aprovar"}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setItems((xs) => xs.filter((y) => y.c.id !== x.c.id))} disabled={running} aria-label="Descartar">
                    <X aria-hidden />
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                  <label className="flex items-center gap-1">
                    Início (s)
                    <input type="number" step={0.5} defaultValue={x.c.startS} key={`s${x.c.startS}`} disabled={running} className="w-20 rounded border bg-background px-1 py-0.5 tabular-nums" onBlur={(e) => adjust(x.c.id, { startS: Number(e.target.value) })} />
                  </label>
                  <label className="flex items-center gap-1">
                    Fim (s)
                    <input type="number" step={0.5} defaultValue={x.c.endS} key={`e${x.c.endS}`} disabled={running} className="w-20 rounded border bg-background px-1 py-0.5 tabular-nums" onBlur={(e) => adjust(x.c.id, { endS: Number(e.target.value) })} />
                  </label>
                  <label className="flex items-center gap-1">
                    Enquadramento
                    <input type="range" min={-1} max={1} step={0.05} value={x.offsetX} disabled={running} onChange={(e) => update(x.c.id, (y) => ({ ...y, offsetX: Number(e.target.value) }))} className="accent-[var(--color-primary)]" aria-label="Posição horizontal do enquadramento" />
                    <span className="tabular-nums">{x.offsetX === 0 ? "centro" : x.offsetX < 0 ? "esq." : "dir."}</span>
                  </label>
                </div>
                {j && (
                  <div className="grid gap-1 text-xs" aria-live="polite">
                    {(j.phase === "rendering" || j.phase === "uploading") && (
                      <div className="h-1.5 overflow-hidden rounded bg-muted">
                        <div className="h-full bg-primary" style={{ width: `${Math.round(j.progress * 100)}%` }} />
                      </div>
                    )}
                    <span className={cn(j.phase === "error" ? "text-destructive" : "text-muted-foreground")}>
                      {j.phase === "queued" ? "Na fila" : j.phase === "rendering" ? `Gerando… ${Math.round(j.progress * 100)}%` : j.phase === "uploading" ? "Enviando para a Biblioteca…" : j.phase === "done" ? "Pronto na Biblioteca" : j.phase === "canceled" ? "Cancelado" : j.message}
                    </span>
                    {j.phase === "done" && (
                      <div className="flex flex-wrap gap-2">
                        {j.url && (
                          <Button asChild size="sm" variant="outline">
                            <a href={j.url} download={`${x.c.title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "corte"}.mp4`}>
                              <Download aria-hidden /> Baixar
                            </a>
                          </Button>
                        )}
                        {j.projectId && (
                          <Button asChild size="sm" variant="outline">
                            <Link href={`/w/${slug}/create/studio/${j.projectId}`}>Editar no Studio</Link>
                          </Button>
                        )}
                        {j.mediaId && (
                          <Button asChild size="sm">
                            <Link href={`/w/${slug}/create/quick?media=${j.mediaId}`}>
                              <Send aria-hidden /> Enviar ao Composer
                            </Link>
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        {items.length > 0 && (
          <div className="grid gap-2 rounded-xl border bg-card p-3">
            <h2 className="text-sm font-semibold">4. Gerar MP4 (9:16)</h2>
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={withCaptions} onChange={(e) => setWithCaptions(e.target.checked)} disabled={running} /> Legendas no vídeo
              </label>
              <label className="flex items-center gap-1.5">
                Estilo
                <NativeSelect value={preset} onChange={(e) => setPreset(e.target.value as CaptionPreset)} disabled={running || !withCaptions}>
                  {CAPTION_PRESET_IDS.map((p) => (
                    <option key={p} value={p}>
                      {CAPTION_PRESET_LABEL[p]}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <label className="flex items-center gap-1.5">
                Destino
                <NativeSelect value={destination} onChange={(e) => setDestination((CLIP_DESTINATIONS.find((d) => d === e.target.value) ?? "reels") as ClipDestination)} disabled={running} data-testid="clips-destination">
                  {CLIP_DESTINATIONS.map((d) => (
                    <option key={d} value={d}>
                      {CLIP_DESTINATION_SPEC[d].label}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <label className="flex items-center gap-1.5">
                Resolução
                <NativeSelect value={String(resolution)} onChange={(e) => setResolution(e.target.value === "1280" ? 1280 : 1920)} disabled={running}>
                  <option value="1920">Alta (1080p)</option>
                  <option value="1280">Média (720p)</option>
                </NativeSelect>
              </label>
            </div>
            {!captionsAvailable && withCaptions && <p className="text-[11px] text-muted-foreground">As legendas entram no MP4; para editá-las depois no Studio, este ambiente precisa da atualização do banco.</p>}
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={() => void generate()} disabled={!sourceReady || !canEdit || running || !approved.length} data-testid="clips-generate">
                {running ? <Loader2 className="animate-spin" aria-hidden /> : <Scissors aria-hidden />}
                {approved.length ? `Gerar ${Math.min(approved.length, MAX_BATCH)} ${approved.length === 1 ? "corte" : "cortes"}` : "Aprove ao menos um corte"}
              </Button>
              {running && (
                <Button type="button" variant="outline" onClick={() => abortRef.current?.abort()}>
                  Cancelar
                </Button>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">Os cortes são gerados no seu navegador, um por vez; mantenha a aba aberta. Nada é publicado automaticamente.</p>
          </div>
        )}
      </section>
    </div>
  );
}
