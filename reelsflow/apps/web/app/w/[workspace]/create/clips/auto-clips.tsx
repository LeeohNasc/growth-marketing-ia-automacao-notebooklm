"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, AudioLines, Check, Download, FileText, FileUp, Link2, Loader2, Play, Scissors, Send, Upload, X } from "lucide-react";
import { EditorHeader, ResizeHandle, usePanelSize } from "@/components/editor/workspace";
import {
  CAPTION_PRESET_IDS,
  CAPTION_PRESETS,
  COLOR_PRESETS,
  type ClipColor,
  type StudioFontId,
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
  brandWatermark,
  pickReusableTranscript,
  type SavedTranscriptRow,
  type BrandKit,
  estimateStudioExportBytes,
  findClipCandidates,
  mergeWithFallback,
  parseSrt,
  type CaptionPreset,
  type ClipCandidate,
  type ClipTarget,
  type TranscribeLanguage,
  type TranscriptSegment,
  formatClock,
  flagCaptions,
  hasWordTimes,
  formatDuration,
} from "@reelsflow/domain";
import { Stepper } from "@/components/composer/composer-ui";
import { Button } from "@/components/ui/button";
import { LookPanel } from "@/components/creative/look-panel";
import { FontPicker } from "@/components/creative/font-picker";
import { NativeSelect } from "@/components/ui/input";
import { MAX_SPLIT_BYTES, uploadToLibrary } from "@/lib/split/library";
import { SplitRenderError } from "@/lib/split/render";
import { createClient } from "@/lib/supabase/client";
import { probeStudioSource, renderStudioVideo } from "@/lib/studio/render";
import { extractedAudioFor, transcribeMedia } from "@/lib/studio/transcribe-client";
import { useAiUsage } from "@/components/ai/client";
import { analyzeClipsWithAi } from "@/lib/studio/clips-ai-client";
import type { Json } from "@/lib/database.types";
import { cn } from "@/lib/utils";
import type { StorageCapacity } from "@/lib/limits";
import { MediaPicker, type PickerItem } from "@/components/media/media-picker";
import { StorageMeter } from "@/components/media/storage-meter";
import { getPlaybackAction } from "../../library/actions";
import { loadWatermarkImage, type WatermarkImage } from "@/lib/studio/watermark-draw";
import { playbackErrorMessage } from "@/lib/media/playback-errors";
import { SmartImport } from "@/components/smart-import";
import { Uploader } from "../../upload/uploader";
import { LibrarySelect } from "@/components/creative/library-prefs";

export type ClipSourceVideo = { id: string; name: string; durationS: number | null; hasAudio: boolean | null; status: string; thumbUrl?: string | null; sizeBytes?: number | null; createdAt?: string | null };
type SourceMode = "library" | "youtube" | "link";

const SOURCES: { id: SourceMode; label: string }[] = [
  { id: "library", label: "Biblioteca" },
  { id: "link", label: "Outro link" },
  { id: "youtube", label: "YouTube (referência)" },
];
const ORIGIN_LABEL: Record<string, string> = { library: "Biblioteca", gdrive: "Importado do Google Drive", dropbox: "Importado do Dropbox", direct: "Importado por link direto" };

type Phase = "idle" | "queued" | "rendering" | "uploading" | "done" | "error" | "canceled";
type Job = { phase: Phase; progress: number; message?: string; projectId?: string; mediaId?: string; url?: string };
type Item = { c: ClipCandidate; approved: boolean; offsetX: number };

const LANG_LABEL: Record<TranscribeLanguage, string> = { pt: "Português", en: "Inglês", es: "Espanhol" };
const fmt = (s: number) => formatClock(s);
/** Cortes gerados em sequência (um por vez): memória e CPU sob controle em aparelhos modestos. */
/** Rótulo editorial a partir da nota (clareza, gancho, contexto). Não é previsão de alcance. */
const editorialLabel = (score: number) => (score >= 75 ? "destaque forte" : score >= 55 ? "bom trecho" : "trecho regular");
const MAX_BATCH = 10;

