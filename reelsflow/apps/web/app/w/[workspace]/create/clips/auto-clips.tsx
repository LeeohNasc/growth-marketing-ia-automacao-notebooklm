"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Check, Download, FileUp, FolderOpen, Link2, Loader2, Play, Scissors, Search, Send, Upload, Wand2, X } from "lucide-react";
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
  estimateStudioExportBytes,
  findClipCandidates,
  mergeWithFallback,
  parseSrt,
  type CaptionPreset,
  type ClipCandidate,
  type ClipTarget,
  type TranscribeLanguage,
  type TranscriptSegment,
} from "@reelsflow/domain";
import { Stepper } from "@/components/composer/composer-ui";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { MAX_SPLIT_BYTES, uploadToLibrary } from "@/lib/split/library";
import { SplitRenderError } from "@/lib/split/render";
import { createClient } from "@/lib/supabase/client";
import { probeStudioSource, renderStudioVideo } from "@/lib/studio/render";
import { extractedAudioFor, transcribeMedia } from "@/lib/studio/transcribe-client";
import { analyzeClipsWithAi } from "@/lib/studio/clips-ai-client";
import type { Json } from "@/lib/database.types";
import { cn } from "@/lib/utils";
import { getPlaybackUrlAction } from "../../library/actions";
import { SmartImport } from "@/components/smart-import";
import { Uploader } from "../../upload/uploader";

export type ClipSourceVideo = { id: string; name: string; durationS: number | null; hasAudio: boolean | null; status: string; thumbUrl?: string | null };
type SourceMode = "library" | "youtube" | "link";

const WIDE = "(min-width: 1024px)";
const subscribeWide = (cb: () => void) => {
  const mq = window.matchMedia(WIDE);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};
/** true no layout de duas colunas (lg); no servidor assume desktop. */
const useWide = () => useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => true);

/** Ícone minimalista do YouTube (o lucide não traz marcas). */
function YouTubeIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" className={className} aria-hidden>
      <rect x="2.5" y="5" width="19" height="14" rx="4" />
      <path d="m10 9.2 5 2.8-5 2.8z" fill="currentColor" />
    </svg>
  );
}
const SOURCES: { id: SourceMode; label: string; Icon: (p: { className?: string }) => React.ReactNode }[] = [
  { id: "library", label: "Biblioteca ou upload", Icon: FolderOpen },
  { id: "link", label: "Drive, Dropbox ou URL", Icon: Link2 },
  { id: "youtube", label: "YouTube (referência)", Icon: YouTubeIcon },
];
const ORIGIN_LABEL: Record<string, string> = { library: "Biblioteca", gdrive: "Importado do Google Drive", dropbox: "Importado do Dropbox", direct: "Importado por link direto" };
const norm = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

type Phase = "idle" | "queued" | "rendering" | "uploading" | "done" | "error" | "canceled";
type Job = { phase: Phase; progress: number; message?: string; projectId?: string; mediaId?: string; url?: string };
type Item = { c: ClipCandidate; approved: boolean; offsetX: number };

const LANG_LABEL: Record<TranscribeLanguage, string> = { pt: "Português", en: "Inglês", es: "Espanhol" };
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** Cortes gerados em sequência (um por vez): memória e CPU sob controle em aparelhos modestos. */
/** Rótulo editorial a partir da nota (clareza, gancho, contexto). Não é previsão de alcance. */
const editorialLabel = (score: number) => (score >= 75 ? "destaque forte" : score >= 55 ? "bom trecho" : "trecho regular");
const MAX_BATCH = 10;

