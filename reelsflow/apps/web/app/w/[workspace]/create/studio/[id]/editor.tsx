"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  AudioWaveform,
  Magnet,
  Search,
  SkipBack,
  SkipForward,
  CalendarPlus,
  Columns2,
  Copy,
  Download,
  Film,
  Crop,
  AudioLines,
  Loader2,
  Maximize2,
  Minimize2,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Scissors,
  Trash2,
  Captions,
  Clapperboard,
  ChevronDown,
  Type,
  Undo2,
  Upload,
  ZoomIn,
  ZoomOut,
  PictureInPicture2,
  VolumeX,
  Volume2,
  Keyboard,
} from "lucide-react";
import {
  adjacentTimelinePoint,
  MAX_TIMELINE_MARKERS,
  normalizeTimelineMarkers,
  STUDIO_FORMATS,
  STUDIO_FORMAT_LABEL,
  setStudioFormat,
  studioOutputSize,
  addClip,
  applyColorLut,
  STUDIO_OUTPUT,
  applyColorToAll,
  buildColorLut,
  clipGainAt,
  colorKey,
  NORMALIZE_TARGETS,
  applyFadesToAll,
  masterGain as mixMaster,
  normalizeGain,
  normalizeStudio,
  setStudioAudio,
  isNeutralColor,
  setClipColor,
  clipDuration,
  audibleSfx, updateSfx, trackMuted, DUCK_LEVELS, duckRegions, type AudioTrack, sfxInfo, type SfxId, clipSpeed, freezeLength, freezeAt, sourceAt, transformAt, transitionAt, imageTransitionAt, heldSourceS, outgoingSourceS, transitionHandle, isImageTransition, TRANSITION_KINDS, TRANSITION_LABEL, type TransitionKind, updateAdvanced, setClipKeyframe, type ClipTransform,
  clipStarts,
  duplicateClip,
  locate,
  makeClip,
  makeMusic,
  moveClip,
  musicGainAt,
  musicSourceTime,
  pushHistory,
  redoHistory,
  removeClip,
  splitAt,
  startHistory,
  studioMediaIds,
  addOverlay,
  overlayGainAt,
  frameLayout,
  overlayAt, activeOverlays, overlaySourceKey,
  removeOverlay,
  updateOverlay,
  totalDuration,
  trimClip,
  undoHistory,
  updateClip,
  updateMusic,
  validateStudio,
  type ColorLut,
  type History,
  type StudioConfig,
  type StudioCaptions,
  type TranscribeLanguage,
  TRANSCRIBE_LANGUAGES,
  languageNamePt,
  type TranscribeSpoken,
  captionsOnTimeline,
  normalizeCaptions,
  segmentsToCues,
  setTrack,
  type StudioSourceInfo,
  isStaleStudioRender,
  estimateStudioExportBytes,
  maxStudioSecondsFor,
  addText,
  duplicateText,
  makeText,
  moveTextLayer,
  removeText,
  updateText,
  setWatermark, watermarkRect, silentRanges, removeSourceRange, applySilenceRemoval,
  SAFE_PLATFORMS, SAFE_PLATFORM_LABEL, SAFE_SIDE_LABEL, SAFE_ZONES, safeZoneIssues, fitCaptionToSafeZone, setCaptionStyle, type SafePlatform,
  formatClock,
  pickReusableTranscript,
  type ReusableTranscript,
  type ReuseVerdict,
  type SavedTranscriptRow,
} from "@reelsflow/domain";
import { Alert } from "@/components/ui/alert";
import { measureSourceLoudness, measureSoundRegions } from "@/lib/studio/loudness";
import { readDraft, removeDraft, useReliableSave, type PendingDraft } from "@/lib/editor/reliable-save";
import { Button } from "@/components/ui/button";
import { LookPanel } from "@/components/creative/look-panel";
import { LibrarySelect } from "@/components/creative/library-prefs";
import { SmartSilence } from "./smart-silence";
import { useConfirm } from "@/components/ui/confirm";
import { Input, NativeSelect } from "@/components/ui/input";
import { EditorHeader, PanelSection, ResizeHandle, SaveStatus, TitleInput, usePanelSize } from "@/components/editor/workspace";
import type { CardRenderStatus } from "@/lib/database.types";
import { MAX_SPLIT_BYTES, uploadToLibrary } from "@/lib/split/library";
import { SplitRenderError } from "@/lib/split/render";
import { probeStudioSource, renderStudioVideo, supportedStudioResolutions } from "@/lib/studio/render";
import { createClient } from "@/lib/supabase/client";
import { makeThumbnail } from "@/lib/upload/thumbnail";
import { cn } from "@/lib/utils";
import { getPlaybackAction } from "../../../library/actions";
import { playbackErrorMessage } from "@/lib/media/playback-errors";
import { WatermarkPanel, type LibraryImage } from "./watermark-panel";
import { OverlayPanel } from "./overlay-panel";
import { SfxPanel } from "./sfx-panel";
import { loadSfxPcm } from "@/lib/studio/sfx-audio";
import { drawWatermark, loadWatermarkImage, type WatermarkImage } from "@/lib/studio/watermark-draw";
import { deleteStudioAction, duplicateStudioAction } from "../../actions";
import { drawTexts, ensureStudioFonts, textAtPoint, textBox } from "@/lib/studio/text-draw";
import { TextPanel } from "./text-panel";
import { CaptionsPanel, type CaptionSaveState, type TranscribeState } from "./captions-panel";
import { drawCaptions, ensureCaptionFont } from "@/lib/studio/caption-draw";
import { extractedAudioFor, transcribeMedia } from "@/lib/studio/transcribe-client";
import { translateSegments } from "@/lib/studio/translate-client";
import { Timeline } from "./timeline";
import { Narration } from "./narration";
import { EditingPresets } from "./editing-presets";
import { paintTransformed, paintTransition } from "@/lib/studio/transform-draw";
import { drawTransition } from "@/lib/studio/transition-draw";
import { useTimelineThumbnails } from "@/lib/studio/use-timeline-thumbnails";
import type { WaveformResult } from "@/lib/studio/timeline-waveform";
import { useTimelineWaveforms } from "@/lib/studio/use-timeline-waveforms";
import { shortcutBlocked } from "@/lib/studio/shortcuts";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { BrandApply, type StudioBrandKit } from "./brand-apply";

export type LibraryVideo = { id: string; name: string; durationS: number | null; size: string | null; hasAudio: boolean | null; status: string; kind: "video" | "audio" };
type Source = { blob: Blob; url: string; info: StudioSourceInfo };
type Props = {
  slug: string;
  workspaceId: string;
  canEdit: boolean;
  project: { id: string; title: string; config: StudioConfig; renderStatus: CardRenderStatus; renderError: string | null; renderedMediaId: string | null; renderStartedAt: string | null; captions?: unknown };
  /** a coluna de legendas (migration 45) existe neste ambiente */
  captionsAvailable?: boolean;
  library: LibraryVideo[];
  /** imagens da Biblioteca (marca d'água) */
  images?: LibraryImage[];
  /** V5.0: kits de identidade visual do workspace (ausente = recurso indisponível neste ambiente) */
  brandKits?: StudioBrandKit[];
};
const TOOL_LABEL: Record<Tool, string> = { media: "Vídeos", trim: "Cortar", captions: "Legendas", frame: "Enquadrar", audio: "Áudio", text: "Texto", export: "Exportar" };
/** Ferramentas da barra horizontal (Studio 5.0). "export" é o modo do painel aberto pelo botão Exportar. */
type Tool = "media" | "trim" | "captions" | "frame" | "audio" | "text" | "export";
type RenderState = { phase: "idle" | "rendering" | "uploading" | "done" | "error"; progress: number; message?: string; url?: string; mediaId?: string; mediaStatus?: string };

/** Largura máxima do quadro processado com cor DURANTE a reprodução (pausado, usa o buffer inteiro). */
const COLOR_PLAY_W = 540;
/** Quadros congelados de transição guardados na prévia (cada um ≤ 720 px de largura). */
const HELD_MAX = 24;
const HELD_RAW_W = 720;
const heldKey = (mediaId: string, s: number) => `${mediaId}@${s.toFixed(3)}`;
/** Aparelho lento: se a cor de um quadro passa de ~22 ms na reprodução, a prévia cai para 360 px (pausado: tamanho total). */
const COLOR_PLAY_W_LOW = 360;
const COLOR_BUDGET_MS = 22;
const TL_MIN = 152;
const TL_MAX = 360;
const TL_DEFAULT = 300;
/** A linha do tempo nunca toma mais que esta fração da altura do editor: a prévia continua sendo a área principal. */
const TL_MAX_FRACTION = 0.42;
/** Sem preferência salva, a linha do tempo começa com esta fração da altura do editor (até TL_DEFAULT). Studio 5.0:
 *  30%, o piso da referência (30–35%); em 1440×900 a prévia 9:16 continua com mais da metade da altura da janela. */
const TL_DEFAULT_FRACTION = 0.3;
const store = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* sem armazenamento local: vale só nesta visita */
  }
};
const fmtS = (s: number) => formatClock(s);
const fmtP = (s: number) => formatClock(s, true);
const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `c${Date.now()}${Math.random().toString(36).slice(2)}`);

async function sniffVideo(file: Blob): Promise<"video/mp4" | "video/quicktime" | null> {
  const b = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const at = (i: number, s: string) => s.split("").every((c, k) => b[i + k] === c.charCodeAt(0));
  if (at(4, "ftyp")) return at(8, "qt  ") ? "video/quicktime" : "video/mp4";
  if (at(4, "moov") || at(4, "wide") || at(4, "mdat") || at(4, "free")) return "video/quicktime";
  return null;
}
/** MP3 (etiqueta ID3 ou quadro MPEG) ou M4A (contêiner MP4; a ausência de vídeo é conferida depois). */
async function sniffAudio(file: Blob): Promise<"audio/mpeg" | "audio/mp4" | null> {
  const b = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const at = (i: number, s: string) => s.split("").every((c, k) => b[i + k] === c.charCodeAt(0));
  if (at(0, "ID3") || (b[0] === 0xff && (b[1]! & 0xe6) === 0xe2)) return "audio/mpeg";
  if (at(4, "ftyp")) return "audio/mp4";
  return null;
}