export function AutoClips({ slug, workspaceId, userId, canEdit, videos, captionsAvailable, aiAvailable = false, initialMediaId, maxBytes, storage, brandKits = [] }: { slug: string; workspaceId: string; userId: string; canEdit: boolean; videos: ClipSourceVideo[]; captionsAvailable: boolean; aiAvailable?: boolean; initialMediaId?: string; maxBytes: number; storage?: StorageCapacity | null; brandKits?: { id: string; name: string; kit: BrandKit }[] }) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  // Smart Import: vídeo importado → espera o worker analisar → seleciona → (opcional) transcreve e sugere cortes
  const [sourceMode, setSourceMode] = useState<SourceMode>("library");
  const [origin, setOrigin] = useState<string>("library");
  const [uploadOpen, setUploadOpen] = useState(!videos.length);
  // cada troca de vídeo/origem abre uma nova "época": respostas de chamadas antigas são descartadas
  const epoch = useRef(0);
  const [linkKind, setLinkKind] = useState<string | null>(null);
  const [imported, setImported] = useState<string | null>(null);
  const pendingImport = useRef<string | null>(null);
  const [autoRun, setAutoRun] = useState(true);
  const autoStage = useRef<"transcribe" | "cuts" | null>(null);
  const autoHandled = useRef<string | null>(null); // um vídeo importado dispara o processamento uma única vez
  // Só pré-seleciona a mídia indicada explicitamente (?media=); sem indicação, o usuário escolhe — nada de "primeiro vídeo".
  const [mediaId, setMediaId] = useState<string>(initialMediaId && videos.some((v) => v.id === initialMediaId) ? initialMediaId : "");
  const video = videos.find((v) => v.id === mediaId) ?? null;
  const sourceReady = video?.status === "ready";
  const pickerItems = useMemo<PickerItem[]>(
    () =>
      videos.map((v) => ({
        id: v.id,
        name: v.name,
        kind: "video" as const,
        durationMs: v.durationS ? v.durationS * 1000 : null,
        sizeBytes: v.sizeBytes ?? null,
        createdAt: v.createdAt ?? null,
        thumbUrl: v.thumbUrl ?? null,
        unavailable: v.status === "ready" ? null : "Analisando…",
      })),
    [videos],
  );
  const [lang, setLang] = useState<TranscribeLanguage>("pt");
  const [segments, setSegments] = useState<TranscriptSegment[] | null>(null);
  const [segSource, setSegSource] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Transcrição salva do vídeo escolhido, consultada ao escolher (sem custo de IA): o botão já mostra se existe.
  type Saved = { segments: TranscriptSegment[]; language: string | null; createdAt: string | null; wordTimes?: "real" | "none"; others?: number };
  // V5.0: existe transcrição, mas de outra versão do arquivo (não reutilizável)
  const [savedStale, setSavedStale] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ media: string; value: Saved | null } | null>(null);
  const savedNow = saved && saved.media === mediaId ? saved.value : undefined; // undefined = consultando
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<ClipTarget>(30);
  // V6.0: a análise por IA consome cota; nunca vem marcada — o usuário escolhe a cada sessão, vendo o saldo antes.
  const [useAi, setUseAi] = useState(false);
  const { usage: aiUsage, refresh: refreshAiUsage } = useAiUsage(aiAvailable ? workspaceId : "");
  const aiLeft = aiUsage?.ok && aiUsage.user_day_limit != null ? Math.max(0, aiUsage.user_day_limit - (aiUsage.user_day_used ?? 0)) : null;
  const aiBlocked = aiUsage?.ok === true && (aiUsage.enabled === false || aiUsage.can_use === false || aiLeft === 0);
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [withCaptions, setWithCaptions] = useState(true);
  const [preset, setPreset] = useState<CaptionPreset>("bold");
  const [resolution, setResolution] = useState<1920 | 1280>(1920);
  // Creative Library: fonte da legenda (null = a do estilo) e cor aplicada a todos os cortes gerados
  const [captionFont, setCaptionFont] = useState<StudioFontId | null>(null);
  const [look, setLook] = useState<ClipColor | null>(null);
  // V5.0: kit de identidade visual (legenda + marca-d'água); vazio = escolhas manuais como antes
  const [brandId, setBrandId] = useState("");
  const brand = brandKits.find((k) => k.id === brandId)?.kit ?? null;
  const [destination, setDestination] = useState<ClipDestination>("reels");
  const [jobs, setJobs] = useState<Record<string, Job>>({});
  const [running, setRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const blobRef = useRef<{ id: string; blob: Blob; url: string; durationS: number } | null>(null);
  const videoEl = useRef<HTMLVideoElement>(null);
  const stopAt = useRef<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Workspace: larguras dos painéis laterais (lembradas no navegador).
  const [leftW, setLeftW, leftLimits] = usePanelSize("zellon:clips:left-width", { min: 260, max: 420, initial: 320 });
  const [rightW, setRightW, rightLimits] = usePanelSize("zellon:clips:right-width", { min: 280, max: 460, initial: 340 });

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

  // Prévia do vídeo selecionado: endereço assinado já usado pelo app (só metadados até a pessoa dar play).
  // Ao pré-visualizar um corte, o arquivo baixado (blob) assume a prévia, como antes.
  useEffect(() => {
    if (!sourceReady || !mediaId) return;
    const e = epoch.current;
    void getPlaybackAction(slug, mediaId)
      .then(({ url }) => {
        const v = videoEl.current;
        if (url && v && e === epoch.current && !blobRef.current && !v.getAttribute("src")) v.src = url;
      })
      .catch(() => undefined);
  }, [mediaId, sourceReady, slug]);

  useEffect(() => {
    if (!sourceReady || !mediaId) return;
    let stop = false;
    const ids = [mediaId, extractedAudioFor(mediaId)].filter((x): x is string => !!x);
    // V5.0: só reutiliza a transcrição do MESMO arquivo (sha256) e deste workspace; prefere tempos por palavra
    void Promise.all([
      supabase
        .from("studio_transcripts")
        .select("id, media_id, media_sha256, language, detected_language, engine_version, created_at, segments")
        .eq("workspace_id", workspaceId)
        .in("media_id", ids)
        .order("created_at", { ascending: false })
        .limit(20),
      supabase.from("media_assets").select("id, sha256").eq("workspace_id", workspaceId).in("id", ids),
    ])
      .then(([tr, ma]) => {
        if (stop) return;
        if (tr.error) throw tr.error;
        const rows = (tr.data ?? []) as SavedTranscriptRow[];
        const verdicts = ids.map((id) => pickReusableTranscript(rows, { id, sha256: ma.data?.find((m) => m.id === id)?.sha256 ?? null }));
        const ok = verdicts.flatMap((v) => (v.kind === "reusable" ? [v] : []));
        ok.sort((a, b) => Number(b.best.wordTimes === "real") - Number(a.best.wordTimes === "real") || b.best.createdAt.localeCompare(a.best.createdAt));
        const best = ok[0];
        setSavedStale(!best && verdicts.some((v) => v.kind === "incompatible" && v.reason === "file_changed") ? "Há uma transcrição antiga, mas de outra versão do arquivo: ela não é reutilizada." : null);
        setSaved({ media: mediaId, value: best ? { segments: best.best.segments, language: best.best.language, createdAt: best.best.createdAt, wordTimes: best.best.wordTimes, others: ok.reduce((n, v) => n + v.others, 0) + ok.length - 1 } : null });
      })
      .catch(() => !stop && setSaved({ media: mediaId, value: null }));
    return () => {
      stop = true;
    };
  }, [mediaId, sourceReady, supabase, workspaceId]);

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
    const { url: signed, reason } = await getPlaybackAction(slug, mediaId);
    if (!signed) throw new SplitRenderError("fetch", playbackErrorMessage(reason));
    const res = await fetch(signed);
    if (!res.ok) throw new SplitRenderError("fetch", "Não foi possível baixar o vídeo da Biblioteca.");
    const blob = await res.blob();
    const info = await probeStudioSource(blob);
    if (e !== epoch.current) throw new SplitRenderError("canceled", "O vídeo foi trocado.");
    if (blobRef.current) URL.revokeObjectURL(blobRef.current.url);
    blobRef.current = { id: mediaId, blob, url: URL.createObjectURL(blob), durationS: info.durationS };
    return blobRef.current;
  }

  function loadSaved() {
    // Usa o que já foi consultado ao escolher o vídeo: nenhuma chamada extra, nenhum consumo de IA.
    if (!sourceReady || !savedNow) return;
    setError(null);
    setSegments(savedNow.segments);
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
    setSaved({ media: mediaId, value: { segments: r.segments, language: lang, createdAt: new Date().toISOString() } });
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
      if (aiAvailable && useAi && !aiBlocked) {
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
        refreshAiUsage();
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
  // V4 2.2: confirmação do cliente antes de gerar com legenda (vale para o conjunto aprovado exato)
  const reviewKey = withCaptions && segments ? approved.map((x) => `${x.c.startS}-${x.c.endS}`).join("|") : "";
  const [reviewedKey, setReviewedKey] = useState("");
  const captionsReviewed = !withCaptions || !approved.length || reviewedKey === reviewKey;
  // V3.1: a legenda vai gravada no MP4; a transcrição pode ter ouvido errado (ex.: palavrão no lugar de "forte")
  const captionFlags = withCaptions && segments ? approved.flatMap((x) => flagCaptions(segments, [x.c.startS, x.c.endS]).map((f) => ({ ...f, clip: items.indexOf(x) + 1 }))) : [];

  async function generate() {
    if (!sourceReady || !approved.length || !segments || running || !captionsReviewed) return;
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
    // V5.0: marca-d'água do kit: o logotipo é baixado e decodificado uma vez, antes do primeiro corte
    let wmImg: WatermarkImage | null = null;
    const wmLogo = brand ? brandWatermark(brand)?.mediaId : undefined;
    if (wmLogo) {
      try {
        const { url, reason } = await getPlaybackAction(slug, wmLogo);
        if (!url) throw new Error(playbackErrorMessage(reason, "image"));
        const res = await fetch(url);
        if (!res.ok) throw new Error("Não foi possível baixar o logotipo do kit.");
        wmImg = await loadWatermarkImage(await res.blob());
      } catch (e) {
        setRunning(false);
        return setError(`${e instanceof Error ? e.message : "Falha ao carregar o logotipo."} Escolha outro kit ou "Nenhum kit".`);
      }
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
        captions: withCaptions ? { segments, language: lang, preset, ...(captionFont ? { font: captionFont } : {}) } : null,
        color: look,
        brand,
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
        const r = await renderStudioVideo(p.config, { [mediaId]: src.blob }, { resolution, quality: clipQuality, captions: p.captions, watermark: wmImg, signal: ac.signal, onProgress: (v) => set(x.c.id, { progress: v }) });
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

  // Centro do palco quando não há vídeo selecionado: instruções do YouTube (só referência) ou estado vazio.
  const emptyStage =
    sourceMode === "youtube" && linkKind === "youtube" ? (
      <div className="grid max-w-lg gap-3 rounded-xl border bg-card p-4 text-sm" data-testid="clips-youtube-waiting">
        <p className="font-semibold">Vídeo do YouTube identificado (somente referência)</p>
        <p className="text-xs text-muted-foreground">O Zellon AI não baixa vídeos do YouTube. Para criar cortes, use o arquivo original (vídeos do seu canal ou com autorização):</p>
        <ol className="grid list-decimal gap-1 pl-5 text-xs text-muted-foreground">
          <li>No YouTube Studio, abra <span className="text-foreground">Conteúdo</span>, clique em <span className="text-foreground">⋮</span> no vídeo e escolha <span className="text-foreground">Baixar</span>.</li>
          <li>Envie o arquivo para a Biblioteca ou coloque no Google Drive/Dropbox e cole o link em “Outro link”.</li>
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
      <div className="grid max-w-sm justify-items-center gap-2 rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground" data-testid="clips-source-empty">
        <Play className="size-6" aria-hidden />
        {sourceMode === "library" ? "Escolha um vídeo da Biblioteca para começar." : sourceMode === "youtube" ? "Cole o link do YouTube para identificar o vídeo e ver a prévia oficial (sem download)." : "Cole o link do Drive, Dropbox ou de um MP4/MOV e importe. O vídeo importado será o único selecionado."}
      </div>
    );

  // Indicador de etapas: cada etapa só abre quando a anterior permite (regras inalteradas nos blocos abaixo).
  const clipSteps = [
    { label: "Vídeo", done: Boolean(sourceReady), enabled: true, id: "clips-s1" },
    { label: "Transcrição", done: Boolean(segments), enabled: Boolean(sourceReady), id: "clips-s2" },
    { label: "Momentos", done: items.length > 0, enabled: Boolean(sourceReady && segments), id: "clips-s3" },
    { label: "Gerar cortes", done: Object.values(jobs).some((j) => j.phase === "done"), enabled: items.length > 0, id: "clips-s4" },
  ];
  const currentStep = Math.max(0, clipSteps.findIndex((x) => !x.done));
  const goToStep = (i: number) => {
    const el = document.getElementById(clipSteps[i]!.id);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
    // foco na primeira ação habilitada da etapa (teclado e leitores de tela acompanham a navegação)
    el?.parentElement?.querySelector<HTMLElement>("button:not(:disabled), select:not(:disabled), input:not(:disabled)")?.focus({ preventScroll: true });
  };
  const nextStep = clipSteps.findIndex((x, i) => i > 0 && !x.done);
  const canContinue = nextStep > 0 && clipSteps[nextStep]!.enabled;
  // Próxima ação em linguagem direta (derivada do mesmo estado que libera as etapas).
  const nextAction = !video
    ? "Escolha um vídeo da Biblioteca, envie um arquivo ou importe por link."
    : !sourceReady
      ? "Aguarde a análise do vídeo terminar."
      : !segments
        ? "Transcreva o áudio, use a transcrição salva ou importe um SRT/VTT."
        : !items.length
          ? "Encontre os melhores momentos."
          : !approved.length
            ? "Aprove os cortes que quer gerar."
            : running
              ? "Gerando os cortes — mantenha a aba aberta."
              : Object.values(jobs).some((j) => j.phase === "done")
                ? "Cortes prontos: baixe, edite no Studio ou envie ao Composer."
                : `Gere ${Math.min(approved.length, MAX_BATCH)} ${approved.length === 1 ? "corte" : "cortes"}.`;
  const mb = Math.round(maxBytes / (1024 * 1024));
  const segBtn = (on: boolean) =>
    cn(
      "flex min-h-9 items-center justify-center gap-1.5 rounded-md px-2 py-1 text-center text-xs font-medium leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
      on ? "bg-primary text-primary-foreground shadow-xs" : "text-muted-foreground hover:bg-muted hover:text-foreground",
    );

  return (
    <div className="flex flex-col md:h-full md:min-h-0">
      <EditorHeader
        backHref={`/w/${slug}/create`}
        tool="Auto Clips"
        icon={<Scissors />}
        status={video ? <span className="hidden min-w-0 truncate text-sm text-muted-foreground lg:inline" aria-hidden>· {video.name}</span> : null}
      />
      <div className="shrink-0 border-b px-3 py-2 md:px-6">
        <div className="mx-auto max-w-3xl">
          <Stepper label="Etapas do Auto Clips" current={clipSteps.every((x) => x.done) ? clipSteps.length - 1 : currentStep} steps={clipSteps} onSelect={goToStep} />
        </div>
      </div>

      <div
        className="grid gap-0 md:min-h-0 md:flex-1 md:overflow-y-auto lg:grid-cols-[min(var(--left-w),30%)_minmax(0,1fr)_min(var(--right-w),34%)] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden"
        style={{ "--left-w": `${leftW}px`, "--right-w": `${rightW}px` } as React.CSSProperties}
        data-testid="auto-clips"
      >
        {/* Origem do vídeo (etapa 1) */}
        <section className="relative grid content-start lg:min-h-0 gap-3 border-b p-3 lg:overflow-y-auto lg:border-b-0 lg:border-r lg:p-4 scrollbar-rf" aria-label="Origem do vídeo">
          <ResizeHandle label="Largura do painel de origem" value={leftW} {...leftLimits} onChange={setLeftW} className="absolute -right-1.5 top-0 hidden h-full lg:block" />
          <h2 id="clips-s1" className="scroll-mt-3 text-sm font-semibold">Origem do vídeo</h2>
          <div className="grid grid-cols-3 gap-1 rounded-lg border bg-muted/40 p-1" role="radiogroup" aria-label="Origem do vídeo" data-testid="clips-source-picker">
            {SOURCES.map(({ id, label }) => (
              <button key={id} type="button" role="radio" aria-checked={sourceMode === id} disabled={Boolean(busy) || running} onClick={() => chooseSource(id)} data-testid={`clips-source-${id}`} className={segBtn(sourceMode === id)}>
                {label}
              </button>
            ))}
          </div>

          {sourceMode === "library" && (
            <div className="grid gap-2" data-testid="clips-library">
              {canEdit && (
                <details className="group rounded-lg border" open={uploadOpen} onToggle={(e) => setUploadOpen(e.currentTarget.open)}>
                  <summary className="flex h-9 cursor-pointer list-none items-center justify-center gap-1.5 rounded-lg text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                    <Upload className="size-4" aria-hidden /> Enviar novo arquivo
                  </summary>
                  <div className="border-t p-2">
                    <Uploader workspaceId={workspaceId} slug={slug} maxBytes={maxBytes} embedded />
                  </div>
                </details>
              )}
              <p className="text-center text-[11px] text-muted-foreground">MP4 ou MOV até {mb} MB.</p>
              <StorageMeter cap={storage} compact />
              {videos.length > 0 ? (
                <MediaPicker
                  items={pickerItems}
                  selected={mediaId ? [mediaId] : []}
                  onToggle={(id) => id !== mediaId && pickVideo(id)}
                  label="Vídeos da Biblioteca"
                  searchPlaceholder="Buscar vídeos…"
                  searchLabel="Buscar vídeo na Biblioteca"
                  disabled={Boolean(busy) || running}
                  pageSize={12}
                />
              ) : (
                <p className="rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground" data-testid="clips-library-empty">Sua Biblioteca ainda não tem vídeos. Envie um arquivo ou importe por link.</p>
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
        </section>

        {/* Palco: prévia ampla do vídeo selecionado (só ele) e, abaixo, os momentos sugeridos */}
        <section className="grid content-start gap-3 lg:min-h-0 bg-muted/30 p-3 lg:overflow-y-auto lg:p-4 scrollbar-rf" aria-label="Prévia e cortes sugeridos">
          <div className={cn("grid place-items-center", video ? "" : "min-h-56 lg:min-h-[50%]")}>
            <video
              ref={videoEl}
              poster={video?.thumbUrl ?? undefined}
              aria-label={video ? `Prévia: ${video.name}` : undefined}
              className={cn("max-h-[min(62dvh,34rem)] w-full rounded-xl bg-black", !video && "hidden")}
              controls
              playsInline
              preload="metadata"
              onTimeUpdate={(e) => {
                if (stopAt.current !== null && e.currentTarget.currentTime >= stopAt.current) {
                  e.currentTarget.pause();
                  stopAt.current = null;
                }
              }}
            />
            {!video && emptyStage}
          </div>
          {video && (
            <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground" data-testid="clips-selected" data-media-id={video.id}>
              <span className="truncate font-medium text-foreground" data-testid="clips-selected-name">{video.name}</span>
              <span className="shrink-0">{[ORIGIN_LABEL[origin] ?? "Biblioteca", video.durationS ? fmt(video.durationS) : null, sourceReady ? null : "analisando…"].filter(Boolean).join(" · ")}</span>
            </div>
          )}
          {video?.hasAudio === false && <p className="text-xs text-warning">Este vídeo não tem áudio: não há fala para analisar.</p>}
          {items.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="clips-bulk">
              <span className="font-medium">
                {items.length} {items.length === 1 ? "momento" : "momentos"} · {approved.length} {approved.length === 1 ? "aprovado" : "aprovados"}
              </span>
              <Button type="button" size="sm" variant="outline" disabled={running || approved.length === items.length} onClick={() => setItems((xs) => xs.map((y) => ({ ...y, approved: true })))}>
                <Check aria-hidden /> Aprovar todos
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={running || !approved.length} onClick={() => setItems((xs) => xs.map((y) => ({ ...y, approved: false })))}>
                Limpar aprovação
              </Button>
              {approved.length > MAX_BATCH && <span className="text-warning">Até {MAX_BATCH} cortes por vez; os demais ficam para a próxima geração.</span>}
            </div>
          )}
          {items.length > 0 && <p className="text-[11px] text-muted-foreground">{CLIP_SCORE_DISCLAIMER}</p>}
          <ul className="grid gap-2 xl:grid-cols-2" data-testid="clips-list" aria-label="Momentos sugeridos">
            {items.map((x) => {
              const j = jobs[x.c.id];
              return (
                <li key={x.c.id} className={cn("grid min-w-0 content-start gap-1.5 rounded-xl border bg-background p-2.5", x.approved && "border-primary bg-primary/5")}>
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
                      <p className="line-clamp-2 text-xs text-muted-foreground" title={x.c.reason}>{x.c.reason}</p>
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
                  <details className="group text-[11px] text-muted-foreground">
                    <summary className="w-fit cursor-pointer rounded px-1 font-medium hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Ajustar início, fim e enquadramento</summary>
                  <div className="mt-1.5 flex flex-wrap items-center gap-3">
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
                  </details>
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
        </section>

        {/* Ações contextuais das etapas 2–4 */}
        <section className="relative flex flex-col lg:min-h-0 border-t lg:border-l lg:border-t-0" aria-label="Etapas do processamento">
          <ResizeHandle label="Largura do painel de etapas" value={rightW} {...rightLimits} onChange={setRightW} grow="left" className="absolute -left-1.5 top-0 hidden h-full lg:block" />
          <div className="scrollbar-rf min-h-0 flex-1 px-3 lg:overflow-y-auto lg:px-4">
            <fieldset disabled={!sourceReady} className={cn("m-0 grid min-w-0 gap-3 border-0 border-b py-4", !sourceReady && "opacity-50")} data-testid="clips-step-transcribe">
              <div>
                <h2 id="clips-s2" className="scroll-mt-3 text-base font-semibold">Transcrição</h2>
                <p className="text-xs text-muted-foreground">A transcrição permite sugerir momentos do vídeo.</p>
              </div>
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
              {sourceReady && savedNow ? (
                <>
                  <Button type="button" onClick={loadSaved} disabled={Boolean(busy) || running} data-testid="clips-use-saved">
                    <FileText aria-hidden /> Usar transcrição salva
                  </Button>
                  <p className="-mt-1 text-[11px] text-muted-foreground" data-testid="clips-saved-info">
                    {[savedNow.language && LANG_LABEL[savedNow.language as TranscribeLanguage], `${savedNow.segments.length} trechos`, savedNow.wordTimes === "real" ? "tempo por palavra" : savedNow.wordTimes === "none" ? "sem tempo por palavra" : null, savedNow.createdAt && new Date(savedNow.createdAt).toLocaleDateString("pt-BR")].filter(Boolean).join(" · ")}
                    {" "}— sem consumo de cota.
                  </p>
                  <Button type="button" variant="outline" onClick={() => void transcribe()} disabled={!canEdit || Boolean(busy) || running}>
                    <AudioLines aria-hidden /> Transcrever de novo
                  </Button>
                </>
              ) : (
                <>
                  <Button type="button" onClick={() => void transcribe()} disabled={!sourceReady || !canEdit || Boolean(busy) || running}>
                    <AudioLines aria-hidden /> Transcrever áudio
                  </Button>
                  <Button type="button" variant="outline" disabled aria-describedby="clips-saved-info" data-testid="clips-use-saved">
                    <FileText aria-hidden /> Usar transcrição salva
                  </Button>
                  <p id="clips-saved-info" className="-mt-1 text-[11px] text-muted-foreground" data-testid="clips-saved-info" aria-live="polite">
                    {!sourceReady ? "Escolha um vídeo pronto." : savedNow === undefined ? "Procurando transcrição salva…" : (savedStale ?? "Este vídeo ainda não tem transcrição salva.")}
                  </p>
                </>
              )}
              {video?.durationS ? (
                <p className="text-[11px] text-muted-foreground" data-testid="clips-transcribe-cost">
                  {savedNow && savedNow.language === lang
                    ? "Já existe transcrição salva neste idioma: use a salva (sem consumo). Transcrever de novo só consome cota se o motor de transcrição tiver mudado."
                    : `Consumo previsto: ${formatDuration(video.durationS * 1000)} da cota de transcrição.`}
                </p>
              ) : null}
              <Button type="button" variant="outline" onClick={() => fileRef.current?.click()} disabled={!sourceReady || Boolean(busy) || running}>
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
              {segSource && segments && (
                <p className="text-xs text-success" data-testid="clips-transcript-ok">
                  Pronto: {segSource}, {segments.length} trechos.
                  <span className="ml-1 text-muted-foreground" data-testid="clips-word-times">
                    {hasWordTimes(segments) ? "Tempos de cada palavra: reais." : "Tempos de cada palavra: estimados (transcrição anterior à V4)."}
                  </span>
                </p>
              )}
            </fieldset>

            <fieldset disabled={!sourceReady || !segments} className={cn("m-0 grid min-w-0 gap-3 border-0 border-b py-4", (!sourceReady || !segments) && "opacity-50")} data-testid="clips-step-find">
              <h2 id="clips-s3" className="scroll-mt-3 text-base font-semibold">Momentos</h2>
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
              {aiAvailable ? (
                <div className="grid gap-1 rounded-md border border-dashed p-2" data-testid="clips-ai-choice">
                  <label className="flex items-center gap-2 text-xs">
                    <input type="checkbox" checked={useAi && !aiBlocked} onChange={(e) => setUseAi(e.target.checked)} disabled={running || Boolean(busy) || aiBlocked} data-testid="clips-use-ai" />
                    Usar IA para sugerir os cortes (opcional)
                  </label>
                  <p className="text-[11px] text-muted-foreground" data-testid="clips-ai-quota">
                    {aiBlocked
                      ? aiUsage?.enabled === false
                        ? "A IA está desligada neste workspace. A seleção automática (sem custo) continua disponível."
                        : aiUsage?.can_use === false
                          ? "Seu papel não permite usar a IA. A seleção automática (sem custo) continua disponível."
                          : "Sua cota de IA de hoje acabou. A seleção automática (sem custo) continua disponível."
                      : `Consome 1 uso da cota de IA por análise (vídeos longos são analisados em partes: 1 uso por parte).${aiLeft != null ? ` Restam ${aiLeft} de ${aiUsage!.user_day_limit} hoje` : ""}${aiUsage?.workspace_month_limit != null ? `; workspace: ${aiUsage.workspace_month_used ?? 0} de ${aiUsage.workspace_month_limit} no mês` : ""}${aiLeft != null || aiUsage?.workspace_month_limit != null ? "." : ""} Desmarcado, a seleção automática não consome cota.`}
                  </p>
                </div>
              ) : null}
              <Button type="button" onClick={() => void findCuts()} disabled={!sourceReady || !segments || Boolean(busy) || running} data-testid="clips-find">
                <Scissors aria-hidden /> Encontrar cortes
              </Button>
              <p className="text-[11px] text-muted-foreground">
                {aiAvailable
                  ? useAi
                    ? "A IA sugere trechos pela transcrição; os tempos são conferidos e encaixados em frases inteiras. Se a IA falhar, a seleção automática assume."
                    : "Seleção automática pela transcrição (sem custo): frases inteiras, começo forte, ritmo de fala e final compreensível."
                  : "A seleção usa a transcrição: frases inteiras, começo forte, ritmo de fala e final compreensível. A análise por IA está desligada neste ambiente."}
              </p>
              {aiNote && <p className="text-[11px] text-muted-foreground" data-testid="clips-ai-note">{aiNote}</p>}
            </fieldset>

            <fieldset disabled={!items.length} className={cn("m-0 grid min-w-0 gap-3 border-0 py-4", !items.length && "opacity-50")} data-testid="clips-step-generate">
              <h2 id="clips-s4" className="scroll-mt-3 text-base font-semibold">Gerar cortes (MP4 9:16)</h2>
              {items.length > 0 ? (
                <>
                  <label className="flex items-center gap-1.5 text-xs">
                    <input type="checkbox" checked={withCaptions} onChange={(e) => setWithCaptions(e.target.checked)} disabled={running} /> Legendas no vídeo
                  </label>
                  {brandKits.length > 0 && (
                    <label className="grid gap-1 text-[11px] text-muted-foreground">
                      Kit da marca
                      <NativeSelect value={brandId} onChange={(e) => setBrandId(e.target.value)} disabled={running} data-testid="clips-brand">
                        <option value="">Nenhum kit (escolhas abaixo)</option>
                        {brandKits.map((k) => (
                          <option key={k.id} value={k.id}>
                            {k.name}
                          </option>
                        ))}
                      </NativeSelect>
                      {brand && <span className="text-[10px] leading-snug">Legenda com a fonte, as cores e o destaque do kit, nas margens do destino{brandWatermark(brand) ? ", e o logotipo como marca-d'água" : ""}.</span>}
                    </label>
                  )}
                  <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
                    <label className="grid gap-1">
                      Estilo
                      <LibrarySelect kind="caption" label="Estilo da legenda" options={CAPTION_PRESET_IDS.map((p) => ({ id: p, label: CAPTION_PRESET_LABEL[p] }))} value={preset} disabled={running || !withCaptions || !!brand} onChange={(v) => setPreset(v as CaptionPreset)} />
                    </label>
                    <label className="grid gap-1">
                      Destino
                      <NativeSelect value={destination} onChange={(e) => setDestination((CLIP_DESTINATIONS.find((d) => d === e.target.value) ?? "reels") as ClipDestination)} disabled={running} data-testid="clips-destination">
                        {CLIP_DESTINATIONS.map((d) => (
                          <option key={d} value={d}>
                            {CLIP_DESTINATION_SPEC[d].label}
                          </option>
                        ))}
                      </NativeSelect>
                    </label>
                    <label className="col-span-2 grid gap-1">
                      Resolução
                      <NativeSelect value={String(resolution)} onChange={(e) => setResolution(e.target.value === "1280" ? 1280 : 1920)} disabled={running}>
                        <option value="1920">Alta (1080p)</option>
                        <option value="1280">Média (720p)</option>
                      </NativeSelect>
                    </label>
                    <div className="col-span-2 grid gap-1">
                      Fonte da legenda
                      <FontPicker label="Fonte da legenda" value={brand ? brand.fonts.captions : (captionFont ?? CAPTION_PRESETS[preset].font)} disabled={running || !withCaptions || !!brand} onChange={setCaptionFont} />
                    </div>
                  </div>
                  <details className="rounded-lg border" data-testid="clips-look">
                    <summary className="cursor-pointer select-none px-2.5 py-1.5 text-xs font-semibold">
                      Filtro e ajustes{look ? ` · ${COLOR_PRESETS[look.preset].label}` : ""} <span className="font-normal text-muted-foreground">(todos os cortes)</span>
                    </summary>
                    <div className="px-2.5 pb-2.5">
                      <LookPanel
                        value={look}
                        disabled={running || !canEdit}
                        onChange={(next) => setLook(next)}
                        source={() => videoEl.current}
                        sourceKey={mediaId ?? ""}
                        note="Aplicado ao corte inteiro, no arquivo gerado e no projeto do Studio (dá para ajustar depois por trecho). O vídeo original não é alterado."
                      />
                    </div>
                  </details>
                  {captionFlags.length > 0 && (
                    <div role="status" data-testid="clips-caption-warning" className="grid gap-1 rounded-lg border border-amber-500/50 bg-amber-500/10 p-2.5 text-[11px]">
                      <p className="font-semibold text-foreground">Revise as legendas antes de publicar</p>
                      <p className="text-muted-foreground">A transcrição automática pode ter ouvido errado. Possíveis palavras sensíveis nos cortes aprovados:</p>
                      <ul className="grid gap-0.5 pl-4 [list-style:disc]">
                        {captionFlags.slice(0, 6).map((f, i) => (
                          <li key={i}>Corte {f.clip}, {fmt(f.s)}: “{f.words.join("”, “")}” — <span className="text-muted-foreground">{f.t}</span></li>
                        ))}
                        {captionFlags.length > 6 && <li className="text-muted-foreground">e mais {captionFlags.length - 6} trecho(s)</li>}
                      </ul>
                      <p className="text-muted-foreground">As legendas ficam gravadas no vídeo. Gere sem legendas ou corrija o texto no Studio (“Editar no Studio”) e exporte de lá.</p>
                    </div>
                  )}
                  {!captionsAvailable && withCaptions && <p className="text-[11px] text-muted-foreground">As legendas entram no MP4; para editá-las depois no Studio, este ambiente precisa da atualização do banco.</p>}
                  <div className="flex flex-wrap gap-2">
                  {withCaptions && approved.length > 0 && (
                    <>
                    <details className="rounded-md border p-2 text-[11px]" data-testid="clips-captions-text">
                      <summary className="cursor-pointer font-semibold">Ver o texto das legendas antes de confirmar</summary>
                      {approved.map((x) => (
                        <p key={x.c.id} className="mt-1"><span className="font-semibold">Corte {items.indexOf(x) + 1}:</span> {segments!.filter((g) => g.e > x.c.startS && g.s < x.c.endS).map((g) => g.t).join(" ")}</p>
                      ))}
                      <p className="mt-1 text-muted-foreground">Para corrigir alguma palavra: gere sem legendas ou use “Editar no Studio”.</p>
                    </details>
                    <label className="flex items-start gap-2 text-[11px]" data-testid="clips-captions-confirm">
                      <input type="checkbox" className="mt-0.5" checked={captionsReviewed} onChange={(e) => setReviewedKey(e.target.checked ? reviewKey : "")} />
                      Revisei o texto das legendas dos cortes aprovados (transcrição automática) e confirmo que está correto. Elas ficam gravadas no vídeo.
                    </label>
                    </>
                  )}
                    <Button type="button" className="flex-1" onClick={() => void generate()} disabled={!sourceReady || !canEdit || running || !approved.length || !captionsReviewed} data-testid="clips-generate">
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
                </>
              ) : (
                <p className="text-xs text-muted-foreground">Aprove momentos sugeridos para gerar os cortes.</p>
              )}
            </fieldset>
          </div>
          {/* Rodapé: andamento, erro e "Continuar" (leva à próxima etapa liberada) */}
          <div className="grid shrink-0 gap-2 border-t bg-background px-3 py-3 empty:hidden lg:px-4">
            {busy && (
              <p className="flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
                <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden /> {busy}
                {(analyzing || transcribing) && (
                  <Button type="button" size="sm" variant="ghost" onClick={() => abortRef.current?.abort()} data-testid={transcribing ? "clips-transcribe-cancel" : "clips-ai-cancel"}>
                    Cancelar
                  </Button>
                )}
              </p>
            )}
            {error && (
              <p role="alert" className="rounded-md bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
                {error}
              </p>
            )}
            <p className="text-xs" data-testid="clips-next-action">
              <span className="font-medium">Próxima ação:</span> <span className="text-muted-foreground">{nextAction}</span>
            </p>
            <Button type="button" variant="secondary" className="justify-self-end" onClick={() => goToStep(nextStep)} disabled={!canContinue} title={canContinue ? `Ir para: ${clipSteps[nextStep]!.label}` : "Conclua a etapa atual para continuar"}>
              Continuar <ArrowRight aria-hidden />
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
}