export function AutoClips({ slug, workspaceId, userId, canEdit, videos, captionsAvailable, aiAvailable = false, initialMediaId, maxBytes }: { slug: string; workspaceId: string; userId: string; canEdit: boolean; videos: ClipSourceVideo[]; captionsAvailable: boolean; aiAvailable?: boolean; initialMediaId?: string; maxBytes: number }) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const isWide = useWide();
  // Smart Import: vídeo importado → espera o worker analisar → seleciona → (opcional) transcreve e sugere cortes
  const [sourceMode, setSourceMode] = useState<SourceMode>("library");
  const [origin, setOrigin] = useState<string>("library");
  const [query, setQuery] = useState("");
  const [uploadOpen, setUploadOpen] = useState(!videos.length);
  // cada troca de vídeo/origem abre uma nova "época": respostas de chamadas antigas são descartadas
  const epoch = useRef(0);
  const [linkKind, setLinkKind] = useState<string | null>(null);
  const [imported, setImported] = useState<string | null>(null);
  const pendingImport = useRef<string | null>(null);
  const [autoRun, setAutoRun] = useState(true);
  const autoStage = useRef<"transcribe" | "cuts" | null>(null);
  const autoHandled = useRef<string | null>(null); // um vídeo importado dispara o processamento uma única vez
  const [mediaId, setMediaId] = useState<string>((initialMediaId && videos.some((v) => v.id === initialMediaId) ? initialMediaId : videos[0]?.id) ?? "");
  const video = videos.find((v) => v.id === mediaId) ?? null;
  const sourceReady = video?.status === "ready";
  const libraryList = useMemo(() => (query.trim() ? videos.filter((v) => norm(v.name).includes(norm(query.trim()))) : videos), [videos, query]);
  const [lang, setLang] = useState<TranscribeLanguage>("pt");
  const [segments, setSegments] = useState<TranscriptSegment[] | null>(null);
  const [segSource, setSegSource] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<ClipTarget>(30);
  const [useAi, setUseAi] = useState(aiAvailable);
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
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
  const pickVideo = (id: string, from = "library") => {
    epoch.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(null);
    setAnalyzing(false);
    setOrigin(from);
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
  const chooseSource = (mode: SourceMode) => {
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
          pickVideo(imported, linkKind ?? "direct");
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
    const e = epoch.current;
    const signed = await getPlaybackUrlAction(slug, mediaId);
    if (!signed) throw new SplitRenderError("fetch", "Vídeo não encontrado na Biblioteca.");
    const res = await fetch(signed);
    if (!res.ok) throw new SplitRenderError("fetch", "Não foi possível baixar o vídeo da Biblioteca.");
    const blob = await res.blob();
    const info = await probeStudioSource(blob);
    if (e !== epoch.current) throw new SplitRenderError("canceled", "O vídeo foi trocado.");
    if (blobRef.current) URL.revokeObjectURL(blobRef.current.url);
    blobRef.current = { id: mediaId, blob, url: URL.createObjectURL(blob), durationS: info.durationS };
    return blobRef.current;
  }

  async function loadSaved() {
    if (!sourceReady) return;
    setError(null);
    setBusy("Procurando transcrição salva…");
    const e = epoch.current;
    // a transcrição pode estar no vídeo ou no áudio extraído dele (MOV ou acima de 24 MB)
    const ids = [mediaId, extractedAudioFor(mediaId)].filter((x): x is string => !!x);
    const { data } = await supabase.from("studio_transcripts").select("segments, language").in("media_id", ids).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (e !== epoch.current) return;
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
    const e = epoch.current;
    const ctl = new AbortController();
    abortRef.current = ctl;
    setTranscribing(true);
    const r = await transcribeMedia({
      signal: ctl.signal,
      supabase,
      workspaceId,
      mediaId,
      mediaName: video.name,
      language: lang,
      getBlob: async () => (await sourceBlob()).blob,
      onStep: (st, p) => e === epoch.current && setBusy(st === "extracting" ? `Extraindo o áudio… ${Math.round((p ?? 0) * 100)}%` : st === "uploading" ? "Enviando o áudio…" : st === "waiting" ? "Analisando o áudio…" : "Transcrevendo…"),
    });
    if (abortRef.current === ctl) abortRef.current = null;
    setTranscribing(false);
    if (e !== epoch.current) return;
    setBusy(null);
    if (!r.ok) return r.code === "canceled" ? undefined : setError(r.message);
    if (!r.segments.length) return setError("Nenhuma fala encontrada no vídeo.");
    setSegments(r.segments);
    setSegSource(r.cached ? "transcrição salva" : "transcrição");
  }

  async function importSrt(file: File) {
    if (!sourceReady) return;
    setError(null);
    if (file.size > 2_000_000) return setError("Arquivo grande demais (máximo 2 MB).");
    setBusy("Lendo as legendas…");
    try {
      const r = parseSrt(await file.text());
      if (!r.ok || !r.cues.length) return setError("Não foi possível ler o arquivo de legendas (SRT ou VTT).");
      setSegments(r.cues.map((c) => ({ s: c.s, e: c.e, t: c.t })));
      setSegSource(`SRT (${r.cues.length} trechos)`);
    } catch {
      setError("Não foi possível ler o arquivo de legendas (SRT ou VTT).");
    } finally {
      setBusy(null);
    }
  }

  async function findCuts() {
    if (!segments || !sourceReady) return;
    setError(null);
    setBusy("Baixando o vídeo para a prévia…");
    const e = epoch.current;
    const live = () => e === epoch.current;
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
          onProgress: (d, n) => live() && setBusy(n > 1 ? `Analisando com IA: parte ${Math.min(d + 1, n)} de ${n}…` : "Analisando a transcrição com IA…"),
        });
        if (!live()) return;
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
    } catch (err) {
      if (live()) setError(err instanceof SplitRenderError ? err.message : "Falha ao preparar o vídeo.");
    } finally {
      if (live()) {
        setBusy(null);
        setAnalyzing(false);
      }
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

  async function preview(c: ClipCandidate) {
    const v = videoEl.current;
    if (!v || !sourceReady) return;
    if (blobRef.current?.id !== mediaId) {
      // o vídeo ainda não foi baixado (ex.: cortes vindos de transcrição salva): baixa agora em vez de não fazer nada
      setBusy("Carregando o vídeo para a prévia…");
      try {
        await sourceBlob();
      } catch (e) {
        setBusy(null);
        return setError(e instanceof SplitRenderError ? e.message : "Não foi possível carregar o vídeo para a prévia.");
      }
      setBusy(null);
    }
    if (!blobRef.current) return;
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
        // corte longo em 1080p pode passar de 50 MB: usa qualidade média antes de renderizar, em vez de falhar no envio
        const clipQuality = estimateStudioExportBytes(x.c.endS - x.c.startS, resolution, "high") <= MAX_SPLIT_BYTES ? "high" : "medium";
        const r = await renderStudioVideo(p.config, { [mediaId]: src.blob }, { resolution, quality: clipQuality, captions: p.captions, signal: ac.signal, onProgress: (v) => set(x.c.id, { progress: v }) });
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

  // vídeo selecionado / instruções de importação: no celular logo após a etapa 1 (antes das etapas bloqueadas); no desktop na coluna da direita
  const statusCard = (
video ? (
          <div className="flex items-center gap-3 rounded-xl border border-primary/40 bg-card p-3" data-testid="clips-selected" data-media-id={video.id}>
            <span className="grid h-12 w-20 shrink-0 place-items-center overflow-hidden rounded bg-muted">
              {video.thumbUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={video.thumbUrl} alt="" className="size-full object-cover" />
              ) : (
                <Play className="size-4 text-muted-foreground" aria-hidden />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] text-muted-foreground">Vídeo que será processado</p>
              <p className="truncate text-sm font-medium" data-testid="clips-selected-name">{video.name}</p>
              <p className="text-[11px] text-muted-foreground">{[ORIGIN_LABEL[origin] ?? "Biblioteca", video.durationS ? fmt(video.durationS) : null, sourceReady ? null : "analisando…"].filter(Boolean).join(" · ")}</p>
            </div>
          </div>
        ) : sourceMode === "youtube" && linkKind === "youtube" ? (
          <div className="grid gap-3 rounded-xl border bg-card p-4 text-sm" data-testid="clips-youtube-waiting">
            <p className="font-semibold">Vídeo do YouTube identificado (somente referência)</p>
            <p className="text-xs text-muted-foreground">O Zellon AI não baixa vídeos do YouTube. Para criar cortes, use o arquivo original (vídeos do seu canal ou com autorização):</p>
            <ol className="grid list-decimal gap-1 pl-5 text-xs text-muted-foreground">
              <li>No YouTube Studio, abra <span className="text-foreground">Conteúdo</span>, clique em <span className="text-foreground">⋮</span> no vídeo e escolha <span className="text-foreground">Baixar</span>.</li>
              <li>Envie o arquivo para a Biblioteca ou coloque no Google Drive/Dropbox e cole o link em “Drive, Dropbox ou URL”.</li>
            </ol>
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm" variant="outline">
                <a href="https://studio.youtube.com" target="_blank" rel="noopener noreferrer">Abrir YouTube Studio</a>
              </Button>
              {canEdit && (
                <Button type="button" size="sm" onClick={() => { chooseSource("library"); setUploadOpen(true); }} data-testid="clips-youtube-upload">
                  <Upload aria-hidden /> Enviar arquivo original
                </Button>
              )}
              <Button type="button" size="sm" variant="outline" onClick={() => chooseSource("link")}>
                <Link2 aria-hidden /> Usar link do Drive ou Dropbox
              </Button>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed bg-card p-6 text-center text-sm text-muted-foreground" data-testid="clips-source-empty">
            {sourceMode === "library" ? "Escolha um vídeo da Biblioteca para começar." : sourceMode === "youtube" ? "Cole o link do YouTube para identificar o vídeo e ver a prévia oficial (sem download)." : "Cole o link do Drive, Dropbox ou de um MP4/MOV e importe. O vídeo importado será o único selecionado."}
          </div>
        )
  );

  // Indicador de etapas (só navegação/progresso; as regras de cada etapa continuam nos blocos abaixo).
  const clipSteps = [
    { label: "Vídeo", done: Boolean(sourceReady), enabled: true, id: "clips-s1" },
    { label: "Transcrição", done: Boolean(segments), enabled: true, id: "clips-s2" },
    { label: "Momentos", done: items.length > 0, enabled: true, id: "clips-s3" },
    { label: "Gerar cortes", done: Object.values(jobs).some((j) => j.phase === "done"), enabled: items.length > 0, id: "clips-s4" },
  ];
  const currentStep = Math.max(0, clipSteps.findIndex((x) => !x.done));
  return (
    <div className="grid gap-3 md:h-full md:min-h-0 md:grid-rows-[auto_minmax(0,1fr)]">
    <div className="rounded-xl border bg-card px-3 py-2.5 shadow-card">
      <Stepper
        label="Etapas do Auto Clips"
        current={clipSteps.every((x) => x.done) ? clipSteps.length - 1 : currentStep}
        steps={clipSteps}
        onSelect={(i) => document.getElementById(clipSteps[i]!.id)?.scrollIntoView({ behavior: "smooth", block: "start" })}
      />
    </div>
    <div className="grid gap-4 md:h-full md:min-h-0 md:overflow-y-auto lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden" data-testid="auto-clips">
      <section className="grid content-start gap-3 rounded-xl border bg-card p-3 lg:overflow-y-auto" aria-label="Vídeo e transcrição">
        <h2 id="clips-s1" className="scroll-mt-3 text-sm font-semibold">1. Selecionar ou importar vídeo</h2>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Origem do vídeo" data-testid="clips-source-picker">
          {SOURCES.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={sourceMode === id}
              disabled={Boolean(busy) || running}
              onClick={() => chooseSource(id)}
              data-testid={`clips-source-${id}`}
              className={cn(
                "flex flex-col items-center gap-1.5 rounded-lg border px-2 py-3 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50",
                sourceMode === id ? "border-primary bg-primary/10 text-foreground" : "bg-muted/30 text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
            >
              <Icon className={cn("size-5", sourceMode === id && "text-primary")} />
              {label}
            </button>
          ))}
        </div>

        {sourceMode === "library" && (
          <div className="grid gap-2" data-testid="clips-library">
            {videos.length > 0 ? (
              <>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar na Biblioteca" aria-label="Buscar vídeo na Biblioteca" className="pl-8" />
                </div>
                <ul className="grid max-h-72 gap-1 overflow-y-auto pr-0.5" aria-label="Vídeos da Biblioteca">
                  {libraryList.map((v) => {
                    const ready = v.status === "ready";
                    const on = v.id === mediaId;
                    return (
                      <li key={v.id}>
                        <button
                          type="button"
                          onClick={() => !on && pickVideo(v.id)}
                          disabled={!ready || Boolean(busy) || running}
                          aria-pressed={on}
                          className={cn("flex w-full items-center gap-2 rounded-lg border p-1.5 text-left transition-colors disabled:cursor-not-allowed", on ? "border-primary bg-primary/10" : "border-transparent hover:bg-muted/60", !ready && "opacity-60")}
                        >
                          <span className="relative grid h-10 w-16 shrink-0 place-items-center overflow-hidden rounded bg-muted">
                            {v.thumbUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={v.thumbUrl} alt="" loading="lazy" className="size-full object-cover" />
                            ) : (
                              <Play className="size-4 text-muted-foreground" aria-hidden />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium">{v.name}</span>
                            <span className="block text-[11px] text-muted-foreground">{ready ? (v.durationS ? fmt(v.durationS) : "duração indisponível") : "Analisando…"}</span>
                          </span>
                          {on && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
                        </button>
                      </li>
                    );
                  })}
                  {!libraryList.length && <li className="p-2 text-xs text-muted-foreground">Nenhum vídeo com esse nome.</li>}
                </ul>
              </>
            ) : (
              <p className="rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground" data-testid="clips-library-empty">Sua Biblioteca ainda não tem vídeos. Envie um arquivo abaixo ou importe por link.</p>
            )}
            {canEdit && (
              <details className="rounded-lg border px-2 py-1.5" open={uploadOpen} onToggle={(e) => setUploadOpen(e.currentTarget.open)}>
                <summary className="flex cursor-pointer items-center gap-1.5 text-xs font-medium"><Upload className="size-3.5" aria-hidden /> Enviar novo arquivo</summary>
                <div className="pt-2">
                  <Uploader workspaceId={workspaceId} slug={slug} maxBytes={maxBytes} embedded />
                </div>
              </details>
            )}
          </div>
        )}

        {sourceMode !== "library" && (
          <div className="grid gap-2" data-testid={`clips-${sourceMode}-panel`}>
            <SmartImport key={sourceMode} slug={slug} workspaceId={workspaceId} canEdit={canEdit} maxBytes={maxBytes} sourceFilter={sourceMode === "youtube" ? "youtube" : "file"} disabled={Boolean(busy) || running} onUrlChange={linkChanged} onImported={linkImported} />
            {sourceMode === "link" && canEdit && (
              <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <input type="checkbox" checked={autoRun} disabled={Boolean(busy) || running} onChange={(e) => setAutoRun(e.target.checked)} className="size-3.5 accent-[var(--primary)]" />
                Ao terminar, transcrever e sugerir cortes automaticamente (usa a cota de transcrição)
              </label>
            )}
            {imported && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" aria-hidden /> Analisando o vídeo importado…</p>}
            {video && <p className="flex items-center gap-1.5 text-xs font-medium text-success" data-testid="clips-link-selected"><Check className="size-3.5" aria-hidden /> Selecionado: {video.name}</p>}
          </div>
        )}
        {!isWide && statusCard}
        {video?.hasAudio === false && <p className="text-xs text-warning">Este vídeo não tem áudio: não há fala para analisar.</p>}

        <fieldset disabled={!sourceReady} className={cn("m-0 grid min-w-0 gap-3 border-0 p-0", !sourceReady && "opacity-50")} data-testid="clips-step-transcribe">
        <h2 id="clips-s2" className="scroll-mt-3 pt-1 text-sm font-semibold">2. Transcrever</h2>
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
            <FileUp aria-hidden /> Importar SRT/VTT
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".srt,.vtt,application/x-subrip,text/vtt,text/plain"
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

        </fieldset>

        <fieldset disabled={!sourceReady || !segments} className={cn("m-0 grid min-w-0 gap-3 border-0 p-0", (!sourceReady || !segments) && "opacity-50")} data-testid="clips-step-find">
        <h2 id="clips-s3" className="scroll-mt-3 pt-1 text-sm font-semibold">3. Encontrar os melhores momentos</h2>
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
        </fieldset>
        {busy && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
            <Loader2 className="size-3.5 animate-spin" aria-hidden /> {busy}
            {(analyzing || transcribing) && (
              <Button type="button" size="sm" variant="ghost" onClick={() => abortRef.current?.abort()} data-testid={transcribing ? "clips-transcribe-cancel" : "clips-ai-cancel"}>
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

      <section className="grid content-start gap-3 lg:overflow-y-auto lg:pr-1" aria-label="Cortes sugeridos">
        <video ref={videoEl} className={cn("max-h-64 w-full rounded-lg bg-black", !items.length && "hidden")} controls playsInline onTimeUpdate={(e) => {
          if (stopAt.current !== null && e.currentTarget.currentTime >= stopAt.current) {
            e.currentTarget.pause();
            stopAt.current = null;
          }
        }} />
        {items.length > 0 && <p className="text-[11px] text-muted-foreground">{CLIP_SCORE_DISCLAIMER}</p>}
        {isWide && statusCard}
        <ul className="grid gap-2" data-testid="clips-list">
          {items.map((x) => {
            const j = jobs[x.c.id];
            return (
              <li key={x.c.id} className={cn("grid gap-2 rounded-xl border bg-card p-3", x.approved && "border-primary")}>
                <div className="flex flex-wrap items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <input
                      type="text"
                      value={x.c.title}
                      maxLength={80}
                      disabled={running}
                      aria-label="Título do corte"
                      data-testid="clip-title"
                      onChange={(e) => update(x.c.id, (y) => ({ ...y, c: { ...y.c, title: e.target.value } }))}
                      onBlur={(e) => !e.target.value.trim() && update(x.c.id, (y) => ({ ...y, c: { ...y.c, title: `Corte ${fmt(y.c.startS)}` } }))}
                      className="w-full truncate rounded border border-transparent bg-transparent px-1 py-0.5 text-sm font-medium hover:border-border focus:border-border"
                    />
                    <p className="text-xs text-muted-foreground">
                      {fmt(x.c.startS)}–{fmt(x.c.endS)} · {Math.round(x.c.durationS)} s · {editorialLabel(x.c.score)} (nota {x.c.score}/100) · {x.c.source === "ai" ? "IA" : "automático"}
                    </p>
                    <p className="text-xs text-muted-foreground">{x.c.reason}</p>
                  </div>
                  <Button type="button" size="sm" variant="ghost" onClick={() => void preview(x.c)} aria-label="Ver trecho">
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
            <h2 id="clips-s4" className="scroll-mt-3 text-sm font-semibold">4. Gerar os cortes (MP4 9:16)</h2>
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
    </div>
  );
}