/** Campo numérico em segundos: mantém o texto digitado (ex.: "1," ou "1.") e só aplica valores completos. */
function SecondsField({ label, value, onCommit, disabled }: { label: string; value: number; onCommit: (v: number) => void; disabled?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (txt: string) => {
    const v = Number(txt.trim().replace(",", "."));
    if (txt.trim() !== "" && Number.isFinite(v)) onCommit(v);
  };
  return (
    <label className="grid gap-1 text-[11px] text-muted-foreground">
      {label}
      <Input
        inputMode="decimal"
        className="h-8 text-xs"
        value={draft ?? String(value)}
        disabled={disabled}
        onChange={(e) => {
          setDraft(e.target.value);
          if (/^\s*\d+([.,]\d+)?\s*$/.test(e.target.value)) commit(e.target.value);
        }}
        onBlur={(e) => (commit(e.target.value), setDraft(null))}
        onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
      />
    </label>
  );
}

const TRANSITION_OPTIONS = [{ id: "none", label: "Corte direto" }, ...TRANSITION_KINDS.map((k) => ({ id: k, label: TRANSITION_LABEL[k] }))];

export function StudioEditor(props: Props) {
  const supabase = useMemo(() => createClient(), []);
  const ask = useConfirm();
  const [hist, setHist] = useState<History<StudioConfig>>(() => startHistory(props.project.config));
  const histRef = useRef(hist);
  const cfg = hist.present;
  const cfgRef = useRef(cfg);
  // M4: quadro da prévia = quadro do arquivo final no formato do projeto (coordenadas do tamanho cheio).
  const out = studioOutputSize(cfg.format);
  const outRatio = out.width / out.height;
  const outRef = useRef(out);
  outRef.current = out;
  // ------------------------------------------------------------ legendas (M5): guardadas fora do config (coluna captions)
  const [caps, setCaps] = useState<StudioCaptions>(() => normalizeCaptions(props.project.captions));
  // Desfazer/refazer das legendas: histórico próprio + pilha única de "tipos de edição" (vídeo × legenda), para que
  // Ctrl+Z desfaça a ÚLTIMA edição, seja qual for. Digitação contínua (< 900 ms) vira uma só etapa.
  const capsRef = useRef(caps);
  const capHist = useRef<{ past: StudioCaptions[]; future: StudioCaptions[]; at: number }>({ past: [], future: [], at: 0 });
  const editKinds = useRef<{ undo: ("cfg" | "caps")[]; redo: ("cfg" | "caps")[] }>({ undo: [], redo: [] });
  const [, setHistTick] = useState(0);
  const changeCaps = useCallback((upd: StudioCaptions | ((c: StudioCaptions) => StudioCaptions)) => {
    const prev = capsRef.current;
    const next = typeof upd === "function" ? upd(prev) : upd;
    if (next === prev) return;
    const h = capHist.current;
    const k = editKinds.current;
    const now = Date.now();
    if (!(k.undo.at(-1) === "caps" && now - h.at < 900)) {
      h.past = [...h.past, prev].slice(-100);
      k.undo = [...k.undo, "caps" as const].slice(-200);
    }
    h.future = [];
    h.at = now;
    k.redo = [];
    capsRef.current = next;
    setCaps(next);
    setHistTick((x) => x + 1);
  }, []);
  const [capSave, setCapSave] = useState<CaptionSaveState>(props.captionsAvailable ? "idle" : "unavailable");
  const [transcribe, setTranscribe] = useState<TranscribeState>({ phase: "idle" });
  const capCues = useMemo(() => captionsOnTimeline(cfg, caps), [cfg, caps]);
  // V4 2.2: legenda vinda de transcrição automática precisa de confirmação do próprio cliente antes de gerar o MP4.
  // A confirmação vale para o texto exato: qualquer mudança no texto pede nova confirmação.
  const capText = useMemo(() => capCues.map((c) => c.t).join("\n"), [capCues]);
  const capsNeedReview = useMemo(() => capCues.length > 0 && capCues.some((c) => caps.tracks[c.mediaId]?.source === "transcript"), [capCues, caps]);
  const [reviewedText, setReviewedText] = useState<string | null>(null);
  const capsReviewed = !capsNeedReview || reviewedText === capText;
  const capRef = useRef({ cues: capCues, style: caps.style });
  capRef.current = { cues: capCues, style: caps.style };
  const firstCapSave = useRef(true);
  useEffect(() => {
    let alive = true;
    setEncodable(null);
    supportedStudioResolutions(cfg.format)
      .then((r) => {
        if (!alive) return;
        setEncodable(r);
        // a resolução escolhida não é suportada: passa para a que o aparelho aceita
        if (r.length && !r.includes(resolution)) setResolution(r[0]!);
      })
      .catch(() => alive && setEncodable([]));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg.format]);
  cfgRef.current = cfg;
  const [title, setTitle] = useState(props.project.title);
  const [library, setLibrary] = useState(props.library);
  const [sources, setSources] = useState<Record<string, Source>>({});
  const [loading, setLoading] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("media");
  const [mediaTab, setMediaTab] = useState<"sources" | "suggested">("sources");
  const [selectedText, setSelectedText] = useState<string | null>(null);
  const selectedTextRef = useRef<string | null>(null);
  selectedTextRef.current = selectedText;
  const [fontError, setFontError] = useState<string | null>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [zoomPx, setZoomPx] = useState<number | null>(null); // null = ajustar à largura
  const [tlWidth, setTlWidth] = useState(800);
  const [mediaQuery, setMediaQuery] = useState("");
  const [snapping, setSnapping] = useState(true);
  const [showWaveforms, setShowWaveforms] = useState(false);
  const [markers, setMarkers] = useState<number[]>([]);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // V5.0: ações dos atalhos definidas depois do efeito do teclado (a ref evita depender da ordem)
  const shortcutRef = useRef<{ toggleMarker: () => void; jump: (dir: -1 | 1) => void }>({ toggleMarker: () => {}, jump: () => {} });
  const markerKey = `zellon:studio:markers:${props.workspaceId}:${props.project.id}`;
  useEffect(() => {
    try {
      setMarkers(normalizeTimelineMarkers(JSON.parse(localStorage.getItem(markerKey) ?? "[]")));
      setSnapping(localStorage.getItem("zellon:studio:snap") !== "0");
    } catch { setMarkers([]); }
  }, [markerKey]);
  const tlRef = useRef<HTMLElement>(null);
  const [tlH, setTlH] = useState<number | null>(null);
  // Layout do workspace: painéis recolhíveis (lembrados neste navegador) e modo foco.
  const [libOpen, setLibOpen] = useState(true);
  const [propsOpen, setPropsOpen] = useState(true);
  // Larguras das colunas laterais (desktop), ajustáveis pela alça e lembradas neste navegador.
  const [libW, resizeLib, libLimits] = usePanelSize("zellon:studio:lib-width", { min: 240, max: 440, initial: 340 });
  const [propsW, resizeProps, propsLimits] = usePanelSize("zellon:studio:props-width", { min: 280, max: 460, initial: 360 });
  const [focus, setFocus] = useState(false);
  const beforeFocus = useRef<{ lib: boolean; props: boolean } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [rootH, setRootH] = useState(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ w: 0, h: 0 });
  // Cor: comparação antes/depois na prévia e cache de tabelas (as mesmas funções do arquivo final).
  const [compare, setCompare] = useState(false);
  const compareRef = useRef(false);
  compareRef.current = compare;
  const playingRef = useRef(false);
  const lutCache = useRef(new Map<string, ColorLut | null>());
  // Transições de imagem (V2): quadros congelados pré-carregados (um vídeo oculto por mídia) e o quadro já pintado
  // com o enquadramento e a cor do clipe que sai — igual ao arquivo final, sem buscas durante a reprodução.
  const heldEls = useRef<Record<string, HTMLVideoElement | null>>({});
  // V3: clipe que sai em movimento durante a transição (vídeo oculto e mudo por mídia)
  const outEls = useRef<Record<string, HTMLVideoElement | null>>({});
  const outRaw = useRef<HTMLCanvasElement | null>(null);
  const liveHeld = useRef<HTMLCanvasElement | null>(null);
  const heldRaw = useRef(new Map<string, HTMLCanvasElement>());
  const heldPainted = useRef(new Map<string, HTMLCanvasElement>());
  const incCanvas = useRef<HTMLCanvasElement | null>(null);
  const workCanvas = useRef<HTMLCanvasElement | null>(null);
  // Áudio da prévia (M0): Web Audio com um ganho por elemento, para tocar volumes acima de 100% como no arquivo.
  const audioCtx = useRef<AudioContext | null>(null);
  const masterGain = useRef<GainNode | null>(null);
  const elementGains = useRef(new WeakMap<HTMLMediaElement, GainNode>());
  const [uploadMsg, setUploadMsg] = useState<string | null>(null);
  const [audioMsg, setAudioMsg] = useState<string | null>(null);
  const [rights, setRights] = useState(false);
  const [resolution, setResolution] = useState<1920 | 1280>(1920);
  // Resoluções que o codificador DESTE aparelho aceita no formato atual (null = ainda verificando).
  const [encodable, setEncodable] = useState<(1920 | 1280)[] | null>(null);
  const [quality, setQuality] = useState<"high" | "medium">("high");
  const [safeZones, setSafeZones] = useState(false);
  // V4 2.4: guia por rede (estimativas conservadoras, não oficiais); escolha guardada neste navegador
  const [safePlatform, setSafePlatformState] = useState<SafePlatform>(() => {
    try {
      const v = globalThis.localStorage?.getItem("zellon:studio:safe-platform");
      return (SAFE_PLATFORMS as readonly string[]).includes(v ?? "") ? (v as SafePlatform) : "instagram_reels";
    } catch {
      return "instagram_reels";
    }
  });
  const setSafePlatform = (p: SafePlatform) => {
    setSafePlatformState(p);
    try { globalThis.localStorage?.setItem("zellon:studio:safe-platform", p); } catch { /* sem armazenamento */ }
  };
  const safeIssues = useMemo(() => (safeZones ? safeZoneIssues(cfg, capCues.length ? caps.style : null, safePlatform) : []), [safeZones, cfg, caps.style, capCues.length, safePlatform]);
  const [render, setRender] = useState<RenderState>({ phase: "idle", progress: 0 });
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoEls = useRef<Record<string, HTMLVideoElement | null>>({});
  const musicEl = useRef<HTMLVideoElement | null>(null);
  // 2ª trilha: elementos próprios (a mesma mídia pode estar nas duas trilhas, em tempos diferentes)
  const ovEls = useRef<Record<string, HTMLVideoElement | null>>({});
  const [selectedOverlay, setSelectedOverlay] = useState<string | null>(null);
  const selectedOverlayRef = useRef<string | null>(null);
  selectedOverlayRef.current = selectedOverlay;
  const lastFrame = useRef<Record<string, HTMLCanvasElement>>({});
  const colorCostRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const lastGroup = useRef<{ g: string; at: number } | null>(null);
  const loadingRef = useRef<Set<string>>(new Set());

  const busy = render.phase === "rendering" || render.phase === "uploading";
  const edit = props.canEdit && !busy;

  // Exportação interrompida (aba fechada no meio): o banco ficou em "renderizando". Volta para rascunho.
  useEffect(() => {
    if (!props.canEdit || !isStaleStudioRender(props.project.renderStatus, props.project.renderStartedAt)) return;
    // A consulta do supabase-js só é enviada quando aguardada (then); `void` sozinho não a executa.
    supabase
      .rpc("set_studio_render_state", { p_project: props.project.id, p_state: "error", p_error: "A exportação anterior foi interrompida antes de terminar. Exporte de novo." })
      .then(() => undefined, () => undefined);
  }, [props.canEdit, props.project.id, props.project.renderStatus, props.project.renderStartedAt, supabase]);

  // Fechar ou recarregar a aba durante a exportação perde o trabalho: o navegador pede confirmação.
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);
  const total = totalDuration(cfg);
  // A régua começa depois dos rótulos fixos das trilhas.
  const fitPx = Math.max(0.1, Math.min(240, (tlWidth - 144) / Math.max(1, total)));
  const pxPerS = zoomPx ?? fitPx;
  const names = useMemo(() => Object.fromEntries(library.map((m) => [m.id, m.name])), [library]);
  const videos = useMemo(() => library.filter((m) => m.kind === "video"), [library]);
  const visibleVideos = useMemo(() => {
    const normalized = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    return videos.filter((m) => normalized(m.name).includes(normalized(mediaQuery.trim())));
  }, [videos, mediaQuery]);
  const posterIds = useMemo(() => [...new Set(cfg.clips.map((c) => c.mediaId))], [cfg.clips]);
  const posters = useTimelineThumbnails(sources, posterIds, playing || busy);
  const waveformIds = useMemo(() => [...new Set(studioMediaIds(cfg))], [cfg]);
  const waveforms = useTimelineWaveforms(sources, waveformIds, showWaveforms, playing || busy);
  const waveformPending = waveformIds.filter((id) => !waveforms[id] && !loadError[id]).length;
  const displayWaveforms = Object.fromEntries(waveformIds.flatMap<[string, WaveformResult]>((id) => waveforms[id] ? [[id, waveforms[id]]] :
    loadError[id] ? [[id, { status: "unavailable" }]] : []));
  const activeMarkers = markers.filter((m) => m <= total);
  const infos = useMemo(() => {
    const out: Record<string, StudioSourceInfo | null> = {};
    for (const id of studioMediaIds(cfg)) out[id] = sources[id]?.info ?? null;
    return out;
  }, [cfg, sources]);
  const issues = validateStudio(cfg, infos);
  // Origem ainda não baixada não é "indisponível": só vira pendência quando o carregamento falhou.
  const notLoaded = studioMediaIds(cfg).filter((id) => !sources[id] && !loadError[id]);
  const pendingLoad = notLoaded.length > 0;
  // Marca d'água: imagem baixada da Biblioteca (URL assinada, RLS do workspace) e decodificada uma vez.
  const [wmState, setWmState] = useState<{ id: string | null; status: "idle" | "loading" | "ready" | "error"; img: WatermarkImage | null; error: string | null }>({
    id: null,
    status: "idle",
    img: null,
    error: null,
  });
  const wmId = cfg.watermark?.mediaId ?? null;
  useEffect(() => {
    if (!wmId) {
      setWmState({ id: null, status: "idle", img: null, error: null });
      return;
    }
    let alive = true;
    setWmState({ id: wmId, status: "loading", img: null, error: null });
    void (async () => {
      try {
        const { url, reason } = await getPlaybackAction(props.slug, wmId);
        if (!url) throw new Error(playbackErrorMessage(reason, "image"));
        const res = await fetch(url);
        if (!res.ok) throw new Error("Não foi possível baixar a imagem.");
        const img = await loadWatermarkImage(await res.blob());
        if (alive) setWmState({ id: wmId, status: "ready", img, error: null });
      } catch (e) {
        if (alive) setWmState({ id: wmId, status: "error", img: null, error: e instanceof Error ? e.message : "Falha ao carregar a imagem." });
      }
    })();
    return () => {
      alive = false;
    };
  }, [wmId, props.slug]);
  const wmImgRef = useRef<WatermarkImage | null>(null);
  wmImgRef.current = wmState.status === "ready" && wmState.id === wmId ? wmState.img : null;
  const shownIssues = issues.filter((i) => !(pendingLoad && (i.code.startsWith("missing_") || i.code === "music_missing")));
  // Tamanho estimado (taxas medidas): acima do limite de envio, bloqueia ANTES de gastar minutos renderizando.
  const dimLabel = (r: 1920 | 1280) => { const d = studioOutputSize(cfg.format, r); return `${d.width}×${d.height}`; };
  const estBytes = estimateStudioExportBytes(total, resolution, quality);
  const tooBig = total > 0 && estBytes > MAX_SPLIT_BYTES;
  // primeira configuração menor que cabe no limite (sugerida com um clique)
  let fitAlt: readonly [1920 | 1280, "high" | "medium", string] | undefined;
  if (tooBig) {
    const alt = (
      [
        [1920, "medium", `${dimLabel(1920)} em qualidade média`],
        [1280, "high", `${dimLabel(1280)} em qualidade alta`],
        [1280, "medium", `${dimLabel(1280)} em qualidade média`],
      ] as const
    ).find(([r, q]) => estimateStudioExportBytes(total, r, q) <= MAX_SPLIT_BYTES);
    fitAlt = alt;
    shownIssues.push({
      code: "too_big",
      message:
        `O arquivo ficaria com cerca de ${Math.round(estBytes / 1048576)} MB; o limite de envio é 50 MB (cerca de ${fmtS(maxStudioSecondsFor(MAX_SPLIT_BYTES, resolution, quality))} nesta configuração). ` +
        (alt ? `Escolha ${alt[2]} ou encurte o vídeo.` : "Encurte o vídeo."),
      blocking: true,
    });
  }
  if (cfg.watermark && wmState.status === "error") {
    shownIssues.push({ code: "watermark", message: "A imagem da marca d'água não carregou. Escolha outra ou remova a marca d'água.", blocking: true });
  }
  if (cfg.watermark && wmState.status === "loading") {
    shownIssues.push({ code: "watermark_loading", message: "Carregando a imagem da marca d'água…", blocking: true });
  }
  const blocking = shownIssues.filter((i) => i.blocking);
  const sel = cfg.clips.find((c) => c.id === selected) ?? null;
  // V4.1: silêncios do áudio (envelope de picos já calculado para a forma de onda) para confirmar os cortes.
  const selWave = sel ? waveforms[sel.mediaId] : undefined;
  const selAudioSilence = useMemo(
    () => (!showWaveforms || !selWave ? undefined : selWave.status === "ready" ? silentRanges(selWave.envelope, 0, selWave.envelope.durationS, 0.02, 0.2) : null),
    [selWave, showWaveforms],
  );
  const selIndex = sel ? cfg.clips.indexOf(sel) : -1;

  // ------------------------------------------------------------ histórico (desfazer/refazer)
  /** Aplica uma edição. `group` junta ajustes contínuos (arrastar um controle) numa só etapa de desfazer. */
  const apply = useCallback((fn: (c: StudioConfig) => StudioConfig, group?: string) => {
    const h = histRef.current;
    const next = fn(h.present);
    if (next === h.present) return;
    const now = Date.now();
    const lg = lastGroup.current;
    const merge = group && lg && lg.g === group && now - lg.at < 900;
    const nh = merge ? { ...h, present: next } : pushHistory(h, next);
    if (!merge) {
      editKinds.current = { undo: [...editKinds.current.undo, "cfg" as const].slice(-200), redo: [] };
      capHist.current.future = [];
    }
    lastGroup.current = group ? { g: group, at: now } : null;
    histRef.current = nh;
    setHist(nh);
  }, []);
  /** Grava um dado medido (não é uma edição): entra no estado atual sem criar etapa de desfazer. */
  const applySilently = useCallback((fn: (c: StudioConfig) => StudioConfig) => {
    const h = histRef.current;
    const next = fn(h.present);
    if (next === h.present) return;
    histRef.current = { ...h, present: next };
    setHist(histRef.current);
  }, []);

  // ------------------------------------------------------------ normalização: mede a loudness de cada vídeo (uma vez)
  const [measuring, setMeasuring] = useState<string | null>(null);
  const [lufsError, setLufsError] = useState<string | null>(null);
  const measured = useRef(new Map<string, { lufs: number | null; peak: number }>());
  useEffect(() => {
    if (!cfg.audio?.normalize || measuring) return;
    const pending = studioMediaIds({ ...cfg, music: null }).find((id) => !cfg.audio?.loudness[id] && sources[id]);
    if (!pending) return;
    const known = measured.current.get(pending);
    if (known) {
      applySilently((c) => setStudioAudio(c, { loudness: { [pending]: known } }));
      return;
    }
    setMeasuring(pending);
    setLufsError(null);
    const t0 = performance.now();
    void measureSourceLoudness(sources[pending]!.blob)
      .then((r) => {
        measured.current.set(pending, r);
        // tempo de medição visível nas ferramentas de desempenho do navegador
        performance.measure(`rf-lufs ${pending}`, { start: t0, end: performance.now() });
        applySilently((c) => setStudioAudio(c, { loudness: { [pending]: r } }));
      })
      .catch(() => {
        const fail = { lufs: null, peak: 0 };
        measured.current.set(pending, fail);
        setLufsError("Não foi possível medir o áudio de um dos vídeos; ele fica com o volume original.");
        applySilently((c) => setStudioAudio(c, { loudness: { [pending]: fail } }));
      })
      .finally(() => setMeasuring(null));
  }, [cfg, sources, measuring, applySilently]);

  // V3: redução da música durante a fala — detecta localmente os trechos com som de cada vídeo (uma vez por mídia)
  const [detecting, setDetecting] = useState<string | null>(null);
  const [selectedSfx, setSelectedSfx] = useState<string | null>(null);
  const detected = useRef(new Map<string, [number, number][]>());
  useEffect(() => {
    if (!cfg.audio?.duck || !cfg.music || detecting) return;
    // sem trechos gravados (ou lista vazia de uma análise anterior): analisa uma vez por sessão; vazio não é gravado
    const pending = studioMediaIds({ ...cfg, music: null }).find((id) => !cfg.audio?.speech?.[id]?.length && sources[id] && !detected.current.has(id));
    if (!pending) return;
    setDetecting(pending);
    // Sem cancelamento na limpeza do efeito: a troca de `detecting` re-executa o efeito e abortaria a própria
    // análise. O resultado vale por mídia, então aplicá-lo depois de outras edições continua correto.
    void measureSoundRegions(sources[pending]!.blob)
      .then(
        (r) => {
          detected.current.set(pending, r);
          if (r.length) applySilently((c) => setStudioAudio(c, { speech: { ...(c.audio?.speech ?? {}), [pending]: r } }));
        },
        () => detected.current.set(pending, []),
      )
      .finally(() => setDetecting(null));
  }, [cfg, sources, detecting, applySilently]);
  const toggleTrack = (k: AudioTrack) =>
    apply((c) => {
      const cur = c.audio?.muted ?? [];
      return setStudioAudio(c, { muted: cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k] });
    });

  const undo = useCallback(() => {
    lastGroup.current = null;
    const k = editKinds.current;
    const ch = capHist.current;
    const kind = k.undo.at(-1) ?? (histRef.current.past.length ? "cfg" : ch.past.length ? "caps" : null);
    if (!kind) return;
    k.undo = k.undo.slice(0, -1);
    k.redo = [...k.redo, kind];
    if (kind === "caps" && ch.past.length) {
      ch.future = [capsRef.current, ...ch.future];
      capsRef.current = ch.past.at(-1)!;
      ch.past = ch.past.slice(0, -1);
      ch.at = 0;
      setCaps(capsRef.current);
      setHistTick((x) => x + 1);
      return;
    }
    histRef.current = undoHistory(histRef.current);
    setHist(histRef.current);
  }, []);
  const redo = useCallback(() => {
    lastGroup.current = null;
    const k = editKinds.current;
    const ch = capHist.current;
    const kind = k.redo.at(-1) ?? (histRef.current.future.length ? "cfg" : ch.future.length ? "caps" : null);
    if (!kind) return;
    k.redo = k.redo.slice(0, -1);
    k.undo = [...k.undo, kind];
    if (kind === "caps" && ch.future.length) {
      ch.past = [...ch.past, capsRef.current];
      capsRef.current = ch.future[0]!;
      ch.future = ch.future.slice(1);
      ch.at = 0;
      setCaps(capsRef.current);
      setHistTick((x) => x + 1);
      return;
    }
    histRef.current = redoHistory(histRef.current);
    setHist(histRef.current);
  }, []);

  // ------------------------------------------------------------ origens (baixadas da Biblioteca, nunca alteradas)
  const ensureSource = useCallback(
    async (mediaId: string): Promise<StudioSourceInfo | null> => {
      if (sources[mediaId]) return sources[mediaId]!.info;
      if (loadingRef.current.has(mediaId)) return null;
      loadingRef.current.add(mediaId);
      setLoading((l) => ({ ...l, [mediaId]: "Carregando…" }));
      setLoadError((e) => {
        const rest = { ...e };
        delete rest[mediaId];
        return rest;
      });
      try {
        const { url, reason } = await getPlaybackAction(props.slug, mediaId);
        if (!url) throw new SplitRenderError("fetch", playbackErrorMessage(reason));
        const res = await fetch(url);
        if (!res.ok) throw new SplitRenderError("fetch", "Não foi possível baixar o vídeo da Biblioteca.");
        const blob = await res.blob();
        const info = await probeStudioSource(blob);
        setSources((s) => ({ ...s, [mediaId]: { blob, url: URL.createObjectURL(blob), info } }));
        return info;
      } catch (e) {
        setLoadError((x) => ({ ...x, [mediaId]: e instanceof SplitRenderError ? e.message : "Falha ao carregar o vídeo." }));
        return null;
      } finally {
        loadingRef.current.delete(mediaId);
        setLoading((l) => {
          const rest = { ...l };
          delete rest[mediaId];
          return rest;
        });
      }
    },
    [props.slug, sources],
  );

  useEffect(() => {
    for (const id of studioMediaIds(cfg)) if (!sources[id] && !loadingRef.current.has(id) && !loadError[id]) void ensureSource(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg]);
  // Libera, ao sair, TODOS os endereços locais criados (fontes carregadas depois e o MP4 exportado), não só os da 1ª renderização.
  const sourcesRef = useRef(sources);
  sourcesRef.current = sources;
  const exportUrlRef = useRef<string | null>(null);
  useEffect(
    () => () => {
      Object.values(sourcesRef.current).forEach((s) => URL.revokeObjectURL(s.url));
      if (exportUrlRef.current) URL.revokeObjectURL(exportUrlRef.current);
    },
    [],
  );

  async function addFromLibrary(mediaId: string) {
    const info = await ensureSource(mediaId);
    if (!info) return;
    const clip = makeClip(newId(), mediaId, info.durationS);
    const at = selIndex >= 0 ? selIndex + 1 : cfgRef.current.clips.length;
    apply((c) => addClip(c, clip, at));
    setSelected(clip.id);
    setSelectedText(null);
    setSelectedOverlay(null);
  }

  /** Coloca o vídeo na 2ª trilha a partir do cursor (no primeiro espaço livre), como PiP. */
  async function overlayFromLibrary(mediaId: string, track?: 3) {
    const info = await ensureSource(mediaId);
    if (!info) return;
    const id = newId();
    const next = addOverlay(cfgRef.current, { id, mediaId, sourceDurationS: info.durationS, atS: tRef.current, track });
    if (!next) {
      setUploadMsg("Sem espaço livre nessa trilha. Mova o cursor ou encurte outra sobreposição.");
      return;
    }
    setUploadMsg(null);
    apply(() => next);
    setSelected(null);
    setSelectedText(null);
    setSelectedOverlay(id);
  }

  async function chooseMusic(mediaId: string | null) {
    if (!mediaId) return apply((c) => ({ ...c, music: null }));
    const info = await ensureSource(mediaId);
    if (!info) return;
    if (!info.hasAudio) {
      setLoadError((x) => ({ ...x, [mediaId]: "Este vídeo não tem áudio; não serve como música." }));
      return;
    }
    apply((c) => ({ ...c, music: makeMusic(mediaId, names[mediaId] ?? "Música", info.durationS) }));
  }

  async function upload(file: File) {
    setUploadMsg(null);
    try {
      if (file.size > MAX_SPLIT_BYTES) throw new SplitRenderError("too_large", "Arquivo grande demais: o limite atual é 50 MB por vídeo.");
      const mime = await sniffVideo(file);
      if (!mime) throw new SplitRenderError("bad_type", "Formato não aceito. Use MP4 ou MOV.");
      setUploadMsg("Verificando o vídeo…");
      const info = await probeStudioSource(file);
      if (!(info.width > 0)) throw new SplitRenderError("no_video", "Esse arquivo não tem imagem. Para usar como música, envie em Áudio.");
      setUploadMsg("Enviando para a Biblioteca…");
      const name = file.name.replace(/\.[A-Za-z0-9]{1,5}$/, "");
      // Miniatura feita no navegador: em produção o worker (Edge Function) não tem ffmpeg para gerá-la.
      const thumbnail = await makeThumbnail(file).catch(() => null);
      const { mediaId } = await uploadToLibrary(supabase, { workspaceId: props.workspaceId, blob: file, name, mime, thumbnail });
      setLibrary((l) => [{ id: mediaId, name, durationS: info.durationS, size: `${info.width}×${info.height}`, hasAudio: info.hasAudio, status: "uploaded", kind: "video" }, ...l]);
      setSources((s) => ({ ...s, [mediaId]: { blob: file, url: URL.createObjectURL(file), info } }));
      setUploadMsg(null);
    } catch (e) {
      setUploadMsg(e instanceof SplitRenderError ? e.message : "Falha ao enviar o vídeo.");
    }
  }

  /** MP3/M4A para a música de fundo: confere o tipo real, envia para a Biblioteca e já escolhe como música. */
  async function uploadAudio(file: File) {
    setAudioMsg(null);
    try {
      if (file.size > MAX_SPLIT_BYTES) throw new SplitRenderError("too_large", "Arquivo grande demais: o limite atual é 50 MB por arquivo.");
      const sniffed = await sniffAudio(file);
      if (!sniffed) throw new SplitRenderError("bad_type", "Formato não aceito. Use MP3 ou M4A.");
      setAudioMsg("Verificando o áudio…");
      const info = await probeStudioSource(file);
      if (info.width > 0) throw new SplitRenderError("has_video", "Esse arquivo tem vídeo. Envie-o em Mídia; ele também pode ser usado como música.");
      setAudioMsg("Enviando para a Biblioteca…");
      const name = file.name.replace(/\.[A-Za-z0-9]{1,5}$/, "");
      const { mediaId } = await uploadToLibrary(supabase, { workspaceId: props.workspaceId, blob: file, name, mime: sniffed });
      setLibrary((l) => [{ id: mediaId, name, durationS: info.durationS, size: null, hasAudio: true, status: "uploaded", kind: "audio" }, ...l]);
      setSources((s) => ({ ...s, [mediaId]: { blob: file, url: URL.createObjectURL(file), info } }));
      apply((c) => ({ ...c, music: makeMusic(mediaId, name, info.durationS) }));
      setAudioMsg(null); return true;
    } catch (e) {
      setAudioMsg(e instanceof SplitRenderError ? e.message : "Falha ao enviar o áudio."); return false;
    }
  }

  // ------------------------------------------------------------ salvamento automático (só a configuração)
  // V3: reaproveita o salvamento confiável da Tela Dividida (lib/editor/reliable-save): rascunho imediato no
  // aparelho, envios em ordem (uma resposta antiga nunca vence uma edição mais nova), "Salvo" só com uma linha
  // confirmada, novas tentativas automáticas e aviso ao fechar a aba. O rascunho registra o usuário e expira em
  // 7 dias; só é oferecido ao mesmo usuário, no mesmo projeto (que o banco já autorizou pelo RLS).
  const [uid, setUid] = useState<string | null>(null);
  // a chave inclui o usuário: o rascunho de uma pessoa nunca é lido por outra conta no mesmo aparelho
  const dKey = `zellon:studio:pendente:${props.workspaceId}:${props.project.id}:${uid ?? "-"}`;
  type Persisted = { title: string; cfg: StudioConfig };
  const { state: saveState, sid: saveSid, retryNow } = useReliableSave<Persisted>({
    storageKey: dKey,
    enabled: props.canEdit && uid !== null,
    data: { title, cfg },
    base: null,
    save: async (d) => {
      const { data, error } = await supabase
        .from("studio_projects")
        .update({ title: d.title.trim() || "Vídeo sem título", config: d.cfg })
        .eq("id", props.project.id)
        .select("id");
      return !error && Array.isArray(data) && data.length === 1;
    },
  });
  const [draft, setDraft] = useState<PendingDraft<Persisted> | null>(null);
  useEffect(() => {
    let alive = true;
    // se a sessão não puder ser lida, o salvamento continua (chave "sem-sessao"); só não há oferta de recuperação
    void Promise.resolve()
      .then(() => supabase.auth.getSession())
      .catch(() => ({ data: { session: null } }))
      .then(({ data }) => {
      const id = data.session?.user.id ?? null;
      if (!alive) return;
      setUid(id ?? "sem-sessao");
      if (!id || !props.canEdit) return;
      const key = `zellon:studio:pendente:${props.workspaceId}:${props.project.id}:${id}`;
      const d = readDraft<Persisted>(key);
      if (!d || d.sid === saveSid) return;
      if (Date.now() - d.at > 7 * 24 * 3600 * 1000) { removeDraft(key); return; }
      const same = JSON.stringify(normalizeStudio(d.data.cfg)) === JSON.stringify(props.project.config) && d.data.title === props.project.title;
      if (same) removeDraft(key);
      else setDraft(d);
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só na abertura
  }, []);

  // ------------------------------------------------------------ prévia: mesmo tempo e enquadramento do arquivo final
  const drawFrame = useCallback(() => {
    const c = canvasRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const conf = cfgRef.current;
    const OUT = outRef.current;
    const OUT_RATIO = OUT.width / OUT.height;
    // O buffer acompanha o tamanho exibido (× densidade de pixels); o desenho é sempre em coordenadas do arquivo final.
    const k = c.width / OUT.width;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.imageSmoothingQuality = "high";
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, OUT.width, OUT.height);
    const loc = locate(conf, tRef.current);
    if (!loc) {
      ctx.fillStyle = "#8b8b99";
      ctx.font = "600 44px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Adicione clipes à linha do tempo", OUT.width / 2, OUT.height / 2);
      return;
    }
    const id = loc.clip.mediaId;
    const v = videoEls.current[id];
    if (v && v.readyState >= 2 && !v.seeking && v.videoWidth) {
      let cache = lastFrame.current[id];
      if (!cache || cache.width !== v.videoWidth || cache.height !== v.videoHeight) {
        cache = document.createElement("canvas");
        cache.width = v.videoWidth;
        cache.height = v.videoHeight;
        lastFrame.current[id] = cache;
      }
      cache.getContext("2d")!.drawImage(v, 0, 0);
    }
    const frame = lastFrame.current[id];
    // 2ª trilha ativa neste instante: quadro do elemento próprio + geometria (a mesma do arquivo final)
    const layers = activeOverlays(conf,tRef.current).map(on=>{
      const key = `ov:${overlaySourceKey(on.overlay)}`;
      const ve = ovEls.current[overlaySourceKey(on.overlay)];
      if (ve && ve.readyState >= 2 && !ve.seeking && ve.videoWidth) {
        let cache=lastFrame.current[key];
        if(!cache || cache.width!==ve.videoWidth || cache.height!==ve.videoHeight) {
          cache=document.createElement("canvas");cache.width=ve.videoWidth;cache.height=ve.videoHeight;lastFrame.current[key]=cache;
        }
        cache.getContext("2d")!.drawImage(ve,0,0);
      }
      const frame=lastFrame.current[key]??null;
      return {on,frame,layout:frameLayout(on.overlay,OUT.width,OUT.height,frame?frame.width/frame.height:16/9)};
    });
    const lay = layers.find(x=>x.on.overlay.track!==3)?.layout ?? frameLayout(null,OUT.width,OUT.height,1);
    const M = lay.main;
    if (frame) {
      const tf = transformAt(loc.clip, loc.sourceS);
      const key = colorKey(loc.clip.color);
      if (!lutCache.current.has(key)) lutCache.current.set(key, buildColorLut(loc.clip.color));
      const lut = lutCache.current.get(key)!;
      if (!lut) {
        paintTransformed(ctx, frame, M, tf, (crop, d) => ctx.drawImage(frame, crop.x, crop.y, crop.w, crop.h, d.x, d.y, d.w, d.h));
      } else {
        // Mesma tabela do arquivo final, aplicada nos pixels. Reproduzindo: quadro de até 540 px de largura
        // (mantém a fluidez); pausado: no tamanho do buffer.
        const ww = playingRef.current ? Math.min(c.width, colorCostRef.current > COLOR_BUDGET_MS ? COLOR_PLAY_W_LOW : COLOR_PLAY_W) : c.width;
        const wh = Math.round(ww / OUT_RATIO);
        const work = (workCanvas.current ??= document.createElement("canvas"));
        if (work.width !== ww || work.height !== wh) {
          work.width = ww;
          work.height = wh;
        }
        const wctx = work.getContext("2d", { willReadFrequently: true })!;
        wctx.imageSmoothingQuality = "high";
        const sk = ww / OUT.width;
        wctx.fillStyle = "#000";
        wctx.fillRect(0, 0, ww, wh);
        paintTransformed(wctx, frame, { x: M.x * sk, y: M.y * sk, w: M.w * sk, h: M.h * sk }, tf, (crop, d) => wctx.drawImage(frame, crop.x, crop.y, crop.w, crop.h, d.x, d.y, d.w, d.h));
        const img = wctx.getImageData(0, 0, ww, wh);
        const tc = performance.now();
        applyColorLut(img.data, ww, lut, compareRef.current ? Math.floor(ww / 2) : 0, ww, { frame: Math.round(tRef.current * STUDIO_OUTPUT.fps) });
        // média móvel do custo por quadro na resolução de reprodução (decide a resolução dos próximos quadros)
        if (playingRef.current) colorCostRef.current = colorCostRef.current * 0.8 + (performance.now() - tc) * (COLOR_PLAY_W / ww) * 0.2;
        wctx.putImageData(img, 0, 0);
        ctx.drawImage(work, 0, 0, OUT.width, OUT.height);
        if (compareRef.current) {
          ctx.fillStyle = "rgba(255,255,255,0.9)";
          ctx.fillRect(OUT.width / 2 - 2, 0, 4, OUT.height);
          ctx.font = "700 40px system-ui, sans-serif";
          ctx.textAlign = "center";
          for (const [txt, x] of [["Antes", OUT.width / 4], ["Depois", (OUT.width * 3) / 4]] as const) {
            ctx.fillStyle = "rgba(0,0,0,0.6)";
            ctx.fillRect(x - 100, 36, 200, 64);
            ctx.fillStyle = "#fff";
            ctx.fillText(txt, x, 82);
          }
        }
      }
    } else {
      ctx.fillStyle = "#8b8b99";
      ctx.font = "600 44px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(loading[id] ? "Carregando vídeo…" : loadError[id] ? "Vídeo indisponível" : "…", OUT.width / 2, OUT.height / 2);
    }
    // 2ª trilha: depois da cor do clipe principal, antes da marca d'água, dos textos e da legenda (como no arquivo)
    const itr = imageTransitionAt(conf.clips, loc.index, loc.localS, clipDuration);
    if (itr) {
      const prev = conf.clips[loc.index - 1]!;
      const hs = heldSourceS(conf.clips, loc.index, clipDuration, STUDIO_OUTPUT.fps)!;
      const want = outgoingSourceS(conf.clips, loc.index, loc.localS, clipDuration, STUDIO_OUTPUT.fps)!;
      const ve = outEls.current[prev.mediaId];
      const liveOk = Boolean(ve && ve.readyState >= 2 && !ve.seeking && ve.videoWidth && Math.abs(ve.currentTime - want) < (playingRef.current ? 0.25 : 0.04));
      if (ve && !playingRef.current && !liveOk && !ve.seeking && ve.readyState >= 1) ve.currentTime = want;
      let live: HTMLCanvasElement | null = null;
      if (liveOk && ve) {
        const sc = Math.min(1, HELD_RAW_W / ve.videoWidth);
        const cv = (outRaw.current ??= document.createElement("canvas"));
        const rw = Math.round(ve.videoWidth * sc), rh = Math.round(ve.videoHeight * sc);
        if (cv.width !== rw || cv.height !== rh) { cv.width = rw; cv.height = rh; }
        cv.getContext("2d")!.drawImage(ve, 0, 0, rw, rh);
        live = cv;
      }
      const raw = live ?? heldRaw.current.get(heldKey(prev.mediaId, hs)) ?? null;
      const rawS = live ? want : hs;
      let held: HTMLCanvasElement | null = null;
      if (raw) {
        const tHeld = tRef.current - loc.localS - 1 / STUDIO_OUTPUT.fps;
        const hl = activeOverlays(conf, tHeld).find((x) => x.overlay.track !== 3);
        const hsrc = hl ? lastFrame.current[`ov:${overlaySourceKey(hl.overlay)}`] : null;
        const HM = frameLayout(hl?.overlay ?? null, OUT.width, OUT.height, hsrc ? hsrc.width / hsrc.height : 16 / 9).main;
        const pk = `${live ? `live@${want.toFixed(3)}` : heldKey(prev.mediaId, hs)}|${colorKey(prev.color)}|${c.width}|${HM.x},${HM.y},${HM.w},${HM.h}|${JSON.stringify(transformAt(prev, rawS))}`;
        held = live ? null : heldPainted.current.get(pk) ?? null;
        if (!held) {
          // ao vivo: um canvas reaproveitado, em resolução reduzida durante a reprodução (prévia adaptativa)
          held = live ? (liveHeld.current ??= document.createElement("canvas")) : document.createElement("canvas");
          const hw = live && playingRef.current ? Math.min(c.width, COLOR_PLAY_W) : c.width;
          const hh = Math.round((hw * c.height) / c.width);
          if (held.width !== hw || held.height !== hh) { held.width = hw; held.height = hh; }
          const hctx = held.getContext("2d", { willReadFrequently: true })!;
          hctx.setTransform(held.width / OUT.width, 0, 0, held.width / OUT.width, 0, 0);
          hctx.imageSmoothingQuality = "high";
          hctx.fillStyle = "#000";
          hctx.fillRect(0, 0, OUT.width, OUT.height);
          paintTransformed(hctx, raw, HM, transformAt(prev, rawS), (crop, d) => hctx.drawImage(raw, crop.x, crop.y, crop.w, crop.h, d.x, d.y, d.w, d.h));
          const pkey = colorKey(prev.color);
          if (!lutCache.current.has(pkey)) lutCache.current.set(pkey, buildColorLut(prev.color));
          const plut = lutCache.current.get(pkey);
          if (plut) {
            const img = hctx.getImageData(0, 0, held.width, held.height);
            applyColorLut(img.data, held.width, plut, 0, held.width, { frame: Math.round(tHeld * STUDIO_OUTPUT.fps) });
            hctx.putImageData(img, 0, 0);
          }
          if (!live) {
            if (heldPainted.current.size >= HELD_MAX) heldPainted.current.delete(heldPainted.current.keys().next().value!);
            heldPainted.current.set(pk, held);
          }
        }
      }
      const inc = (incCanvas.current ??= document.createElement("canvas"));
      if (inc.width !== c.width || inc.height !== c.height) {
        inc.width = c.width;
        inc.height = c.height;
      }
      const ictx = inc.getContext("2d")!;
      ictx.setTransform(1, 0, 0, 1, 0, 0);
      ictx.drawImage(c, 0, 0);
      drawTransition(ctx, inc, held, itr.kind, itr.p, OUT.width, OUT.height);
    }
    paintTransition(ctx, transitionAt(conf.clips, loc.index, loc.localS, clipDuration), OUT.width, OUT.height);
    for (const {on,frame,layout} of layers) {
      const R=layout.overlay; if(!R)continue;
      if(frame) paintTransformed(ctx,frame,R,{...on.overlay,rotation:on.overlay.rotation??0,opacity:on.overlay.opacity??1},(crop,d)=>ctx.drawImage(frame,crop.x,crop.y,crop.w,crop.h,d.x,d.y,d.w,d.h));
      else {ctx.fillStyle="#1f1f29";ctx.fillRect(R.x,R.y,R.w,R.h);}
      if(on.overlay.id===selectedOverlayRef.current&&!playingRef.current){
        ctx.save();ctx.setLineDash([12,8]);ctx.lineWidth=4;ctx.strokeStyle="rgba(167,139,250,0.95)";ctx.strokeRect(R.x+2,R.y+2,R.w-4,R.h-4);ctx.restore();
      }
    }
  }, [loading, loadError]);
  /** Quadro + textos (mesma função de desenho da exportação) + contorno do texto selecionado (só na prévia). */
  const draw = useCallback(() => {
    drawFrame();
    const ctx = canvasRef.current?.getContext("2d");
    const texts = cfgRef.current.texts;
    const cap = capRef.current;
    const wm = cfgRef.current.watermark;
    if (!ctx || (!texts?.length && !cap.cues.length && !(wm && wmImgRef.current))) return;
    const W = outRef.current.width;
    const H = outRef.current.height;
    // mesma ordem do arquivo final: marca d'água → textos → legenda
    drawWatermark(ctx, wm, wmImgRef.current, W, H, tRef.current);
    if (texts?.length) drawTexts(ctx, texts, tRef.current, W, H);
    // legendas (M5): por cima dos textos, como no arquivo final
    if (cap.cues.length) drawCaptions(ctx, cap.cues, cap.style, tRef.current, W, H);
    const sx = texts?.find((x) => x.id === selectedTextRef.current);
    if (sx && tRef.current >= sx.startS && tRef.current < sx.endS && !playingRef.current) {
      const b = textBox(ctx, sx, W, H);
      ctx.save();
      ctx.setLineDash([12, 8]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(167,139,250,0.95)";
      ctx.strokeRect(b.x - 6, b.y - 6, b.w + 12, b.h + 12);
      ctx.restore();
    }
  }, [drawFrame]);
  // redesenha quando a imagem da marca d'água carrega ou muda de canto/tamanho/opacidade
  useEffect(() => {
    if (!playingRef.current) draw();
  }, [draw, wmState, cfg.watermark]);
  const tRef = useRef(0);
  // 2ª trilha: sem seleção válida (projeto recém-aberto/recarregado ou clipe removido) → seleciona o clipe sob o cursor,
  // senão o primeiro, para os controles aparecerem sem clique extra. Só troca quando a seleção atual não existe mais.
  const overlayIds = (cfg.overlays ?? []).map((o) => o.id).join(",");
  useEffect(() => {
    const list = cfg.overlays ?? [];
    if (selected || selectedText || !list.length || (selectedOverlay && list.some((o) => o.id === selectedOverlay))) return;
    setSelectedOverlay(overlayAt(cfg, tRef.current)?.overlay.id ?? list[0]!.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reage só à lista de ids e à seleção
  }, [overlayIds, selectedOverlay, selected, selectedText]);
  tRef.current = t;

  /** Posiciona os elementos de mídia no instante `time` (pausado). */
  const seek = useCallback(
    (time: number) => {
      const conf = cfgRef.current;
      const tt = Math.max(0, Math.min(time, totalDuration(conf)));
      tRef.current = tt;
      setT(tt);
      const loc = locate(conf, tt);
      if (loc) {
        const v = videoEls.current[loc.clip.mediaId];
        if (v && Math.abs(v.currentTime - loc.sourceS) > 0.01) v.currentTime = loc.sourceS;
      }
      const m = musicEl.current;
      const ms = musicSourceTime(conf, tt);
      if (m && ms !== null) m.currentTime = ms;
      for(const on of activeOverlays(conf,tt)){
        const ve=ovEls.current[overlaySourceKey(on.overlay)];
        if(ve&&Math.abs(ve.currentTime-on.sourceS)>.01)ve.currentTime=on.sourceS;
      }
      draw();
    },
    [draw],
  );

  useEffect(() => {
    if (!playing) seek(Math.min(tRef.current, total));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg, sources]);
  useEffect(() => {
    const els = [...Object.values(videoEls.current), ...Object.values(ovEls.current)].filter(Boolean) as HTMLVideoElement[];
    els.forEach((v) => (v.addEventListener("seeked", draw), v.addEventListener("loadeddata", draw)));
    draw();
    return () => els.forEach((v) => (v.removeEventListener("seeked", draw), v.removeEventListener("loadeddata", draw)));
  }, [draw, sources]);

  // Quadros congelados das transições de imagem: lista do que o projeto precisa (mídia + tempo da origem).
  const heldNeeds = useMemo(() => {
    const out: { mediaId: string; s: number; key: string }[] = [];
    cfg.clips.forEach((cl, k) => {
      if (k === 0) return;
      const tr = cfg.clips[k - 1]!.transition;
      if (!tr || !isImageTransition(tr.kind)) return;
      const mediaId = cfg.clips[k - 1]!.mediaId;
      const s = heldSourceS(cfg.clips, k, clipDuration, STUDIO_OUTPUT.fps)!;
      out.push({ mediaId, s, key: heldKey(mediaId, s) });
      void cl;
    });
    return out.slice(0, HELD_MAX);
  }, [cfg.clips]);
  const heldMedia = useMemo(() => [...new Set(heldNeeds.map((n) => n.mediaId))].filter((id) => sources[id]), [heldNeeds, sources]);
  useEffect(() => {
    // descarta o que não é mais usado
    const want = new Set(heldNeeds.map((n) => n.key));
    for (const key of [...heldRaw.current.keys()]) if (!want.has(key)) heldRaw.current.delete(key);
    let cancelled = false;
    const run = async () => {
      for (const n of heldNeeds) {
        if (cancelled) return;
        if (heldRaw.current.has(n.key)) continue;
        const v = heldEls.current[n.mediaId];
        if (!v) continue;
        if (v.readyState < 1) await new Promise<void>((res) => v.addEventListener("loadedmetadata", () => res(), { once: true }));
        await new Promise<void>((res) => {
          const done = () => res();
          v.addEventListener("seeked", done, { once: true });
          v.currentTime = Math.min(n.s, Math.max(0, (v.duration || n.s) - 0.001));
          setTimeout(done, 4000);
        });
        if (cancelled || !v.videoWidth) continue;
        const sc = Math.min(1, HELD_RAW_W / v.videoWidth);
        const cv = document.createElement("canvas");
        cv.width = Math.round(v.videoWidth * sc);
        cv.height = Math.round(v.videoHeight * sc);
        cv.getContext("2d")!.drawImage(v, 0, 0, cv.width, cv.height);
        heldRaw.current.set(n.key, cv);
        heldPainted.current.clear();
        if (!playingRef.current) draw();
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [heldNeeds, heldMedia, draw]);

  /** Contexto de áudio criado/retomado num gesto da pessoa (política de reprodução automática dos navegadores). */
  const ensureAudio = useCallback(() => {
    if (typeof window === "undefined") return null;
    if (!audioCtx.current) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      try {
        const ac = new AC();
        const master = ac.createGain();
        master.connect(ac.destination);
        audioCtx.current = ac;
        masterGain.current = master;
      } catch {
        return null;
      }
    }
    if (audioCtx.current.state === "suspended") void audioCtx.current.resume().catch(() => undefined);
    return audioCtx.current;
  }, []);
  /** Ganho do elemento (criado uma vez por elemento). `null` = sem Web Audio: cai no volume do elemento (máx. 100%). */
  const gainFor = useCallback(
    (el: HTMLMediaElement) => {
      const known = elementGains.current.get(el);
      if (known) return known;
      const ac = ensureAudio();
      if (!ac || !masterGain.current) return null;
      try {
        const g = ac.createGain();
        ac.createMediaElementSource(el).connect(g).connect(masterGain.current);
        el.volume = 1;
        el.muted = false;
        elementGains.current.set(el, g);
        return g;
      } catch {
        return null;
      }
    },
    [ensureAudio],
  );
  useEffect(() => () => void audioCtx.current?.close().catch(() => undefined), []);
  // Efeitos sonoros (V2): mesma amostra PCM do arquivo final, tocada pelo Web Audio no instante exato.
  const sfxBuffers = useRef(new Map<string, AudioBuffer>());
  const sfxBuffer = useCallback(async (id: SfxId) => {
    const ac = ensureAudio();
    if (!ac) return null;
    let b = sfxBuffers.current.get(id);
    if (!b) {
      const pcm = await loadSfxPcm(id);
      b = ac.createBuffer(1, pcm.length, 48_000);
      b.getChannelData(0).set(pcm);
      sfxBuffers.current.set(id, b);
    }
    return { ac, b };
  }, [ensureAudio]);
  const previewSfx = useCallback(async (id: SfxId) => {
    const r = await sfxBuffer(id).catch(() => null);
    if (!r || !masterGain.current) return;
    const src = r.ac.createBufferSource();
    src.buffer = r.b;
    src.connect(masterGain.current);
    src.start();
  }, [sfxBuffer]);

  playingRef.current = playing;

  // reprodução: relógio próprio; o vídeo do clipe ativo é ressincronizado se desviar; a música segue o fade
  useEffect(() => {
    if (!playing) return;
    const conf = cfgRef.current;
    const end = totalDuration(conf);
    const t0 = performance.now() - tRef.current * 1000;
    let raf = 0;
    let active: string | null = null;
    let ovActive = new Set<string>();
    // efeitos sonoros: agendados uma vez no início da reprodução (relógio do áudio), parados ao pausar
    const sfxNodes: AudioBufferSourceNode[] = [];
    let sfxCancelled = false;
    const tStart = tRef.current;
    for (const s of audibleSfx(conf.sfx, end, trackMuted(conf.audio, "sfx"))) {
      const dur = sfxInfo(s.sfxId).durationS;
      if (s.atS + dur <= tStart) continue;
      void sfxBuffer(s.sfxId).then((r) => {
        if (!r || sfxCancelled || !masterGain.current) return;
        const now = (performance.now() - t0) / 1000; // posição atual (o carregamento pode ter levado algum tempo)
        const offset = Math.max(0, now - s.atS);
        if (offset >= r.b.duration) return;
        const g = r.ac.createGain();
        g.gain.value = s.volume;
        g.connect(masterGain.current);
        const src = r.ac.createBufferSource();
        src.buffer = r.b;
        src.connect(g);
        src.start(r.ac.currentTime + Math.max(0, s.atS - now), offset);
        sfxNodes.push(src);
      }).catch(() => undefined);
    }
    const stopSfx = () => {
      sfxCancelled = true;
      for (const n of sfxNodes) {
        try { n.stop(); } catch { /* já terminou */ }
      }
    };
    const stopAll = () => {
      stopSfx();
      Object.values(videoEls.current).forEach((v) => v?.pause());
      Object.values(ovEls.current).forEach((v) => v?.pause());
      musicEl.current?.pause();
      Object.values(outEls.current).forEach((v) => v?.pause());
    };
    const tick = () => {
      const tt = (performance.now() - t0) / 1000;
      if (tt >= end - 0.02) {
        stopAll();
        setPlaying(false);
        tRef.current = end;
        setT(end);
        draw();
        return;
      }
      const loc = locate(conf, tt);
      if (loc) {
        const id = loc.clip.mediaId;
        const v = videoEls.current[id];
        if (active !== id) {
          if (active) videoEls.current[active]?.pause();
          active = id;
        }
        if (v) {
          const g = gainFor(v);
          // volume × fade × normalização (0–200% e além), a mesma função da mixagem do arquivo final
          const cg = clipGainAt(conf, loc.clip, loc.localS);
          if (g) g.gain.value = cg;
          else {
            v.muted = cg === 0;
            v.volume = Math.min(1, cg * mixMaster(conf.audio));
          }
          if (freezeLength(loc.clip)) {
            v.pause();
            if (Math.abs(v.currentTime - loc.sourceS) > .025) v.currentTime = loc.sourceS;
          } else {
            v.preservesPitch = false; // mesmo efeito de pitch da exportação
            v.playbackRate = clipSpeed(loc.clip);
            if (Math.abs(v.currentTime - loc.sourceS) > .12) v.currentTime = loc.sourceS;
            if (v.paused) void v.play().catch(() => undefined);
          }
        }
      }
      // V3: clipe que sai, em movimento, durante a janela da transição (mudo: o áudio dele termina no corte)
      const itrNow = loc ? imageTransitionAt(conf.clips, loc.index, loc.localS, clipDuration) : null;
      const outNow = itrNow && loc ? conf.clips[loc.index - 1]!.mediaId : null;
      for (const [mid, el] of Object.entries(outEls.current)) if (el && mid !== outNow && !el.paused) el.pause();
      if (itrNow && loc && outNow) {
        const el = outEls.current[outNow];
        const want = outgoingSourceS(conf.clips, loc.index, loc.localS, clipDuration, STUDIO_OUTPUT.fps)!;
        const prevClip = conf.clips[loc.index - 1]!;
        if (el) {
          el.muted = true;
          el.playbackRate = freezeLength(prevClip) ? 1 : clipSpeed(prevClip);
          if (Math.abs(el.currentTime - want) > 0.15) el.currentTime = want;
          if (el.paused && !freezeLength(prevClip)) void el.play().catch(() => undefined);
        }
      } else if (loc) {
        // pré-carrega o ponto de corte do próximo clipe com transição (até 1,5 s antes)
        const next = conf.clips[loc.index + 1];
        const tr = loc.clip.transition;
        const el = next && tr && isImageTransition(tr.kind) ? outEls.current[loc.clip.mediaId] : null;
        if (el && clipDuration(loc.clip) - loc.localS < 1.5 && Math.abs(el.currentTime - loc.clip.outS) > 0.2 && !el.seeking) el.currentTime = loc.clip.outS;
      }
      const m = musicEl.current;
      const ms = musicSourceTime(conf, tt);
      if (m) {
        if (ms === null) m.pause();
        else {
          const g = gainFor(m);
          if (g) g.gain.value = musicGainAt(conf, tt);
          else m.volume = Math.min(1, musicGainAt(conf, tt) * mixMaster(conf.audio));
          if (Math.abs(m.currentTime - ms) > 0.3) m.currentTime = ms;
          if (m.paused) void m.play().catch(() => undefined);
        }
      }
      // 2ª trilha: elemento próprio, ressincronizado como o principal; ganho = volume × rampa (mesma função do arquivo)
      const activeLayers = tt < end ? activeOverlays(conf,tt) : [];
      const keys = new Set(activeLayers.map(on=>overlaySourceKey(on.overlay)));
      for(const id of ovActive) if(!keys.has(id))ovEls.current[id]?.pause();
      ovActive=keys;
      for(const on of activeLayers){
        const ve=ovEls.current[overlaySourceKey(on.overlay)];
        if(!ve)continue;
        const og=trackMuted(conf.audio,"video")?0:overlayGainAt(on.overlay,on.localS),g=gainFor(ve);
        if(g)g.gain.value=og;
        else {ve.muted=og===0;ve.volume=Math.min(1,og*mixMaster(conf.audio));}
        if(Math.abs(ve.currentTime-on.sourceS)>.3)ve.currentTime=on.sourceS;
        if(ve.paused)void ve.play().catch(()=>undefined);
      }
      // volume geral: depois da soma de clipes e música, como no arquivo final
      if (masterGain.current) masterGain.current.gain.value = mixMaster(conf.audio);
      tRef.current = tt;
      setT(tt);
      draw();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      stopAll();
    };
  }, [playing, draw, gainFor, sfxBuffer]);

  // Ao pausar ou ligar/desligar a comparação, redesenha no tamanho cheio do buffer.
  useEffect(() => {
    if (!playing) draw();
  }, [playing, compare, draw]);

  // Textos: carrega as fontes usadas (as mesmas da exportação) e redesenha ao editar ou selecionar.
  const fontKey = (cfg.texts ?? []).map((x) => `${x.font}:${x.weight}`).sort().join(",");
  useEffect(() => {
    let alive = true;
    ensureStudioFonts(cfgRef.current.texts)
      .then(() => {
        if (!alive) return;
        setFontError(null);
        draw();
      })
      .catch((e: unknown) => alive && setFontError(e instanceof Error ? e.message : "Não foi possível carregar a fonte."));
    return () => {
      alive = false;
    };
  }, [fontKey, draw]);
  useEffect(() => {
    if (!playingRef.current) draw();
  }, [cfg.texts, selectedText, draw]);

  // Legendas: fonte do estilo (a mesma da exportação) e redesenho ao editar.
  const capFontKey = capCues.length ? `${caps.style.font}:${caps.style.weight}` : "";
  const [capFontError, setCapFontError] = useState<string | null>(null);
  useEffect(() => {
    if (!capFontKey) return;
    let alive = true;
    ensureCaptionFont(capRef.current.style)
      .then(() => {
        if (!alive) return;
        setCapFontError(null);
        draw();
      })
      .catch((e: unknown) => alive && setCapFontError(e instanceof Error ? e.message : "Não foi possível carregar a fonte."));
    return () => {
      alive = false;
    };
  }, [capFontKey, draw]);
  useEffect(() => {
    if (!playingRef.current) draw();
  }, [capCues, caps.style, draw]);

  // Salvamento automático das legendas (coluna própria; sem a migration 45 o ambiente avisa e não tenta de novo).
  useEffect(() => {
    if (firstCapSave.current) {
      firstCapSave.current = false;
      return;
    }
    if (!props.canEdit || !props.captionsAvailable) return;
    setCapSave("pending");
    const h = setTimeout(async () => {
      const empty = !Object.keys(caps.tracks).length;
      const { error } = await supabase
        .from("studio_projects")
        .update({ captions: empty ? null : JSON.parse(JSON.stringify(caps)) })
        .eq("id", props.project.id);
      setCapSave(error ? (error.code === "PGRST204" || /captions/.test(error.message) ? "unavailable" : "error") : "saved");
    }, 900);
    return () => clearTimeout(h);
  }, [caps, props.canEdit, props.captionsAvailable, props.project.id, supabase]);

  /** Transcrição (rota do servidor; MOV/arquivo grande: extrai o áudio antes). Desligada no ambiente → mensagem. */
  const runTranscribe = useCallback(
    async (mediaId: string, language: TranscribeSpoken, target: TranscribeLanguage | null) => {
      setTranscribe({ phase: "running", message: "Pedindo a transcrição…" });
      const name = library.find((m) => m.id === mediaId)?.name ?? "vídeo";
      const r = await transcribeMedia({
        supabase,
        workspaceId: props.workspaceId,
        mediaId,
        mediaName: name,
        language,
        getBlob: async () => {
          const src = sources[mediaId];
          if (src) return src.blob;
          const { url, reason } = await getPlaybackAction(props.slug, mediaId);
          if (!url) throw new SplitRenderError("fetch", playbackErrorMessage(reason));
          return (await fetch(url)).blob();
        },
        onStep: (st, p) =>
          setTranscribe({
            phase: "running",
            message: st === "extracting" ? `Extraindo o áudio… ${Math.round((p ?? 0) * 100)}%` : st === "uploading" ? "Enviando o áudio…" : st === "waiting" ? "Analisando o áudio…" : "Transcrevendo…",
          }),
      });
      if (!r.ok) {
        setTranscribe({ phase: "error", message: r.message });
        return;
      }
      // idioma das legendas diferente do falado → traduz só os textos (tempos da transcrição preservados)
      const spoken = r.detected ?? (language === "auto" ? null : language);
      const finalLang = target ?? (TRANSCRIBE_LANGUAGES.find((l) => l === spoken) ?? null);
      let segs = r.segments;
      if (target && spoken !== target && segs.some((s) => s.t.trim())) {
        const from = spoken ? `do ${languageNamePt(spoken)} ` : "";
        setTranscribe({ phase: "running", message: `Traduzindo ${from}para o ${languageNamePt(target)}…` });
        const tr = await translateSegments({
          workspaceId: props.workspaceId,
          mediaId,
          target,
          source: spoken,
          segments: segs,
          onProgress: (d, n) => n > 1 && setTranscribe({ phase: "running", message: `Traduzindo ${from}para o ${languageNamePt(target)}… ${d}/${n}` }),
        });
        if (!tr.ok) {
          setTranscribe({ phase: "error", message: `${tr.message} A transcrição já está salva: tentar de novo não cobra a transcrição outra vez.` });
          return;
        }
        segs = tr.segments;
      }
      if (!finalLang) {
        setTranscribe({ phase: "error", message: `A fala está em ${languageNamePt(spoken)}. Escolha o idioma das legendas (português, inglês ou espanhol) para traduzir.` });
        return;
      }
      const cues = segmentsToCues(segs, { idPrefix: `t${Date.now().toString(36)}` });
      if (!cues.length) {
        setTranscribe({ phase: "error", message: "Nenhuma fala encontrada no vídeo." });
        return;
      }
      changeCaps((c) => setTrack(c, mediaId, { language: finalLang, source: "transcript", cues }));
      setTranscribe({ phase: "idle" });
    },
    [library, props.slug, props.workspaceId, sources, supabase, changeCaps],
  );

  // V5.0: reutiliza a transcrição salva do MESMO arquivo (sha256) deste workspace, sem nova chamada de IA.
  const findSaved = useCallback(
    async (mediaId: string): Promise<ReuseVerdict> => {
      const ids = [mediaId, extractedAudioFor(mediaId)].filter((x): x is string => !!x);
      const [tr, ma] = await Promise.all([
        supabase
          .from("studio_transcripts")
          .select("id, media_id, media_sha256, language, detected_language, engine_version, created_at, segments")
          .eq("workspace_id", props.workspaceId)
          .in("media_id", ids)
          .order("created_at", { ascending: false })
          .limit(20),
        supabase.from("media_assets").select("id, sha256").eq("workspace_id", props.workspaceId).in("id", ids),
      ]);
      if (tr.error || ma.error) return { kind: "none" };
      const verdicts = ids.map((id) => pickReusableTranscript((tr.data ?? []) as SavedTranscriptRow[], { id, sha256: ma.data?.find((m) => m.id === id)?.sha256 ?? null }));
      return verdicts.find((v) => v.kind === "reusable") ?? verdicts.find((v) => v.kind === "incompatible") ?? { kind: "none" };
    },
    [supabase, props.workspaceId],
  );
  const applySavedTranscript = useCallback(
    (mediaId: string, saved: ReusableTranscript) => {
      const lang = TRANSCRIBE_LANGUAGES.find((l) => l === saved.language);
      if (!lang) {
        setTranscribe({ phase: "error", message: "A transcrição salva está em um idioma sem legenda disponível. Use Gerar legendas para traduzir." });
        return;
      }
      const cues = segmentsToCues(saved.segments, { idPrefix: `r${Date.now().toString(36)}` });
      if (!cues.length) {
        setTranscribe({ phase: "error", message: "A transcrição salva não tem falas." });
        return;
      }
      changeCaps((c) => setTrack(c, mediaId, { language: lang, source: "transcript", cues }));
      setTranscribe({ phase: "idle" });
    },
    [changeCaps],
  );

  const togglePlay = useCallback(() => {
    if (total <= 0) return;
    ensureAudio(); // gesto da pessoa: libera o áudio da prévia
    if (!playing && tRef.current >= total - 0.05) seek(0);
    setPlaying((p) => !p);
  }, [playing, total, seek, ensureAudio]);

  // ------------------------------------------------------------ comandos de edição
  const splitHere = useCallback(() => {
    const id = newId();
    const before = cfgRef.current;
    apply((c) => splitAt(c, tRef.current, id));
    if (cfgRef.current !== before || histRef.current.present !== before) { setSelected(id); setSelectedText(null); setSelectedOverlay(null); }
  }, [apply]);
  const removeSelected = useCallback(() => {
    if (!selected) return;
    apply((c) => removeClip(c, selected));
    setSelected(null);
  }, [apply, selected]);

  // ------------------------------------------------------------ textos sobrepostos (M3)
  const selectText = useCallback((id: string | null) => {
    setSelectedText(id);
    if (id) { setSelected(null); setSelectedOverlay(null); }
  }, []);
  const addTextHere = useCallback(() => {
    const id = newId();
    const before = cfgRef.current;
    apply((c) => addText(c, makeText(id, tRef.current, totalDuration(c))));
    if (cfgRef.current !== before || histRef.current.present !== before) selectText(id);
  }, [apply, selectText]);
  const removeSelectedText = useCallback(() => {
    const id = selectedTextRef.current;
    if (!id) return;
    apply((c) => removeText(c, id));
    setSelectedText(null);
  }, [apply]);
  /** Arrastar o texto na prévia: posição em fração do quadro (o mesmo sistema da exportação). */
  const onCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current;
    const ctx = c?.getContext("2d");
    const texts = cfgRef.current.texts;
    if (!c || !ctx || e.button !== 0) return;
    const r = c.getBoundingClientRect();
    const W = outRef.current.width;
    const H = outRef.current.height;
    const px = ((e.clientX - r.left) / r.width) * W;
    const py = ((e.clientY - r.top) / r.height) * H;
    const hit = textAtPoint(ctx, texts, tRef.current, px, py, W, H);
    if (!hit) {
      const conf = cfgRef.current, loc = locate(conf, tRef.current);
      const wm = conf.watermark, img = wmImgRef.current;
      const wr = wm?.free && img && tRef.current >= (wm.startS ?? 0) && tRef.current < (wm.endS ?? Infinity) ? watermarkRect(wm,img,W,H) : null;
      if (wr && wm && px >= wr.x && px <= wr.x + wr.w && py >= wr.y && py <= wr.y + wr.h) {
        setTool("text"); if (!propsOpen) setPropsOpen(true);
        if (!edit || playing) return;
        const x = e.clientX, y = e.clientY;
        c.setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent) => apply(cf => setWatermark(cf, { x: (wm.x ?? .5) + (ev.clientX-x)/r.width, y: (wm.y ?? .5) + (ev.clientY-y)/r.height }), "drag-image");
        const up = () => { c.removeEventListener("pointermove", move); c.removeEventListener("lostpointercapture", up); };
        c.addEventListener("pointermove", move); c.addEventListener("lostpointercapture", up);
        return;
      }
      if (!loc) return;
      const ov = activeOverlays(conf,tRef.current).reverse().find(on=>{
        const ve=ovEls.current[overlaySourceKey(on.overlay)];
        const box=frameLayout(on.overlay,W,H,ve?.videoWidth&&ve.videoHeight?ve.videoWidth/ve.videoHeight:16/9).overlay;
        return box&&px>=box.x&&px<=box.x+box.w&&py>=box.y&&py<=box.y+box.h;
      });
      const over = Boolean(ov);
      setSelectedText(null);
      if (over && ov) {
        setSelected(null); setSelectedOverlay(ov.overlay.id); setTool("frame"); if (!propsOpen) setPropsOpen(true);
      } else {
        setSelected(loc.clip.id); setSelectedOverlay(null); if (!focus) setPropsOpen(true);
      }
      if (!edit || playing) return;
      const transform = transformAt(loc.clip, loc.sourceS);
      c.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => {
        if (ev.pointerId !== e.pointerId) return;
        const dx = (ev.clientX - e.clientX) / r.width, dy = (ev.clientY - e.clientY) / r.height;
        if (over && ov) {
          const o = ov.overlay;
          apply(cf => updateOverlay(cf, o.id, o.layout === "pip" ? { x: o.x + dx, y: o.y + dy } : { offsetX: o.offsetX - dx * 2, offsetY: o.offsetY - dy * 2 }), `drag-overlay-${o.id}`);
        } else {
          const patch = { offsetX: transform.offsetX - dx * 2, offsetY: transform.offsetY - dy * 2 };
          apply(cf => loc.clip.keyframes?.length ? setClipKeyframe(cf, loc.clip.id, { ...transform, ...patch, sourceS: loc.sourceS }) : updateClip(cf, loc.clip.id, patch), `drag-clip-${loc.clip.id}`);
        }
      };
      const up = () => { c.removeEventListener("pointermove", move); c.removeEventListener("pointerup", up); c.removeEventListener("pointercancel", up); c.removeEventListener("lostpointercapture", up); };
      c.addEventListener("pointermove", move); c.addEventListener("pointerup", up); c.addEventListener("pointercancel", up); c.addEventListener("lostpointercapture", up);
      return;
    }
    selectText(hit);
    setTool("text");
    if (!propsOpen) setPropsOpen(true);
    if (!edit) return;
    const x0 = texts!.find((x) => x.id === hit)!;
    const start = { px, py, x: x0.x, y: x0.y };
    c.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const nx = start.x + (((ev.clientX - r.left) / r.width) * W - start.px) / W;
      const ny = start.y + (((ev.clientY - r.top) / r.height) * H - start.py) / H;
      apply((cf) => updateText(cf, hit, { x: Math.round(nx * 1000) / 1000, y: Math.round(ny * 1000) / 1000 }), `text-drag-${hit}`);
    };
    const up = () => {
      c.removeEventListener("pointermove", move);
      c.removeEventListener("pointerup", up);
      c.removeEventListener("pointercancel", up);
    };
    c.addEventListener("pointermove", move);
    c.addEventListener("pointerup", up);
    c.addEventListener("pointercancel", up);
  };
  const onCanvasKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const id = selectedTextRef.current;
    const x = cfgRef.current.texts?.find((s) => s.id === id);
    if (!x || !edit) return;
    const d = e.shiftKey ? 0.05 : 0.01;
    const dir = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key];
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    apply((c) => updateText(c, x.id, { x: Math.round((x.x + dir[0]!) * 1000) / 1000, y: Math.round((x.y + dir[1]!) * 1000) / 1000 }), `text-key-${x.id}`);
  };

  // Painéis recolhíveis e modo foco (definidos antes do atalho de teclado que os usa).
  const toggleLib = (open = !libOpen) => {
    setLibOpen(open);
    if (!focus) store("rf.studio.lib", open ? "1" : "0");
  };
  const toggleProps = (open = !propsOpen) => {
    setPropsOpen(open);
    if (!focus) store("rf.studio.props", open ? "1" : "0");
  };
  const enterFocus = useCallback(() => {
    beforeFocus.current = { lib: libOpen, props: propsOpen };
    setLibOpen(false);
    setPropsOpen(false);
    setFocus(true);
  }, [libOpen, propsOpen]);
  const exitFocus = useCallback(() => {
    const b = beforeFocus.current;
    beforeFocus.current = null;
    if (b) {
      setLibOpen(b.lib);
      setPropsOpen(b.props);
    }
    setFocus(false);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shortcutBlocked(e)) return;
      if (!e.ctrlKey && !e.metaKey && e.key === "?") {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      if (e.key === "Escape" && focus) {
        e.preventDefault();
        exitFocus();
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        if (focus) exitFocus();
        else enterFocus();
        return;
      }
      if (!props.canEdit || busy) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if (!mod && e.key === " " && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        setPlaying(false);
        togglePlay();
      } else if (!mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        setPlaying(false);
        splitHere();
      } else if (!mod && !e.shiftKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        shortcutRef.current.toggleMarker();
      } else if (!mod && (e.key === "[" || e.key === "]")) {
        e.preventDefault();
        shortcutRef.current.jump(e.key === "[" ? -1 : 1);
      } else if (!mod && (e.key === "Delete" || e.key === "Backspace") && selectedTextRef.current) {
        e.preventDefault();
        removeSelectedText();
      } else if (!mod && (e.key === "Delete" || e.key === "Backspace") && selected) {
        e.preventDefault();
        removeSelected();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.canEdit, busy, undo, redo, togglePlay, splitHere, removeSelected, removeSelectedText, selected, focus, enterFocus, exitFocus]);

  useEffect(() => {
    const el = tlRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setTlWidth(e!.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ------------------------------------------------------------ painel da linha do tempo redimensionável
  useEffect(() => {
    try {
      const v = Number(localStorage.getItem("rf.studio.tlh"));
      if (v >= TL_MIN && v <= TL_MAX) setTlH(v);
      if (localStorage.getItem("rf.studio.lib") === "0") setLibOpen(false);
      const pp = localStorage.getItem("rf.studio.props");
      // Sem preferência salva: em telas de até 1279 px, Propriedades começa recolhido para a prévia não ficar estreita.
      if (pp === "0" || (pp === null && window.innerWidth < 1280)) setPropsOpen(false);
    } catch {
      /* sem armazenamento local: usa o padrão */
    }
  }, []);
  // Teto da linha do tempo relativo à altura real do editor (a preferência salva continua a mesma).
  const tlCap = rootH ? Math.max(TL_MIN, Math.min(TL_MAX, Math.floor(rootH * TL_MAX_FRACTION))) : TL_MAX;
  const tlDefault = rootH ? Math.max(TL_MIN, Math.min(TL_DEFAULT, Math.floor(rootH * TL_DEFAULT_FRACTION))) : TL_DEFAULT;
  const tlEff = Math.min(tlH ?? tlDefault, tlCap);
  const setTimelineHeight = (h: number) => {
    const v = Math.round(Math.max(TL_MIN, Math.min(tlCap, h)));
    setTlH(v);
    store("rf.studio.tlh", String(v));
  };

  // ------------------------------------------------------------ workspace: painéis, modo foco e tamanho da prévia
  // No modo foco o editor cobre a janela; a página por baixo não rola.
  useEffect(() => {
    if (!focus) return;
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      html.style.overflow = prev;
    };
  }, [focus]);

  // "Exportar" da barra superior: garante que o painel com a exportação esteja aberto (saindo do modo foco) e leva até ele.
  const jumpToInspector = (id: string) => {
    if (focus) exitFocus();
    setPropsOpen(true);
    requestAnimationFrame(() => {
      const el = document.getElementById(id);
      el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      el?.focus({ preventScroll: true });
    });
  };
  const goToExport = () => {
    store("rf.studio.props", "1");
    setTool("export");
    requestAnimationFrame(() => jumpToInspector("exportar"));
  };

  // Altura do editor (limita a linha do tempo) e maior retângulo no formato do projeto que cabe na área da prévia, sem cortes.
  useEffect(() => {
    const root = rootRef.current;
    const stage = stageRef.current;
    if (!root || !stage) return;
    const ro = new ResizeObserver(() => {
      setRootH(root.clientHeight);
      const { width, height } = stage.getBoundingClientRect();
      const w = Math.max(0, Math.floor(Math.min(width, height * outRatio)));
      setView((v) => (v.w === w ? v : { w, h: Math.round(w / outRatio) }));
    });
    ro.observe(root);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [outRatio]);
  // Buffer do canvas = tamanho exibido × densidade de pixels (até a resolução do arquivo final): prévia nítida.
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !view.w) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const bw = Math.min(out.width, Math.round(view.w * dpr));
    const bh = Math.round(bw / outRatio);
    if (c.width !== bw || c.height !== bh) {
      c.width = bw;
      c.height = bh;
    }
    draw();
  }, [view, draw, out.width, outRatio]);

  // ------------------------------------------------------------ exportar
  async function exportVideo() {
    if (blocking.length || !rights || !capsReviewed || total <= 0) return;
    setPlaying(false);
    const ac = new AbortController();
    abortRef.current = ac;
    setRender({ phase: "rendering", progress: 0 });
    await supabase.rpc("set_studio_render_state", { p_project: props.project.id, p_state: "rendering" });
    try {
      const blobs = Object.fromEntries(Object.entries(sources).map(([k, s]) => [k, s.blob]));
      const r = await renderStudioVideo(cfg, blobs, { resolution, quality, captions: capCues.length ? caps : null, watermark: cfg.watermark ? wmImgRef.current : null, signal: ac.signal, onProgress: (p) => setRender((x) => ({ ...x, progress: p })) });
      const url = URL.createObjectURL(r.blob);
      // nova exportação substitui a anterior: o MP4 antigo deixa de ficar preso na memória
      if (exportUrlRef.current) URL.revokeObjectURL(exportUrlRef.current);
      exportUrlRef.current = url;
      setRender({ phase: "uploading", progress: 1, url });
      const { mediaId } = await uploadToLibrary(supabase, { workspaceId: props.workspaceId, blob: r.blob, name: title || "Vídeo", thumbnail: r.thumbnail });
      const { error } = await supabase.rpc("attach_studio_render", { p_project: props.project.id, p_media: mediaId });
      if (error) throw new SplitRenderError("attach", "O vídeo foi para a Biblioteca, mas não foi possível ligá-lo ao projeto.");
      setRender({ phase: "done", progress: 1, url, mediaId, mediaStatus: "uploaded" });
    } catch (e) {
      const message = e instanceof SplitRenderError ? e.message : "Falha inesperada ao gerar o vídeo.";
      await supabase.rpc("set_studio_render_state", { p_project: props.project.id, p_state: e instanceof SplitRenderError && e.code === "canceled" ? "draft" : "error", p_error: message });
      setRender((x) => ({ ...x, phase: "error", message }));
    } finally {
      abortRef.current = null;
    }
  }

  // Depois de exportar: acompanha a verificação do worker; só então o vídeo pode ser agendado.
  useEffect(() => {
    if (render.phase !== "done" || !render.mediaId || render.mediaStatus === "ready" || render.mediaStatus === "failed") return;
    let tries = 0;
    const h = setInterval(async () => {
      tries++;
      const { data } = await supabase.from("media_assets").select("status").eq("id", render.mediaId!).maybeSingle();
      if (data?.status) setRender((x) => ({ ...x, mediaStatus: data.status }));
      if (tries > 100) clearInterval(h);
    }, 4000);
    return () => clearInterval(h);
  }, [render.phase, render.mediaId, render.mediaStatus, supabase]);

  // ------------------------------------------------------------ UI
  const pct = Math.round(render.progress * 100);
  const starts = clipStarts(cfg);
  const navigationPoints = [0, ...starts, total, ...activeMarkers];
  const previousPoint = adjacentTimelinePoint(t, navigationPoints, -1);
  const nextPoint = adjacentTimelinePoint(t, navigationPoints, 1);
  const currentMarker = activeMarkers.find((m) => Math.abs(m - t) <= 0.04);
  const toggleMarker = () => {
    const next = normalizeTimelineMarkers(currentMarker !== undefined
      ? markers.filter((m) => m !== currentMarker)
      : [...markers, Math.min(t, total)]);
    setMarkers(next);
    store(markerKey, JSON.stringify(next));
  };
  const navigatePoint = (point: number | null) => {
    if (point === null) return;
    setPlaying(false);
    seek(point);
  };
  shortcutRef.current = {
    toggleMarker: () => {
      if (edit && total > 0 && (currentMarker !== undefined || markers.length < MAX_TIMELINE_MARKERS)) toggleMarker();
    },
    jump: (dir) => navigatePoint(dir < 0 ? previousPoint : nextPoint),
  };
  const toolBtn = (k: Tool, Icon: typeof Film, label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={tool === k}
      aria-controls="studio-props"
      onClick={() => {
        // Clicar na ferramenta ativa recolhe/abre o painel contextual (desktop); outra ferramenta sempre abre.
        const mobile = typeof window !== "undefined" && window.matchMedia("(max-width: 1023px)").matches;
        if (tool === k) toggleProps();
        else {
          setTool(k);
          if (!propsOpen) toggleProps(true);
        }
        // V3: no celular, leva o painel da ferramenta para a vista (a barra de ferramentas fica embaixo)
        if (mobile && (tool !== k || !propsOpen)) requestAnimationFrame(() => document.getElementById("studio-props")?.scrollIntoView({ behavior: "smooth", block: "start" }));
      }}
      className={cn(
        // Studio 5.0: no celular, ícone sobre o rótulo para as seis ferramentas caberem sem rolagem.
        "inline-flex h-12 min-w-0 flex-1 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg px-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9 sm:flex-none sm:flex-row sm:gap-2 sm:px-3 sm:text-sm",
        tool === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      <Icon className="size-[18px] shrink-0" aria-hidden />
      <span className="max-w-full truncate">{label}</span>
    </button>
  );
  const selectedSourceS = sel ? sourceAt(sel, Math.max(0, t - starts[selIndex]!)) : 0;
  const selectedTransform = sel ? transformAt(sel, selectedSourceS) : null;
  const changeTransform = (patch: Partial<ClipTransform>, group: string) => {
    if (!sel || !selectedTransform) return;
    apply(c => {
      if (sel.keyframes?.length) return setClipKeyframe(c, sel.id, { ...selectedTransform, ...patch, sourceS: selectedSourceS });
      const { rotation, opacity, ...rest } = patch;
      return updateAdvanced(updateClip(c, sel.id, rest), sel.id, { ...(rotation !== undefined ? { rotation } : {}), ...(opacity !== undefined ? { opacity } : {}) });
    }, group);
  };
  const slider = (label: string, value: number, min: number, max: number, step: number, show: string, onChange: (v: number) => void, disabled = !edit) => (
    <label className="grid grid-cols-[5.5rem_minmax(0,1fr)_3.5rem] items-center gap-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} className="accent-[var(--color-primary)]" />
      <span className="text-right text-xs tabular-nums text-muted-foreground">{show}</span>
    </label>
  );
  const music = cfg.music;
  // Cor do clipe selecionado e do clipe sob o cursor (a comparação só aparece quando há cor para comparar).
  const atCursor = locate(cfg, t)?.clip ?? null;
  const canCompare = Boolean(atCursor && !isNeutralColor(atCursor.color));
  // Colunas do desktop: trilho de ferramentas, Biblioteca (recolhível), prévia (o que sobra), Propriedades (recolhível).
  // Studio 5.0: mídia ~25%, prévia (o que sobra), painel contextual ~27%.
  const cols = [libOpen && `min(${libW}px,25%)`, "minmax(0,1fr)", propsOpen && `min(${propsW}px,27%)`].filter(Boolean).join(" ");
  const undoDisabled = !edit || (hist.past.length === 0 && capHist.current.past.length === 0);
  const redoDisabled = !edit || (hist.future.length === 0 && capHist.current.future.length === 0);
  const PanelIcon = propsOpen ? PanelRightClose : PanelRightOpen;

  return (
    <div
      ref={rootRef}
      data-studio-focus={focus ? "on" : undefined}
      className={cn(
        "studio5 flex h-full min-h-0 flex-col",
        // Modo foco: o editor cobre a janela inteira (acima da barra lateral, do topo e do assistente).
        // Studio 5.0: no desktop o editor ocupa a janela (como na referência aprovada); a seta do cabeçalho volta ao app.
        focus ? "fixed inset-0 z-50 gap-2 overflow-hidden bg-background p-2 text-foreground sm:p-3" : "overflow-y-auto max-lg:pb-[calc(4rem+env(safe-area-inset-bottom))] lg:fixed lg:inset-0 lg:z-40 lg:overflow-hidden lg:bg-background",
      )}
    >
      {!focus && (
        <EditorHeader
          backHref={`/w/${props.slug}/create`}
          tool="Editor de vídeo"
          icon={<Clapperboard />}
          title={<TitleInput id="studio-title" label="Nome do projeto" value={title} placeholder="Vídeo sem título" disabled={!edit} onChange={setTitle} />}
          status={props.canEdit ? (
            <span className="inline-flex items-center gap-1">
              <SaveStatus state={saveState} className={saveState === "error" ? "max-sm:[&_[data-label]]:sr-only" : "max-sm:sr-only"} />
              {saveState === "error" && (
                <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={retryNow} data-testid="save-retry">
                  Tentar agora
                </Button>
              )}
            </span>
          ) : <span className="text-xs text-muted-foreground">Somente leitura</span>}
          actions={
            <>
              {props.canEdit && props.brandKits && (
                <BrandApply
                  slug={props.slug}
                  kits={props.brandKits}
                  cfg={cfg}
                  caps={caps}
                  disabled={busy}
                  onApply={(next, prev) => {
                    if (next.cfg !== prev.cfg) apply(() => next.cfg);
                    if (next.caps !== prev.caps) changeCaps(next.caps);
                  }}
                />
              )}
              <Button type="button" size="icon" variant="ghost" className="size-8" onClick={undo} disabled={undoDisabled} aria-label="Desfazer (Ctrl+Z)" title="Desfazer (Ctrl+Z)">
                <Undo2 />
              </Button>
              <Button type="button" size="icon" variant="ghost" className="size-8" onClick={redo} disabled={redoDisabled} aria-label="Refazer (Ctrl+Shift+Z)" title="Refazer (Ctrl+Shift+Z)">
                <Redo2 />
              </Button>
              {busy && (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground max-sm:sr-only" aria-hidden>
                  <Loader2 className="size-3.5 animate-spin" /> {render.phase === "rendering" ? `${pct}%` : "Salvando…"}
                </span>
              )}
              <Button type="button" size="sm" onClick={goToExport} aria-controls="exportar" data-studio-export>
                <Download aria-hidden /> Exportar
              </Button>
            </>
          }
        />
      )}
      {!props.canEdit && !focus && <p className="border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground">Você tem acesso de leitura: pode ver, mas não editar.</p>}
      {/* Barra de ferramentas (Studio 5.0): cada ferramenta troca o painel contextual da direita. */}
      {draft && (
        <div role="alert" data-testid="draft-recovery" className="flex flex-wrap items-center gap-2 border-b border-amber-400/40 bg-amber-400/10 px-3 py-2 text-xs">
          <span className="min-w-0 flex-1">
            Encontramos alterações deste projeto feitas neste aparelho em {new Date(draft.at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })} que não chegaram a ser salvas.
          </span>
          <Button type="button" size="sm" className="min-h-11" data-testid="draft-restore" onClick={() => {
            const restored = normalizeStudio(draft.data.cfg);
            if (restored) apply(() => restored);
            if (typeof draft.data.title === "string") setTitle(draft.data.title);
            setDraft(null);
          }}>Recuperar alterações</Button>
          <Button type="button" size="sm" variant="ghost" className="min-h-11" data-testid="draft-discard" onClick={() => { removeDraft(dKey); setDraft(null); }}>Descartar</Button>
        </div>
      )}
      <nav aria-label="Ferramentas" data-testid="studio-tools-nav" className={cn("scrollbar-rf flex shrink-0 items-center gap-1 overflow-x-auto border-b px-2 py-1 max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-40 max-lg:border-b-0 max-lg:border-t max-lg:bg-background/95 max-lg:pb-[max(0.25rem,env(safe-area-inset-bottom))] max-lg:backdrop-blur", focus && "max-lg:hidden")}>
        <div role="tablist" aria-label="Ferramentas" className="flex min-w-0 flex-1 items-center gap-0.5 sm:flex-none sm:gap-1">
          {toolBtn("media", Film, "Vídeos")}
          {toolBtn("trim", Scissors, "Cortar")}
          {toolBtn("captions", Captions, "Legendas")}
          {toolBtn("frame", Crop, "Enquadrar")}
          {toolBtn("audio", AudioLines, "Áudio")}
          {toolBtn("text", Type, "Texto")}
        </div>
        <button
          type="button"
          onClick={() => toggleLib()}
          aria-expanded={libOpen}
          aria-controls="studio-tool-panel"
          aria-label={libOpen ? "Recolher painel de mídia" : "Abrir painel de mídia"}
          title={libOpen ? "Recolher painel de mídia" : "Abrir painel de mídia"}
          className="ml-auto hidden size-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:grid"
        >
          {libOpen ? <PanelLeftClose className="size-5" aria-hidden /> : <PanelLeftOpen className="size-5" aria-hidden />}
        </button>
      </nav>
      <div className={cn("contents lg:grid lg:min-h-0 lg:flex-1", focus && "max-lg:flex max-lg:min-h-0 max-lg:flex-1 max-lg:flex-col")} style={{ gridTemplateColumns: cols }}>

        <section
          id="studio-tool-panel"
          aria-label="Mídia"
          className={cn(
            "scrollbar-rf relative order-4 grid max-h-[60dvh] shrink-0 grid-cols-[minmax(0,1fr)] content-start gap-3 overflow-y-auto border-b p-3 lg:order-none lg:max-h-none lg:min-h-0 lg:border-b-0 lg:border-r",
            !libOpen && "lg:hidden",
            focus && "max-lg:hidden",
          )}
        >
          <div role="tablist" aria-label="Painel de mídia" className="grid grid-cols-2 gap-1 rounded-lg bg-muted/40 p-1">
            {([["sources", "Fontes"], ["suggested", "Cortes sugeridos"]] as const).map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={mediaTab === k} onClick={() => setMediaTab(k)}
                className={cn("h-9 rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", mediaTab === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground")}>
                {label}
              </button>
            ))}
          </div>
          {mediaTab === "suggested" ? (
            <div className="grid gap-2 rounded-lg border p-3 text-sm" data-testid="studio-suggested">
              <p className="text-muted-foreground">Os cortes sugeridos são gerados a partir de um vídeo longo, numa ferramenta própria. Os cortes criados lá viram projetos que abrem neste editor.</p>
              <a href={`/w/${props.slug}/create/clips`} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90">
                <Scissors className="size-4" aria-hidden /> Abrir Cortes sugeridos
              </a>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">Biblioteca</h2>
                <label className={cn("inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs hover:bg-accent", !edit && "pointer-events-none opacity-60")}>
                  <Upload className="size-3.5" aria-hidden /> Enviar
                  <input
                    type="file"
                    accept="video/mp4,video/quicktime"
                    className="sr-only"
                    aria-label="Enviar vídeo para a Biblioteca"
                    disabled={!edit}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) void upload(f);
                    }}
                  />
                </label>
              </div>
              {uploadMsg && <p className="text-xs text-muted-foreground" aria-live="polite">{uploadMsg}</p>}
              {videos.length > 0 && (
                <label className="relative block">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <Input className="h-9 pl-8" value={mediaQuery} onChange={(e) => setMediaQuery(e.target.value)} aria-label="Buscar vídeos da Biblioteca" placeholder="Buscar vídeos…" />
                </label>
              )}
              {videos.length === 0 ? (
                <p className="text-xs text-muted-foreground">Nenhum vídeo na Biblioteca. Envie um MP4 ou MOV (até 50 MB).</p>
              ) : visibleVideos.length === 0 ? (
                <div className="grid gap-2 text-xs text-muted-foreground">
                  Nenhum vídeo encontrado.
                  <Button type="button" size="sm" variant="ghost" onClick={() => setMediaQuery("")}>Limpar busca</Button>
                </div>
              ) : (
                <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5" aria-label="Vídeos da Biblioteca">
                  {visibleVideos.map((m) => (
                    <li key={m.id} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-2 rounded-lg border border-border/70 bg-card/60 p-2 transition-colors hover:border-primary/50 hover:bg-card">
                      {/* Studio 5.0: miniatura 16:9 com a duração real sobreposta. */}
                      <span aria-hidden className="relative grid h-12 w-[4.5rem] shrink-0 place-items-center overflow-hidden rounded-md bg-muted/50 text-muted-foreground">
                        {posters[m.id] ? <span className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url(${posters[m.id]})` }} /> : <Film size={18} />}
                        {(m.durationS || sources[m.id]) && (
                          <span className="absolute bottom-0.5 right-0.5 rounded bg-black/75 px-1 text-[10px] font-medium leading-4 text-white text-tech">
                            {fmtS(m.durationS ?? sources[m.id]!.info.durationS)}
                          </span>
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-xs font-medium leading-snug" title={m.name}>{m.name}</p>
                        <p className="mt-1 flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                          {m.size && <span className="rounded border border-border/70 px-1 leading-4 text-tech" title="Resolução do arquivo">{m.size}</span>}
                          {m.hasAudio === false && <span className="inline-flex items-center gap-0.5 rounded border border-border/70 px-1 leading-4"><VolumeX size={10} aria-hidden />sem áudio</span>}
                          {cfg.clips.some((c) => c.mediaId === m.id) && <span className="rounded bg-primary/20 px-1 leading-4 text-primary-on-tint">na linha do tempo</span>}
                          {!m.durationS && !sources[m.id] && !m.size && <span>—</span>}
                          {loading[m.id] && <span>carregando…</span>}
                        </p>
                        {loadError[m.id] && <p className="text-[11px] text-destructive">{loadError[m.id]}</p>}
                      </div>
                      <div className="col-span-2 flex gap-1">
                        <Button type="button" size="sm" variant="outline" className="h-7 min-w-0 flex-1 px-1 text-xs" onClick={() => void addFromLibrary(m.id)} disabled={!edit || Boolean(loading[m.id])} aria-label={`Adicionar ${m.name} à linha do tempo`}>
                          {loading[m.id] ? <Loader2 className="animate-spin" /> : <Plus />} Adicionar
                        </Button>
                        {m.kind !== "audio" && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 min-w-0 flex-1 px-1 text-xs"
                            onClick={() => void overlayFromLibrary(m.id)}
                            disabled={!edit || Boolean(loading[m.id]) || cfg.clips.length === 0}
                            aria-label={`Sobrepor ${m.name} (2ª trilha, a partir do cursor)`}
                            title="Sobrepor (PiP / tela dividida)"
                            data-testid="overlay-add"
                          >
                            <PictureInPicture2 /> Sobrepor
                          </Button>
                        )}
                        {m.kind !== "audio" && Boolean(cfg.overlays?.length) && <Button type="button" size="sm" variant="ghost" className="h-7 px-1" disabled={!edit||Boolean(loading[m.id])} aria-label={`Sobrepor ${m.name} na 3ª trilha`} title="Adicionar na 3ª trilha (PiP)" onClick={()=>void overlayFromLibrary(m.id,3)}>+3</Button>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-[11px] text-muted-foreground">Use só vídeos seus ou que você tem autorização para usar.</p>
            </>
          )}
        </section>

        {/* prévia */}
        <section aria-label="Prévia" className={cn("@container relative order-1 flex min-h-0 flex-col items-center gap-2 bg-black/25 p-3 lg:order-none", focus ? "max-lg:flex-1" : "max-lg:shrink-0")}>
          {/* Alças nas bordas da prévia: ajustam a largura dos painéis vizinhos (a prévia ocupa o que sobra). */}
          {libOpen && (
            <ResizeHandle label="Largura do painel de ferramentas" value={libW} {...libLimits} onChange={resizeLib} grow="right" className="absolute -left-1.5 top-0 hidden h-full lg:block" />
          )}
          {propsOpen && (
            <ResizeHandle label="Largura do painel de propriedades" value={propsW} {...propsLimits} onChange={resizeProps} grow="left" className="absolute -right-1.5 top-0 hidden h-full lg:block" />
          )}
          {/* Palco: a prévia ocupa o maior retângulo no formato do projeto que cabe aqui (medido), com a proporção do arquivo final. */}
          <div ref={stageRef} className={cn("relative flex min-h-0 w-full items-center justify-center", focus ? "flex-1" : "h-[56dvh] lg:h-auto lg:flex-1")}>
            <canvas
              ref={canvasRef}
              role="img"
              aria-label={`Prévia do vídeo (${cfg.format ?? "9:16"})`}
              data-testid="studio-preview"
              tabIndex={0}
              onPointerDown={onCanvasPointerDown}
              onKeyDown={onCanvasKeyDown}
              // Com a ferramenta Texto, o toque na prévia arrasta o texto (sem isto o navegador assume o gesto como
              // rolagem e cancela o arraste no celular); nas outras ferramentas a prévia continua rolando a página.
              className={cn("block max-h-full max-w-full rounded-lg border bg-black object-contain", !view.w && "h-full", edit && Boolean(cfg.clips.length || cfg.texts?.length || cfg.watermark) && "touch-none")}
              style={view.w ? { width: view.w, height: view.h } : { aspectRatio: `${out.width} / ${out.height}` }}
            />
            {total === 0 && !focus && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background p-4 text-center">
                <span className="grid size-12 place-items-center rounded-xl border bg-background/90 text-muted-foreground"><Film size={24} aria-hidden /></span>
                <p className="rounded bg-background/90 px-2 py-1 text-sm font-medium">Comece com um vídeo</p>
                <Button type="button" size="sm" disabled={!edit} onClick={() => {
                  setTool("media");
                  setMediaTab("sources");
                  toggleLib(true);
                  requestAnimationFrame(() => document.getElementById("studio-tool-panel")?.scrollIntoView({ block: "nearest" }));
                }}><Plus /> Adicionar mídia</Button>
              </div>
            )}
            {safeZones && view.w && (cfg.format ?? "9:16") === "9:16" ? (
              // Guia aproximado (só na prévia, não sai no arquivo): faixas onde a interface de Reels/Shorts/TikTok costuma cobrir.
              <div
                aria-hidden
                data-testid="studio-safe-zones"
                data-platform={safePlatform}
                className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-lg"
                style={{ width: view.w, height: view.h }}
              >
                {(() => {
                  const z = SAFE_ZONES[safePlatform];
                  const pc = (v: number) => `${(v * 100).toFixed(1)}%`;
                  return (<>
                    <div className="absolute inset-x-0 top-0 bg-destructive/25" style={{ height: pc(z.top) }} />
                    <div className="absolute inset-x-0 bottom-0 bg-destructive/25" style={{ height: pc(z.bottom) }} />
                    <div className="absolute left-0 bg-destructive/15" style={{ top: pc(z.top), bottom: pc(z.bottom), width: pc(z.left) }} />
                    <div className="absolute right-0 bg-destructive/20" style={{ top: pc(z.top), bottom: pc(z.bottom), width: pc(z.right) }} />
                    <div className="absolute border-2 border-dashed border-info" style={{ top: pc(z.top), bottom: pc(z.bottom), left: pc(z.left), right: pc(z.right) }} />
                  </>);
                })()}
              </div>
            ) : null}
          </div>
          {Object.entries(sources).map(([id, s]) => (
            <video
              key={id}
              ref={(el) => {
                videoEls.current[id] = el;
              }}
              src={s.url}
              playsInline
              preload="auto"
              className="pointer-events-none fixed left-0 top-0 size-px opacity-0" style={{ width: 1, height: 1 }}
              aria-hidden
              tabIndex={-1}
            />
          ))}
          {[...new Map((cfg.overlays ?? []).map(o=>[overlaySourceKey(o),o.mediaId])).entries()]
            .filter(([,id]) => sources[id])
            .map(([key,id]) => (
              <video
                key={`ov-${key}`}
                ref={(el) => {
                  ovEls.current[key] = el;
                }}
                src={sources[id]!.url}
                playsInline
                preload="auto"
                className="pointer-events-none fixed left-0 top-0 size-px opacity-0" style={{ width: 1, height: 1 }}
                aria-hidden
                tabIndex={-1}
              />
            ))}
          {heldMedia.map((id) => (
            <video
              key={`out-${id}`}
              ref={(el) => {
                outEls.current[id] = el;
              }}
              src={sources[id]!.url}
              playsInline
              muted
              preload="auto"
              onSeeked={() => { if (!playingRef.current) draw(); }}
              className="pointer-events-none fixed left-0 top-0 size-px opacity-0" style={{ width: 1, height: 1 }}
              aria-hidden
              tabIndex={-1}
            />
          ))}
          {heldMedia.map((id) => (
            <video
              key={`held-${id}`}
              ref={(el) => {
                heldEls.current[id] = el;
              }}
              src={sources[id]!.url}
              playsInline
              muted
              preload="auto"
              className="pointer-events-none fixed left-0 top-0 size-px opacity-0" style={{ width: 1, height: 1 }}
              aria-hidden
              tabIndex={-1}
            />
          ))}
          {music && sources[music.mediaId] && <video ref={musicEl} src={sources[music.mediaId]!.url} playsInline preload="auto" className="pointer-events-none fixed left-0 top-0 size-px opacity-0" style={{ width: 1, height: 1 }} aria-hidden tabIndex={-1} />}
          {safeZones && safeIssues.length > 0 && (
            <ul className="grid w-full gap-0.5 rounded-md border border-amber-500/50 bg-amber-500/10 p-2 text-[11px]" data-testid="studio-safe-issues" aria-label="Alertas de zona segura">
              {safeIssues.slice(0, 6).map((i) => <li key={`${i.kind}-${i.id}`}>{i.label}: pode ficar coberto em {SAFE_PLATFORM_LABEL[safePlatform]} ({i.sides.map((x) => SAFE_SIDE_LABEL[x]).join(", ")}).</li>)}
              {safeIssues.some((i) => i.kind === "caption") && edit && (
                <li><Button type="button" size="sm" variant="outline" data-testid="studio-safe-fit-captions" onClick={() => changeCaps((c) => setCaptionStyle(c, fitCaptionToSafeZone(c.style, safePlatform)))}>
                  Ajustar legenda para {SAFE_PLATFORM_LABEL[safePlatform]}
                </Button></li>
              )}
              <li className="text-muted-foreground">Áreas estimadas, não oficiais: confira no aparelho. O guia não aparece no vídeo exportado.</li>
            </ul>
          )}
          {/* Controles: em 3 colunas quando a prévia é larga; empilhados quando a coluna central é estreita. */}
          <div className="flex w-full flex-wrap items-center justify-center gap-1.5 @md:grid @md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
            {/* Zonas seguras na coluna esquerda dos controles (antes uma linha própria acima deles): a prévia ganha altura. */}
            {(cfg.format ?? "9:16") === "9:16" ? (
              <label className="order-last flex w-full items-center justify-center gap-2 text-[11px] text-muted-foreground @md:order-none @md:w-auto @md:justify-self-start">
                <input type="checkbox" checked={safeZones} onChange={(e) => setSafeZones(e.target.checked)} data-testid="studio-safe-zones-toggle" className="accent-[var(--color-primary)]" />
                Zonas seguras de redes sociais (só na prévia)
                {safeZones && (
                  <NativeSelect aria-label="Rede do guia de zonas seguras" data-testid="studio-safe-platform" value={safePlatform} onChange={(e) => setSafePlatform(e.target.value as SafePlatform)} className="h-7 text-[11px]">
                    {SAFE_PLATFORMS.map((p) => <option key={p} value={p}>{SAFE_PLATFORM_LABEL[p]}</option>)}
                  </NativeSelect>
                )}
              </label>
            ) : (
              <span className="hidden @md:block" aria-hidden />
            )}
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {focus && (
                <>
                  <Button type="button" size="icon" variant="ghost" onClick={undo} disabled={undoDisabled} aria-label="Desfazer (Ctrl+Z)" title="Desfazer (Ctrl+Z)">
                    <Undo2 />
                  </Button>
                  <Button type="button" size="icon" variant="ghost" onClick={redo} disabled={redoDisabled} aria-label="Refazer (Ctrl+Shift+Z)" title="Refazer (Ctrl+Shift+Z)">
                    <Redo2 />
                  </Button>
                </>
              )}
              <Button type="button" size="icon" variant="secondary" onClick={togglePlay} disabled={total <= 0} aria-label={playing ? "Pausar (espaço)" : "Reproduzir (espaço)"}>
                {playing ? <Pause /> : <Play />}
              </Button>
              <span className="whitespace-nowrap px-1 text-center text-xs text-tech text-muted-foreground" aria-live="off">
                {fmtP(t)} / {fmtP(total)}
              </span>
              <Button type="button" size="sm" variant="outline" onClick={() => (setPlaying(false), splitHere())} disabled={!edit || total <= 0} title="Dividir no cursor (S)">
                <Scissors /> Dividir
              </Button>
            </div>
            <div className="flex items-center justify-center gap-1 @md:justify-end">
              {(canCompare || compare) && (
                <Button
                  type="button"
                  size="icon"
                  variant={compare ? "secondary" : "ghost"}
                  onClick={() => setCompare((x) => !x)}
                  aria-pressed={compare}
                  aria-label={compare ? "Desligar comparação antes/depois da cor" : "Comparar antes/depois da cor"}
                  title="Comparar antes/depois da cor"
                >
                  <Columns2 />
                </Button>
              )}
              <Button
                type="button"
                size="icon"
                variant={focus ? "secondary" : "ghost"}
                onClick={focus ? exitFocus : enterFocus}
                aria-pressed={focus}
                aria-label={focus ? "Sair do modo foco (Esc)" : "Modo foco: ampliar a prévia (F)"}
                title={focus ? "Sair do modo foco (Esc)" : "Modo foco (F)"}
              >
                {focus ? <Minimize2 /> : <Maximize2 />}
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="max-lg:hidden"
                onClick={() => toggleProps()}
                aria-expanded={propsOpen}
                aria-controls="studio-props"
                aria-label={propsOpen ? "Recolher Propriedades" : "Abrir Propriedades e exportação"}
                title={propsOpen ? "Recolher Propriedades" : "Abrir Propriedades e exportação"}
              >
                <PanelIcon />
              </Button>
            </div>
          </div>
        </section>

        {/* propriedades + exportação */}
        <aside
          id="studio-props"
          aria-label="Propriedades"
          className={cn("scrollbar-rf relative order-5 grid shrink-0 grid-cols-[minmax(0,1fr)] content-start px-4 lg:order-none lg:min-h-0 lg:overflow-y-auto lg:border-l", !propsOpen && "hidden", focus && "max-lg:hidden")}
        >
          <div className="sticky top-0 z-10 -mx-4 flex items-center gap-2 border-b bg-background px-4 py-3">
            <h2 className="text-base font-semibold" data-testid="studio-panel-title">{TOOL_LABEL[tool]}</h2>
            {/* V3: no celular o painel recolhe para devolver a tela à prévia e à linha do tempo */}
            <button type="button" onClick={() => toggleProps(false)} data-testid="studio-panel-close" aria-label={`Recolher o painel ${TOOL_LABEL[tool]}`}
              className="ml-auto grid size-11 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden">
              <ChevronDown className="size-5" aria-hidden />
            </button>
          </div>
          {tool === "captions" && (
            <CaptionsPanel
              cfg={cfg}
              caps={caps}
              t={t}
              edit={edit}
              mediaNames={Object.fromEntries(library.map((m) => [m.id, m.name]))}
              focusMedia={sel?.mediaId ?? locate(cfg, t)?.clip.mediaId ?? null}
              saveState={capSave}
              transcribe={transcribe}
              fontError={capFontError}
              onChange={changeCaps}
              onTranscribe={(m, l, tg) => void runTranscribe(m, l, tg)}
              findSaved={findSaved}
              onUseSaved={applySavedTranscript}
              onSeek={(x) => {
                setPlaying(false);
                setT(x);
              }}
            />
          )}
          {tool === "text" && (
            <>
              <TextPanel
              texts={cfg.texts ?? []}
              selectedId={selectedText}
              t={t}
              total={total}
              edit={edit}
              fontError={fontError}
              onAdd={addTextHere}
              onSelect={(id) => {
                selectText(id);
                const x = cfgRef.current.texts?.find((s) => s.id === id);
                if (x && (tRef.current < x.startS || tRef.current >= x.endS)) {
                  setPlaying(false);
                  seek(x.startS);
                }
              }}
              onUpdate={(id, patch, group) => apply((c) => updateText(c, id, patch), group)}
              onRemove={(id) => {
                apply((c) => removeText(c, id));
                if (selectedTextRef.current === id) setSelectedText(null);
              }}
              onDuplicate={(id) => {
                const nid = newId();
                apply((c) => duplicateText(c, id, nid));
                selectText(nid);
              }}
              onLayer={(id, dir) => apply((c) => moveTextLayer(c, id, dir))}
              />
              <WatermarkPanel
                watermark={cfg.watermark}
                images={props.images ?? []}
                edit={edit}
                status={wmState.status}
                error={wmState.error}
                onSet={(wm, group) => apply((c) => setWatermark(c, wm), group)}
              />
            </>
          )}
          {tool === "audio" && (
            <>
              <SfxPanel
                selected={selectedSfx}
                list={cfg.sfx ?? []}
                t={t}
                total={total}
                edit={edit}
                newId={newId}
                onChange={(next) => apply((c) => ({ ...c, ...(next.length ? { sfx: next } : { sfx: undefined }) }))}
                onPreview={(id) => void previewSfx(id)}
                onSeek={(s) => seek(s)}
              />
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">Música de fundo</h2>
                <label className={cn("inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs hover:bg-accent", !edit && "pointer-events-none opacity-60")}>
                  <Upload className="size-3.5" aria-hidden /> Enviar MP3/M4A
                  <input
                    type="file"
                    accept="audio/mpeg,audio/mp4,audio/x-m4a,.mp3,.m4a"
                    className="sr-only"
                    aria-label="Enviar áudio para a Biblioteca"
                    disabled={!edit}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) void uploadAudio(f);
                    }}
                  />
                </label>
              </div>
              <Narration disabled={!edit || busy || playing} hasMusic={Boolean(music)} onUse={uploadAudio} />
              {audioMsg && <p className="text-xs text-muted-foreground" aria-live="polite">{audioMsg}</p>}
              <NativeSelect aria-label="Música de fundo" value={music?.mediaId ?? ""} disabled={!edit} onChange={(e) => void chooseMusic(e.target.value || null)}>
                <option value="">Sem música</option>
                {library.some((m) => m.kind === "audio") && (
                  <optgroup label="Áudios (MP3/M4A)">
                    {library
                      .filter((m) => m.kind === "audio")
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                  </optgroup>
                )}
                <optgroup label="Áudio de um vídeo">
                  {videos
                    .filter((m) => m.hasAudio !== false)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                </optgroup>
              </NativeSelect>
              <p className="text-[11px] text-muted-foreground">Áudios ficam na Biblioteca só como música: não são publicados sozinhos.</p>
              {music && loadError[music.mediaId] && <p className="text-xs text-destructive">{loadError[music.mediaId]}</p>}
              {music && (
                <div className="grid gap-2">
                  {slider("Volume", music.volume, 0, 2, 0.05, `${Math.round(music.volume * 100)}%`, (v) => apply((c) => updateMusic(c, { volume: v }), "m-vol"))}
                  {slider("Entrada", music.fadeInS, 0, 10, 0.1, `${music.fadeInS.toFixed(1)} s`, (v) => apply((c) => updateMusic(c, { fadeInS: v }), "m-fi"))}
                  {slider("Saída", music.fadeOutS, 0, 10, 0.1, `${music.fadeOutS.toFixed(1)} s`, (v) => apply((c) => updateMusic(c, { fadeOutS: v }), "m-fo"))}
                  <div className="grid grid-cols-3 items-end gap-2">
                    <SecondsField label="Começa em (s)" value={music.startAtS} disabled={!edit} onCommit={(v) => apply((c) => updateMusic(c, { startAtS: Math.max(0, v) }), "m-at")} />
                    <SecondsField label="Trecho de (s)" value={music.inS} disabled={!edit} onCommit={(v) => apply((c) => updateMusic(c, { inS: v }), "m-in")} />
                    <SecondsField label="até (s)" value={music.outS} disabled={!edit} onCommit={(v) => apply((c) => updateMusic(c, { outS: v }), "m-out")} />
                  </div>
                  <Button type="button" size="sm" variant="outline" disabled={!edit} onClick={() => apply((c) => updateMusic(c, { startAtS: Math.round(tRef.current * 10) / 10 }))}>
                    Começar no cursor ({fmtP(t)})
                  </Button>
                </div>
              )}
              <p className="text-[11px] text-muted-foreground">
                A música pode ser um MP3 ou M4A, ou o áudio de um vídeo da Biblioteca, e termina junto com o vídeo. Use apenas músicas que você tem direito de usar; o Zellon AI não oferece biblioteca de músicas.
              </p>
              {music && (
                <section className="grid gap-1.5 border-t pt-3" aria-label="Reduzir a música durante a fala">
                  <label className="grid gap-1 text-xs font-medium">
                    Reduzir a música quando o vídeo tem fala
                    <NativeSelect data-testid="music-duck" value={String(cfg.audio?.duck ?? 0)} disabled={!edit} onChange={(e) => apply((c) => setStudioAudio(c, { duck: Number(e.target.value) }))}>
                      {DUCK_LEVELS.map((v) => (
                        <option key={v} value={v}>
                          {v === 0 ? "Desligado" : `Reduzir ${Math.round(v * 100)}% (${(20 * Math.log10(1 - v)).toFixed(0)} dB)`}
                        </option>
                      ))}
                    </NativeSelect>
                  </label>
                  {cfg.audio?.duck ? (
                    <p className="text-[11px] text-muted-foreground" aria-live="polite" data-testid="duck-status">
                      {detecting ? `Analisando o áudio de ${names[detecting] ?? "um vídeo"} no seu navegador…` : `${duckRegions(cfg).length} ${duckRegions(cfg).length === 1 ? "trecho com fala encontrado" : "trechos com fala encontrados"}. `}
                      A análise usa o volume do áudio do vídeo, sem IA e sem enviar nada: ruídos altos também reduzem a música.
                    </p>
                  ) : null}
                </section>
              )}
              <section className="grid gap-2 border-t pt-3" aria-label="Mistura do projeto">
                <h3 className="text-xs font-semibold">Mistura do projeto</h3>
                <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Silenciar faixas">
                  {([["video", "Vídeos"], ["music", "Música"], ["sfx", "Efeitos"]] as const).map(([k, label]) => {
                    const on = trackMuted(cfg.audio, k);
                    return (
                      <Button key={k} type="button" size="sm" variant={on ? "secondary" : "outline"} className="min-h-11 gap-1 px-2 text-xs" aria-pressed={on} disabled={!edit} data-testid={`mute-track-${k}`} onClick={() => toggleTrack(k)}>
                        {on ? <VolumeX className="size-4" aria-hidden /> : <Volume2 className="size-4" aria-hidden />} {label}
                        <span className="sr-only">{on ? " (silenciado; toque para restaurar)" : " (toque para silenciar)"}</span>
                      </Button>
                    );
                  })}
                </div>
                {slider("Volume geral", mixMaster(cfg.audio), 0, 2, 0.05, `${Math.round(mixMaster(cfg.audio) * 100)}%`, (v) => apply((c) => setStudioAudio(c, { master: v }), "a-master"))}
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-1" checked={Boolean(cfg.audio?.normalize)} disabled={!edit} onChange={(e) => apply((c) => setStudioAudio(c, { normalize: e.target.checked }))} />
                  <span>Igualar o volume dos clipes (normalização de loudness)</span>
                </label>
                {cfg.audio?.normalize && (
                  <>
                    <NativeSelect aria-label="Alvo de loudness" value={String(cfg.audio.targetLufs)} disabled={!edit} onChange={(e) => apply((c) => setStudioAudio(c, { targetLufs: Number(e.target.value) }))}>
                      {NORMALIZE_TARGETS.map((v) => (
                        <option key={v} value={v}>
                          {v} LUFS{v === -14 ? " (padrão)" : ""}
                        </option>
                      ))}
                    </NativeSelect>
                    <ul className="grid gap-0.5 text-[11px] text-muted-foreground" aria-label="Loudness medida" aria-live="polite">
                      {studioMediaIds({ ...cfg, music: null }).map((id) => {
                        const m = cfg.audio?.loudness[id];
                        const gain = normalizeGain(cfg.audio, id);
                        return (
                          <li key={id} className="flex justify-between gap-2">
                            <span className="truncate">{names[id] ?? "Vídeo"}</span>
                            <span className="shrink-0 tabular-nums">
                              {!m ? (measuring === id ? "medindo…" : sources[id] ? "na fila" : "carregando…") : m.lufs === null ? "sem áudio" : `${m.lufs.toFixed(1)} LUFS → ${gain >= 1 ? "+" : ""}${(20 * Math.log10(gain)).toFixed(1)} dB`}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                    {lufsError && <p className="text-xs text-destructive">{lufsError}</p>}
                  </>
                )}
                <p className="text-[11px] text-muted-foreground">
                  A medição (ITU-R BS.1770) é feita no seu navegador sobre o áudio de cada vídeo, como ele toca na mistura estéreo; o ganho é limitado a +12 dB e a um pico de -1 dBFS. -14 LUFS é a referência usual de vídeos curtos. A música mantém o volume escolhido.
                </p>
              </section>
              <p className="text-[11px] text-muted-foreground">O volume, o mudo e os fades de cada clipe ficam em Propriedades, ao selecionar o clipe.</p>
            </>
          )}
          {(tool === "media" || tool === "trim" || tool === "frame") && <PanelSection id="studio-clip" tabIndex={-1} className="scroll-mt-14" title={sel ? `Clipe ${selIndex + 1} de ${cfg.clips.length}` : "Clipe"} aria-label="Clipe selecionado">
            {!sel ? (
              <p className="text-xs text-muted-foreground">Selecione um clipe na linha do tempo para cortar, ajustar o áudio ou o enquadramento.</p>
            ) : (
              <fieldset className="grid gap-3" disabled={!edit}>
                <legend className="sr-only">Ajustes do clipe</legend>
                <p className="truncate text-xs text-muted-foreground">
                  {names[sel.mediaId] ?? "Vídeo"} · na linha do tempo de {fmtP(starts[selIndex]!)} a {fmtP(starts[selIndex]! + clipDuration(sel))}
                </p>
                {tool === "trim" && <div className="grid grid-cols-2 gap-2">
                  <SecondsField label="Início no original (s)" value={sel.inS} disabled={!edit || Boolean(freezeLength(sel))} onCommit={(v) => apply((c) => trimClip(c, sel.id, { inS: v }), `in-${sel.id}`)} />
                  <SecondsField label="Fim no original (s)" value={sel.outS} disabled={!edit || Boolean(freezeLength(sel))} onCommit={(v) => apply((c) => trimClip(c, sel.id, { outS: v }), `out-${sel.id}`)} />
                  <p className="col-span-2 text-xs text-muted-foreground">Duração no vídeo: {fmtP(clipDuration(sel))}</p>
                  <Button type="button" size="sm" variant="outline" className="col-span-2" onClick={() => (setPlaying(false), splitHere())} disabled={!edit || total <= 0} title="Dividir no cursor (S)"><Scissors /> Dividir no cursor</Button>
                </div>}
                {tool === "frame" && <>{slider("Zoom", selectedTransform!.zoom, 1, 3, .05, `${Math.round(selectedTransform!.zoom * 100)}%`, v => changeTransform({ zoom: v }, `z-${sel.id}`))}
                {slider("Horizontal", selectedTransform!.offsetX, -1, 1, .02, selectedTransform!.offsetX.toFixed(2), v => changeTransform({ offsetX: v }, `x-${sel.id}`))}
                {slider("Vertical", selectedTransform!.offsetY, -1, 1, .02, selectedTransform!.offsetY.toFixed(2), v => changeTransform({ offsetY: v }, `y-${sel.id}`))}
                {slider("Rotação", selectedTransform!.rotation, -180, 180, 1, `${Math.round(selectedTransform!.rotation)}°`, v => changeTransform({ rotation: v }, `rot-${sel.id}`))}
                {slider("Opacidade", selectedTransform!.opacity, 0, 1, .01, `${Math.round(selectedTransform!.opacity * 100)}%`, v => changeTransform({ opacity: v }, `opacity-${sel.id}`))}</>}
                {tool === "media" && <><details className="rounded-md border p-2">
                  <summary className="cursor-pointer text-sm font-medium">Velocidade e transição</summary>
                  <div className="mt-2 grid gap-2">
                    {freezeLength(sel) ? <SecondsField label="Duração do quadro congelado (s)" value={freezeLength(sel)} disabled={!edit} onCommit={v => apply(c => updateAdvanced(c, sel.id, { freezeS: v }))} /> :
                    <label className="grid gap-1 text-sm">Velocidade
                      <NativeSelect aria-label="Velocidade do clipe" value={String(clipSpeed(sel))} onChange={e => apply(c => updateAdvanced(c, sel.id, { speed: Number(e.target.value) }))}>
                        {[.25,.5,.75,1,1.25,1.5,2,3,4].map(v => <option key={v} value={v}>{v.toLocaleString("pt-BR")}×</option>)}
                      </NativeSelect>
                      <span className="text-[11px] text-muted-foreground">Altera a duração e o tom do áudio. Legendas acompanham a velocidade.</span>
                    </label>}
                    <Button size="sm" type="button" variant="outline" disabled={Boolean(freezeLength(sel)) || !edit || t < starts[selIndex]! || t >= starts[selIndex]! + clipDuration(sel)} onClick={() => { const id = newId(); apply(c => freezeAt(c, tRef.current, newId(), id)); if (histRef.current.present.clips.some(c => c.id === id)) setSelected(id); }}>Congelar quadro por 2 s</Button>
                    {selIndex < cfg.clips.length - 1 && <><label className="grid gap-1 text-sm">Transição para o próximo clipe
                      <LibrarySelect kind="transition" label="Transição para o próximo clipe" testId="studio-transition" neutral={["none"]} options={TRANSITION_OPTIONS} value={sel.transition?.kind ?? "none"} disabled={!edit} onChange={v => apply(c => updateAdvanced(c, sel.id, { transition: v === "none" ? undefined : { kind: v as TransitionKind, seconds: sel.transition?.seconds ?? .6 } }))} />
                    </label>{sel.transition && <>
                      <SecondsField label="Duração da transição (s)" value={sel.transition.seconds} disabled={!edit} onCommit={v => apply(c => updateAdvanced(c, sel.id, { transition: { ...sel.transition!, seconds: v } }))} />
                      <Button size="sm" type="button" variant="outline" data-testid="studio-transition-preview" onClick={() => { const cut = starts[selIndex]! + clipDuration(sel); seek(Math.max(0, cut - 0.6)); if (!playingRef.current) togglePlay(); }}>Ver a transição</Button>
                      {isImageTransition(sel.transition.kind) && (() => {
                        const h = transitionHandle(sel, Math.min(sel.transition.seconds, clipDuration(cfg.clips[selIndex + 1]!) / 2));
                        return <span className="text-[11px] text-muted-foreground" data-testid="transition-rule">Os dois clipes se movem durante a transição, que acontece no começo do próximo clipe. O corte, a duração do vídeo e o áudio não mudam.{h.frozenS > 0 ? ` Este clipe tem só ${h.availableS.toFixed(1)} s de sobra no original depois do corte: o último quadro fica parado por ${h.frozenS.toFixed(1)} s.` : ""}</span>;
                      })()}
                    </>}</>}
                  </div>
                </details>
                <EditingPresets scope={props.workspaceId} clip={sel} format={cfg.format ?? "9:16"} disabled={!edit} onApply={apply} /></>}
                {tool === "trim" && <details className="rounded-md border p-2">
                  <summary className="cursor-pointer text-sm font-medium">Silêncios e pausas</summary>
                  <div className="mt-2 grid gap-2 text-xs">
                    {!freezeLength(sel) && <section className="grid gap-2 rounded-md border p-2" aria-label="Remoção inteligente de silêncios">
                      <p className="font-medium">Remoção inteligente (pela transcrição)</p>
                      <SmartSilence supabase={supabase as never} clip={sel} clipStartS={starts[selIndex]!} disabled={!edit} onSeek={seek} onApply={(rs) => apply((c) => applySilenceRemoval(c, sel.id, rs, newId).cfg)}
                        audioSilence={selAudioSilence} onAnalyze={showWaveforms ? undefined : () => setShowWaveforms(true)} />
                    </section>}
                    <p className="font-medium">Análise de áudio local</p>
                    <p className="text-muted-foreground">Trechos com pico abaixo de 2% por pelo menos 0,5 s. Confira antes de remover; a operação pode ser desfeita.</p>
                    {!showWaveforms && <Button size="sm" type="button" variant="outline" onClick={() => setShowWaveforms(true)}>Analisar áudio local</Button>}
                    {(() => {
                      const wave = waveforms[sel.mediaId];
                      if (freezeLength(sel)) return <p>Quadro congelado não tem áudio.</p>;
                      if (wave?.status !== "ready") return <p>{wave ? "Análise de áudio indisponível." : "Aguardando análise."}</p>;
                      const ranges = silentRanges(wave.envelope, sel.inS, sel.outS);
                      return ranges.length ? ranges.slice(0, 40).map(range => <div key={range.from} className="flex flex-wrap gap-1 items-center">
                        <Button type="button" size="sm" variant="ghost" onClick={() => seek(starts[selIndex]! + (range.from - sel.inS)/clipSpeed(sel))}>{fmtP(range.from)} – {fmtP(range.to)}</Button>
                        <Button type="button" size="sm" variant="outline" disabled={!edit} onClick={() => apply(c => removeSourceRange(c, sel.id, range.from, range.to, newId()))}>Remover</Button>
                      </div>) : <p>Nenhuma pausa candidata nesse clipe.</p>;
                    })()}
                  </div>
                </details>}
                {tool === "frame" && <details className="rounded-md border p-2">
                  <summary className="cursor-pointer text-sm font-medium">Quadros-chave ({sel.keyframes?.length ?? 0})</summary>
                  <div className="mt-2 grid gap-2">
                    <p className="text-xs text-muted-foreground">Posicione o cursor, adicione um quadro-chave e ajuste posição, zoom, rotação ou opacidade. A interpolação é automática.</p>
                    <Button size="sm" variant="outline" type="button" disabled={!edit || t < starts[selIndex]! || t >= starts[selIndex]! + clipDuration(sel)} onClick={() => apply(c => setClipKeyframe(c, sel.id, { ...selectedTransform!, sourceS: selectedSourceS }))}>Adicionar quadro-chave</Button>
                    {(sel.keyframes ?? []).map(k => <div key={k.sourceS} className="flex items-center gap-1"><Button size="sm" type="button" variant="ghost" onClick={() => seek(starts[selIndex]! + (k.sourceS - sel.inS) / clipSpeed(sel))}>{fmtP(k.sourceS)} da origem</Button><Button size="icon" type="button" variant="ghost" aria-label={`Excluir quadro-chave ${k.sourceS}`} onClick={() => apply(c => updateAdvanced(c, sel.id, {keyframes: sel.keyframes?.filter(x => x.sourceS !== k.sourceS)}))}><Trash2 /></Button></div>)}
                  </div>
                </details>}
                <div className="flex flex-wrap gap-1.5">
                  {tool === "frame" && <Button type="button" size="sm" variant="ghost" onClick={() => changeTransform({ zoom: 1, offsetX: 0, offsetY: 0, rotation: 0, opacity: 1 }, "center")}>
                    <RotateCcw /> Centralizar
                  </Button>}
                  <Button type="button" size="sm" variant="outline" onClick={() => apply((c) => moveClip(c, sel.id, selIndex - 1))} disabled={selIndex <= 0} aria-label="Mover clipe para a esquerda">
                    <ArrowLeft />
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => apply((c) => moveClip(c, sel.id, selIndex + 1))} disabled={selIndex >= cfg.clips.length - 1} aria-label="Mover clipe para a direita">
                    <ArrowRight />
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const id = newId();
                      apply((c) => duplicateClip(c, sel.id, id));
                      setSelected(id);
                    }}
                  >
                    <Copy /> Duplicar
                  </Button>
                  <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={removeSelected}>
                    <Trash2 /> Excluir
                  </Button>
                </div>
              </fieldset>
            )}
          </PanelSection>}
          {tool === "frame" && (
            <div className="grid gap-3 border-b py-4 first:pt-0">
              <OverlayPanel
                overlays={cfg.overlays ?? []}
                selectedId={selectedOverlay}
                names={names}
                edit={edit}
                total={total}
                onSelect={(id) => {
                  setSelectedOverlay(id);
                  setSelected(null);
                  setSelectedText(null);
                  const o = cfgRef.current.overlays?.find((x) => x.id === id);
                  if (o && (tRef.current < o.startAtS || tRef.current >= o.startAtS + (o.outS - o.inS))) {
                    setPlaying(false);
                    seek(o.startAtS);
                  }
                }}
                onUpdate={(id, patch, group) => apply((c) => updateOverlay(c, id, patch), group)}
                onRemove={(id) => {
                  apply((c) => removeOverlay(c, id));
                  if (selectedOverlay === id) setSelectedOverlay(null);
                }}
              />
              <p className="text-[11px] text-muted-foreground">Na 2ª trilha, a tela dividida usa metades iguais (50/50) com troca de posição. Para 60/40 ou 40/60, use o editor de tela dividida.</p>
              <a href={`/w/${props.slug}/create?tipo=split`} className="inline-flex h-9 items-center justify-center rounded-md border px-3 text-sm hover:bg-accent">Ir para os projetos de tela dividida</a>
            </div>
          )}

          {sel && tool === "audio" && (
            <PanelSection id="studio-clip-audio" tabIndex={-1} className="scroll-mt-14" title="Áudio do clipe" aria-label="Áudio do clipe">
              <fieldset className="grid gap-3" disabled={!edit}>
                <legend className="sr-only">Volume e fades</legend>
                {slider("Volume", sel.volume, 0, 2, 0.05, sel.muted ? "mudo" : `${Math.round(sel.volume * 100)}%`, (v) => apply((c) => updateClip(c, sel.id, { volume: v }), `vol-${sel.id}`))}
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={sel.muted} onChange={(e) => apply((c) => updateClip(c, sel.id, { muted: e.target.checked }))} />
                  Silenciar este clipe
                </label>
                {slider("Fade entrada", sel.fadeInS ?? 0, 0, Math.min(10, clipDuration(sel)), 0.1, `${(sel.fadeInS ?? 0).toFixed(1)} s`, (v) => apply((c) => updateClip(c, sel.id, { fadeInS: v }), `fi-${sel.id}`))}
                {slider("Fade saída", sel.fadeOutS ?? 0, 0, Math.min(10, clipDuration(sel)), 0.1, `${(sel.fadeOutS ?? 0).toFixed(1)} s`, (v) => apply((c) => updateClip(c, sel.id, { fadeOutS: v }), `fo-${sel.id}`))}
                <Button type="button" size="sm" variant="ghost" className="justify-self-start" disabled={cfg.clips.length < 2} onClick={() => apply((c) => applyFadesToAll(c, sel.id))}>
                  Aplicar fades a todos os clipes
                </Button>
              </fieldset>
            </PanelSection>
          )}
          {sel && tool === "media" && (
            <PanelSection
              id="studio-clip-color"
              tabIndex={-1}
              className="scroll-mt-14"
              aria-label="Cor do clipe"
              title={
                <span className="inline-flex items-center gap-1.5">
                  <Palette className="size-4" aria-hidden /> Cor do clipe {selIndex + 1}
                </span>
              }
            >
              <LookPanel
                value={sel.color}
                disabled={!edit}
                onChange={(next, group) => apply((c) => setClipColor(c, sel.id, next), group ? `${group}-${sel.id}` : undefined)}
                source={() => lastFrame.current[sel.mediaId] ?? videoEls.current[sel.mediaId] ?? null}
                sourceKey={`${sel.id}:${sel.mediaId}`}
                compare={compare}
                onCompare={setCompare}
                scope={{ label: "Aplicar ao vídeo completo", onApplyAll: () => apply((c) => applyColorToAll(c, sel.id)), disabled: cfg.clips.length < 2 }}
                note="Aplicado a este trecho (clipe). A prévia usa o mesmo cálculo do arquivo exportado; os vídeos originais não são alterados."
              />
            </PanelSection>
          )}

          {tool === "export" && <section id="exportar" tabIndex={-1} className="grid scroll-mt-14 gap-3 border-b py-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            <h2 className="text-sm font-semibold">Exportar</h2>
            {pendingLoad && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
                <Loader2 className="size-3 animate-spin" aria-hidden /> Carregando {notLoaded.length === 1 ? "1 vídeo" : `${notLoaded.length} vídeos`} da Biblioteca…
              </p>
            )}
            {shownIssues.length > 0 && (
              <ul className="grid gap-1 text-xs" aria-label="Pendências">
                {shownIssues.map((i) => (
                  <li key={i.code} className={i.blocking ? "text-destructive" : "text-warning"}>
                    {i.blocking ? "• " : "Aviso: "}
                    {i.message}
                  </li>
                ))}
              </ul>
            )}
            {fitAlt && !busy ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                data-testid="studio-fit-size"
                onClick={() => {
                  setResolution(fitAlt[0]);
                  setQuality(fitAlt[1]);
                }}
              >
                Usar {fitAlt[2]} (cabe em 50 MB)
              </Button>
            ) : null}
            <label className="grid gap-1 text-[11px] text-muted-foreground">
              Formato
              <NativeSelect
                value={cfg.format ?? "9:16"}
                data-testid="studio-format"
                onChange={(e) => {
                  const f = STUDIO_FORMATS.find((x) => x === e.target.value) ?? "9:16";
                  apply((c) => setStudioFormat(c, f));
                }}
                disabled={busy || !edit}
              >
                {STUDIO_FORMATS.map((f) => (
                  <option key={f} value={f}>
                    {STUDIO_FORMAT_LABEL[f]}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="grid gap-1 text-[11px] text-muted-foreground">
                Resolução
                <NativeSelect value={String(resolution)} onChange={(e) => setResolution(e.target.value === "1280" ? 1280 : 1920)} disabled={busy}>
                  <option value="1920" disabled={encodable !== null && !encodable.includes(1920)}>
                    {dimLabel(1920)}
                    {encodable !== null && !encodable.includes(1920) ? " (não suportada neste aparelho)" : ""}
                  </option>
                  <option value="1280" disabled={encodable !== null && !encodable.includes(1280)}>
                    {dimLabel(1280)}
                    {encodable !== null && !encodable.includes(1280) ? " (não suportada neste aparelho)" : ""}
                  </option>
                </NativeSelect>
              </label>
              <label className="grid gap-1 text-[11px] text-muted-foreground">
                Qualidade
                <NativeSelect value={quality} onChange={(e) => setQuality(e.target.value === "medium" ? "medium" : "high")} disabled={busy}>
                  <option value="high">Alta</option>
                  <option value="medium">Média (arquivo menor)</option>
                </NativeSelect>
              </label>
            </div>
            <p className="text-[11px] text-muted-foreground">
              MP4 (H.264 + AAC), {cfg.format ?? "9:16"}, {dimLabel(resolution)}, 30 fps. Gerado no seu navegador; mantenha a aba aberta.
              {total > 0 && ` Tamanho estimado: ~${Math.max(1, Math.round(estBytes / 1048576))} MB.`}
            </p>
            <label className="flex items-start gap-2 text-xs">
              <input type="checkbox" className="mt-0.5" checked={rights} onChange={(e) => setRights(e.target.checked)} disabled={!edit} />
              Confirmo que os vídeos e a música são meus ou que tenho autorização para usá-los e publicá-los.
            </label>
            {capsNeedReview && (
              <label className="flex items-start gap-2 text-xs" data-testid="captions-confirm">
                <input type="checkbox" className="mt-0.5" checked={capsReviewed} onChange={(e) => setReviewedText(e.target.checked ? capText : null)} disabled={!edit} />
                Revisei o texto das legendas geradas automaticamente ({capCues.length} trechos) e confirmo que está correto. As legendas ficam gravadas no vídeo.
              </label>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" onClick={exportVideo} disabled={!edit || total <= 0 || blocking.length > 0 || pendingLoad || !rights || !capsReviewed}>
                {busy ? <Loader2 className="animate-spin" /> : <Download />} Exportar vídeo
              </Button>
              {render.phase === "rendering" && (
                <Button type="button" variant="ghost" onClick={() => abortRef.current?.abort()}>
                  Cancelar
                </Button>
              )}
            </div>
            {busy && (
              <div className="grid gap-1" aria-live="polite">
                <div className="h-2 overflow-hidden rounded bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Progresso da exportação">
                  <div className="h-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
                </div>
                <p className="text-xs text-muted-foreground">{render.phase === "rendering" ? `Gerando no seu navegador… ${pct}%` : "Salvando na Biblioteca…"}</p>
              </div>
            )}
            {render.phase === "error" && <Alert variant="destructive">{render.message}</Alert>}
            {render.phase === "done" && (
              <Alert variant="success">
                Salvo na Biblioteca como mídia nova; os originais não foram alterados.{" "}
                {render.mediaStatus === "ready" ? "Pronto para agendar." : render.mediaStatus === "failed" ? "A verificação automática recusou o arquivo." : "Em verificação automática…"}
              </Alert>
            )}
            {render.url && (
              <div className="grid gap-2">
                <video src={render.url} controls playsInline className="max-h-64 rounded-lg border bg-black" aria-label="Vídeo exportado" />
                <div className="flex flex-wrap gap-2">
                  <Button asChild size="sm" variant="outline">
                    <a href={render.url} download={`${(title || "video").replace(/[\\/:*?"<>|]+/g, " ").trim()}.mp4`}>
                      <Download /> Baixar MP4
                    </a>
                  </Button>
                  {render.phase === "done" &&
                    (render.mediaStatus === "ready" ? (
                      <Button asChild size="sm">
                        <Link href={`/w/${props.slug}/create/quick?media=${render.mediaId}`}>
                          <CalendarPlus /> Agendar publicação
                        </Link>
                      </Button>
                    ) : (
                      <Button type="button" size="sm" disabled title="Disponível quando a verificação automática terminar">
                        <CalendarPlus /> Agendar publicação
                      </Button>
                    ))}
                </div>
              </div>
            )}
            {render.phase === "idle" && props.project.renderedMediaId && (
              <p className="text-[11px] text-muted-foreground">
                Já existe uma exportação deste projeto na Biblioteca.{props.project.renderStatus === "draft" ? " O projeto mudou desde então." : ""}
              </p>
            )}
            {render.phase === "idle" && props.project.renderStatus === "error" && props.project.renderError && <p className="text-[11px] text-destructive">Última tentativa: {props.project.renderError}</p>}
          </section>}

          {props.canEdit && (tool === "media" || tool === "export") && (
            <section className="flex flex-wrap gap-1 py-3" aria-label="Projeto">
              <form action={duplicateStudioAction}>
                <input type="hidden" name="slug" value={props.slug} />
                <input type="hidden" name="project" value={props.project.id} />
                <Button type="submit" size="sm" variant="ghost" disabled={busy}>
                  <Copy /> Duplicar projeto
                </Button>
              </form>
              <form
                action={deleteStudioAction}
                onSubmit={(e) => {
                  const form = e.currentTarget;
                  if (form.dataset.confirmed) return;
                  e.preventDefault();
                  void ask({ title: "Excluir este projeto?", description: "Os vídeos de origem e as exportações continuam na Biblioteca.", confirmLabel: "Excluir projeto", destructive: true }).then((ok) => {
                    if (!ok) return;
                    form.dataset.confirmed = "1";
                    form.requestSubmit();
                  });
                }}
              >
                <input type="hidden" name="slug" value={props.slug} />
                <input type="hidden" name="project" value={props.project.id} />
                <Button type="submit" size="sm" variant="ghost" className="text-destructive" disabled={busy}>
                  <Trash2 /> Excluir projeto
                </Button>
              </form>
            </section>
          )}
        </aside>
      </div>

      {/* linha do tempo (altura ajustável pela alça na borda superior; teto relativo à altura do editor) */}
      <section
        ref={tlRef}
        aria-label="Linha do tempo"
        className={cn("relative order-2 grid shrink-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] gap-1 border-t px-3 pb-2 pt-1.5 lg:h-[var(--tl-h)]", focus && "h-[var(--tl-h)] rounded-lg border")}
        style={{ ["--tl-h" as string]: `${tlEff}px` }}
      >
        <ResizeHandle
          label="Ajustar altura da linha do tempo"
          axis="y"
          value={tlEff}
          min={TL_MIN}
          max={tlCap}
          initial={tlDefault}
          onChange={setTimelineHeight}
          className="absolute -top-1.5 left-0 hidden w-full lg:block"
        />
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Linha do tempo</span>
          {focus && <SaveStatus state={saveState} />}
          <span>
            {cfg.clips.length} {cfg.clips.length === 1 ? "clipe" : "clipes"} · {fmtP(total)}
          </span>
          {showWaveforms && waveformPending > 0 && <span role="status" className="text-[11px]">{playing || busy ? "Ondas pausadas" : `Preparando ondas · ${waveformPending} restantes`}</span>}
          <div className="ml-auto flex flex-wrap items-center gap-0.5" role="group" aria-label="Controles da linha do tempo">
            <Button type="button" size="icon" variant="ghost" className="size-8" onClick={() => setShortcutsOpen(true)} aria-label="Atalhos do teclado" title="Atalhos do teclado (?)" data-testid="studio-shortcuts-open"><Keyboard /></Button>
            <Button type="button" size="sm" variant={showWaveforms ? "secondary" : "ghost"} className="h-8 gap-1 px-2 text-[11px]" disabled={waveformIds.length === 0 && !showWaveforms} aria-pressed={showWaveforms} aria-label="Ondas de áudio" title="Mostrar picos do áudio original na timeline (processamento local)" onClick={() => setShowWaveforms((value) => !value)}><AudioWaveform /> Ondas</Button>
            <Button type="button" size="icon" variant="ghost" className="size-8" disabled={previousPoint === null} onClick={() => navigatePoint(previousPoint)} aria-label="Ir ao corte ou marcador anterior" title="Corte ou marcador anterior"><SkipBack /></Button>
            <Button type="button" size="icon" variant="ghost" className="size-8" disabled={nextPoint === null} onClick={() => navigatePoint(nextPoint)} aria-label="Ir ao próximo corte ou marcador" title="Próximo corte ou marcador"><SkipForward /></Button>
            <Button type="button" size="icon" variant={currentMarker !== undefined ? "secondary" : "ghost"} className="size-8" disabled={!edit || total <= 0 || (currentMarker === undefined && markers.length >= MAX_TIMELINE_MARKERS)} onClick={toggleMarker} aria-pressed={currentMarker !== undefined} aria-label={currentMarker !== undefined ? "Remover marcador local" : "Adicionar marcador local"} title={`Marcadores deste navegador: ${markers.length}/${MAX_TIMELINE_MARKERS}`}><Bookmark /></Button>
            {markers.length > 0 && <Button type="button" size="sm" variant="ghost" className="h-8 px-1.5 text-[11px]" disabled={!edit} onClick={() => { setMarkers([]); store(markerKey, "[]"); }} title="Limpar todos os marcadores deste navegador">Limpar marcas</Button>}
            <Button type="button" size="icon" variant={snapping ? "secondary" : "ghost"} className="size-8" aria-pressed={snapping} aria-label="Encaixe magnético" title="Encaixe magnético em cortes, cursor e marcadores" onClick={() => { setSnapping(!snapping); store("zellon:studio:snap", snapping ? "0" : "1"); }}><Magnet /></Button>
          </div>
          {zoomPx !== null && (
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setZoomPx(null)}>
              Ajustar
            </Button>
          )}
          <Button type="button" size="icon" variant="ghost" className="size-7" onClick={() => setZoomPx(Math.max(0.1, pxPerS / 1.5))} aria-label="Diminuir zoom da linha do tempo">
            <ZoomOut />
          </Button>
          <Button type="button" size="icon" variant="ghost" className="size-7" onClick={() => setZoomPx(Math.min(240, pxPerS * 1.5))} aria-label="Aumentar zoom da linha do tempo">
            <ZoomIn />
          </Button>
        </div>
        <Timeline
          cfg={cfg}
          t={t}
          pxPerS={pxPerS}
          selected={selected}
          names={names}
          canEdit={edit}
          posters={posters}
          showWaveforms={showWaveforms}
          waveforms={displayWaveforms}
          captions={capCues}
          markers={activeMarkers}
          snapping={snapping}
          onSelectCaption={(cue) => {
            setSelected(cue.clipId);
            setSelectedText(null);
            setSelectedOverlay(null);
            setTool("captions");
            if (!propsOpen) setPropsOpen(true);
          }}
          onSelect={(id) => {
            setSelected(id);
            setSelectedText(null);
            setSelectedOverlay(null);
            if (id && !focus && !propsOpen) setPropsOpen(true);
          }}
          onSeek={(x) => (setPlaying(false), seek(x))}
          onTrim={(id, patch) => {
            // Studio 5.0: cortar pela alça mostra a ferramenta Cortar com os valores exatos.
            setTool("trim");
            // Congela a escala automática ao cortar via alça para a borda acompanhar o ponteiro.
            if (zoomPx === null) setZoomPx(pxPerS);
            apply((c) => trimClip(c, id, patch), `trim-${id}-${"inS" in patch ? "in" : "out"}`);
          }}
          onMove={(id, to) => apply((c) => moveClip(c, id, to))}
          selectedText={selectedText}
          onSelectText={(id) => {
            selectText(id);
            setTool("text");
            if (!propsOpen) setPropsOpen(true);
          }}
          onMoveText={(id, startS) => apply((c) => updateText(c, id, { startS }), `text-time-${id}`)}
          onTrimText={(id, patch) => apply((c) => updateText(c, id, patch), `text-trim-${id}`)}
          onMusic={(patch) => apply((c) => updateMusic(c, patch), "music-timeline")}
          selectedSfx={selectedSfx}
          onSelectSfx={(id) => {
            setSelectedSfx(id);
            setTool("audio");
            if (!propsOpen) setPropsOpen(true);
          }}
          onMoveSfx={(id, atS) => apply((c) => ({ ...c, sfx: updateSfx(c.sfx, id, { atS: Math.round(atS * 1000) / 1000 }) }), `sfx-move-${id}`)}
          onToggleTrack={toggleTrack}
          selectedOverlay={selectedOverlay}
          onSelectOverlay={(id) => {
            setSelectedOverlay(id);
            setSelected(null);
            setSelectedText(null);
            setTool("frame");
            if (!propsOpen) setPropsOpen(true);
          }}
          onMoveOverlay={(id, startAtS) => apply((c) => updateOverlay(c, id, { startAtS }), `ov-time-${id}`)}
        />
      </section>
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </div>
  );
}
