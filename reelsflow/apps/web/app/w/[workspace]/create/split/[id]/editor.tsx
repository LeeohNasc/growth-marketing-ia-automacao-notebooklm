"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpDown, Columns2, Download, History, Loader2, Pause, Play, RotateCcw, Upload, VolumeX, X } from "lucide-react";
import { EditorHeader, PanelSection, ResizeHandle, SaveStatus, TitleInput, useFitBox, usePanelSize } from "@/components/editor/workspace";
import { EditorTabPanel, EditorTabs } from "@/components/ui/editor-tabs";
import {
  SPLIT_OUTPUT,
  SPLIT_RATIOS,
  clipLength,
  coverCrop,
  outputDuration,
  sourceTime,
  splitRects,
  swapSlots,
  validateSplit,
  CAPTION_PRESETS,
  CAPTION_PRESET_IDS,
  CAPTION_PRESET_LABEL,
  TRANSCRIBE_LANGUAGES,
  defaultSplitCaptions,
  segmentsToCues,
  splitCaptionCues,
  splitDividerY,
  type CaptionCue,
  type TranscribeLanguage,
  type AudioMode,
  type ClipConfig,
  type DurationMode,
  type SplitConfig,
  type SplitSlot,
  formatClock,
  normalizeSplit,
  normalizeCaptionStyle,
} from "@reelsflow/domain";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isStaleStudioRender } from "@reelsflow/domain";
import { makeThumbnail } from "@/lib/upload/thumbnail";
import type { CardRenderStatus } from "@/lib/database.types";
import { MAX_SPLIT_BYTES, uploadToLibrary } from "@/lib/split/library";
import { SplitRenderError, applySplitColor, probeSplitSource, renderSplitVideo, splitLuts, type SplitSourceInfo } from "@/lib/split/render";
import { LookPanel } from "@/components/creative/look-panel";
import { FontPicker } from "@/components/creative/font-picker";
import { createClient } from "@/lib/supabase/client";
import { drawCaptions, ensureCaptionFont } from "@/lib/studio/caption-draw";
import { extractedAudioFor, transcribeMedia } from "@/lib/studio/transcribe-client";
import { getPlaybackAction } from "../../../library/actions";
import { playbackErrorMessage } from "@/lib/media/playback-errors";
import { readDraft, removeDraft, useReliableSave, type PendingDraft } from "@/lib/editor/reliable-save";

export type LibraryVideo = { id: string; name: string; durationS: number | null; size: string | null; hasAudio: boolean | null; status: string };
type Source = { mediaId: string; name: string; blob: Blob; url: string; info: SplitSourceInfo };
type Props = {
  slug: string;
  workspaceId: string;
  canEdit: boolean;
  project: { id: string; title: string; updatedAt: string | null; config: SplitConfig; topMediaId: string | null; bottomMediaId: string | null; renderStatus: CardRenderStatus; renderError: string | null; renderStartedAt: string | null };
  library: LibraryVideo[];
  rendered: { id: string; status: string } | null;
};

const SLOTS: SplitSlot[] = ["top", "bottom"];
const NAME: Record<SplitSlot, string> = { top: "superior", bottom: "inferior" };
const LANG_LABEL: Record<TranscribeLanguage, string> = { pt: "Português", en: "Inglês", es: "Espanhol" };
// Resolução de desenho da prévia (só tela; o arquivo final continua 1080×1920 pelo motor de render).
const PREVIEW_W = 540;
const SCALE = PREVIEW_W / SPLIT_OUTPUT.width;
const fmtS = (s: number) => formatClock(s);
const num = (v: string, d: number) => (v.trim() === "" || !Number.isFinite(Number(v.replace(",", "."))) ? d : Number(v.replace(",", ".")));

async function sniffVideo(file: Blob): Promise<"video/mp4" | "video/quicktime" | null> {
  const b = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const at = (i: number, s: string) => s.split("").every((c, k) => b[i + k] === c.charCodeAt(0));
  if (at(4, "ftyp")) return at(8, "qt  ") ? "video/quicktime" : "video/mp4";
  if (at(4, "moov") || at(4, "wide") || at(4, "mdat") || at(4, "free")) return "video/quicktime";
  return null;
}

const RENDER_LEASE_MS = 120_000;
const RENDER_RENEW_MS = 20_000;
/** Identifica este navegador na concessão de exportação; sobrevive a recarregar/fechar a aba. */
function renderLease(projectId: string): string {
  const key = `zellon:split:concessao:${projectId}`;
  try {
    const v = localStorage.getItem(key);
    if (v) return v;
    const n = crypto.randomUUID();
    localStorage.setItem(key, n);
    return n;
  } catch {
    return crypto.randomUUID();
  }
}

export function SplitEditor(props: Props) {
  const supabase = useMemo(() => createClient(), []);
  const [title, setTitle] = useState(props.project.title);
  const [cfg, setCfg] = useState<SplitConfig>(props.project.config);
  const [ids, setIds] = useState<Record<SplitSlot, string | null>>({ top: props.project.topMediaId, bottom: props.project.bottomMediaId });
  const [src, setSrc] = useState<Record<SplitSlot, Source | null>>({ top: null, bottom: null });
  const [loading, setLoading] = useState<Record<SplitSlot, string | null>>({ top: null, bottom: null });
  const [slotError, setSlotError] = useState<Record<SplitSlot, string | null>>({ top: null, bottom: null });
  const [library, setLibrary] = useState(props.library);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rights, setRights] = useState(false);
  const [tab, setTab] = useState<"fontes" | "enquadramento" | "cor" | "trechos" | "audio" | "legendas">("fontes");
  // Creative Library: metade em edição de cor e comparação antes/depois (só na prévia)
  const [colorSlot, setColorSlot] = useState<SplitSlot>("top");
  const [compare, setCompare] = useState(false);
  const tRef = useRef(0);
  const [render, setRender] = useState<{ phase: "idle" | "rendering" | "uploading" | "done" | "error"; progress: number; message?: string; url?: string; mediaId?: string; audioPath?: string }>({ phase: "idle", progress: 0 });
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videos = { top: useRef<HTMLVideoElement>(null), bottom: useRef<HTMLVideoElement>(null) };
  const abortRef = useRef<AbortController | null>(null);
  // Último quadro bom de cada vídeo: durante uma busca (seek) a prévia mantém a imagem em vez de piscar.
  const lastFrame = useRef<Record<SplitSlot, HTMLCanvasElement | null>>({ top: null, bottom: null });
  // Workspace: largura do painel lateral (lembrada no navegador).
  const [panelW, resizePanel, panelLimits] = usePanelSize("zellon:split:panel-width", { min: 340, max: 560, initial: 400 });
  const stageRef = useRef<HTMLDivElement>(null);
  const fit = useFitBox(stageRef, SPLIT_OUTPUT.width / SPLIT_OUTPUT.height);

  const durations = { top: src.top?.info.durationS ?? 0, bottom: src.bottom?.info.durationS ?? 0 };
  const ready = Boolean(src.top && src.bottom);
  const total = ready ? outputDuration(cfg, durations) : 0;
  const issues = validateSplit(cfg, { top: src.top?.info ?? null, bottom: src.bottom?.info ?? null });
  // ------------------------------------------------------------ legendas: trechos da transcrição SALVA do vídeo-fonte
  const cap = cfg.captions ?? null;
  const capMedia = cap?.on ? ids[cap.source] : null;
  const capKey = cap?.on && capMedia ? `${capMedia}:${cap.language}` : "";
  const [capSeg, setCapSeg] = useState<{ key: string; cues: CaptionCue[] | null } | null>(null);
  const capCues = capSeg && capSeg.key === capKey ? capSeg.cues : undefined; // undefined = consultando
  const [capBusy, setCapBusy] = useState<string | null>(null);
  const [capError, setCapError] = useState<string | null>(null);
  const timelineCues = useMemo(
    () => (cap?.on && capCues ? splitCaptionCues(cfg, capCues, durations) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cfg, capCues, durations.top, durations.bottom],
  );
  if (cap?.on && ready && capMedia && capCues !== undefined && !timelineCues.length)
    issues.push({ code: "captions_missing", blocking: true, message: capCues ? "Legendas ligadas, mas nenhuma fala cai no trecho escolhido." : "Legendas ligadas, mas o vídeo-fonte não tem transcrição salva (aba Legendas)." });
  const blocking = issues.filter((i) => i.blocking);
  // ------------------------------------------------------------ evitar exportação duplicada
  // O banco volta o projeto para "draft" quando configuração ou vídeos mudam depois de uma exportação; então, ao abrir,
  // render em verificação/pronto = a configuração salva já foi exportada. Na sessão, compara a assinatura exportada.
  const exportSig = JSON.stringify({ cfg, ids, cues: timelineCues.map((c) => [c.start, c.end, c.t]) });
  const [exportedSig, setExportedSig] = useState<string | null>(null);
  const [serverCurrent, setServerCurrent] = useState(
    Boolean(props.rendered && props.rendered.status !== "failed" && (props.project.renderStatus === "processing" || props.project.renderStatus === "ready")),
  );
  const loadedKey = useRef(JSON.stringify({ cfg: props.project.config, ids: { top: props.project.topMediaId, bottom: props.project.bottomMediaId } }));
  const contentKey = JSON.stringify({ cfg, ids });
  useEffect(() => {
    if (contentKey !== loadedKey.current) setServerCurrent(false);
  }, [contentKey]);
  const alreadyExported = serverCurrent || exportedSig === exportSig;
  const busy = render.phase === "rendering" || render.phase === "uploading";
  const edit = props.canEdit && !busy;
  // A concessão de exportação expira em 120 s sem renovação (migration 62).
  const [mountedAt] = useState(() => Date.now());
  const interrupted = isStaleStudioRender(props.project.renderStatus, props.project.renderStartedAt) ||
    (props.project.renderStatus === "rendering" && !!props.project.renderStartedAt && mountedAt - Date.parse(props.project.renderStartedAt) > RENDER_LEASE_MS);

  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  // ------------------------------------------------------------ carregar origem (Biblioteca ou envio)
  const loadFromLibrary = useCallback(
    async (slot: SplitSlot, mediaId: string | null) => {
      setSlotError((e) => ({ ...e, [slot]: null }));
      if (!mediaId) {
        setSrc((s) => ({ ...s, [slot]: null }));
        return;
      }
      setLoading((l) => ({ ...l, [slot]: "Carregando vídeo…" }));
      try {
        const { url, reason } = await getPlaybackAction(props.slug, mediaId);
        if (!url) throw new SplitRenderError("fetch", playbackErrorMessage(reason));
        const res = await fetch(url);
        if (!res.ok) throw new SplitRenderError("fetch", "Não foi possível baixar o vídeo da Biblioteca.");
        const blob = await res.blob();
        const info = await probeSplitSource(blob);
        const name = library.find((m) => m.id === mediaId)?.name ?? "Vídeo";
        setSrc((s) => {
          if (s[slot]) URL.revokeObjectURL(s[slot]!.url);
          lastFrame.current[slot] = null;
          return { ...s, [slot]: { mediaId, name, blob, url: URL.createObjectURL(blob), info } };
        });
      } catch (e) {
        setSlotError((x) => ({ ...x, [slot]: e instanceof SplitRenderError ? e.message : "Falha ao carregar o vídeo." }));
        setSrc((s) => ({ ...s, [slot]: null }));
      } finally {
        setLoading((l) => ({ ...l, [slot]: null }));
      }
    },
    [library, props.slug],
  );

  useEffect(() => {
    void loadFromLibrary("top", props.project.topMediaId);
    void loadFromLibrary("bottom", props.project.bottomMediaId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function uploadFor(slot: SplitSlot, file: File) {
    setSlotError((e) => ({ ...e, [slot]: null }));
    try {
      if (file.size > MAX_SPLIT_BYTES) throw new SplitRenderError("too_large", "Arquivo grande demais: o limite atual é 50 MB por vídeo.");
      const mime = await sniffVideo(file);
      if (!mime) throw new SplitRenderError("bad_type", "Formato não aceito. Use MP4 ou MOV.");
      setLoading((l) => ({ ...l, [slot]: "Verificando o vídeo…" }));
      const info = await probeSplitSource(file); // valida ANTES de enviar
      setLoading((l) => ({ ...l, [slot]: "Enviando para a Biblioteca…" }));
      const name = file.name.replace(/\.[A-Za-z0-9]{1,5}$/, "");
      const { mediaId } = await uploadToLibrary(supabase, { workspaceId: props.workspaceId, blob: file, name, mime });
      setLibrary((l) => [{ id: mediaId, name, durationS: info.durationS, size: `${info.width}×${info.height}`, hasAudio: info.hasAudio, status: "uploaded" }, ...l]);
      setIds((x) => ({ ...x, [slot]: mediaId }));
      setSrc((s) => {
        if (s[slot]) URL.revokeObjectURL(s[slot]!.url);
        lastFrame.current[slot] = null;
        return { ...s, [slot]: { mediaId, name, blob: file, url: URL.createObjectURL(file), info } };
      });
    } catch (e) {
      setSlotError((x) => ({ ...x, [slot]: e instanceof SplitRenderError ? e.message : "Falha ao enviar o vídeo." }));
    } finally {
      setLoading((l) => ({ ...l, [slot]: null }));
    }
  }

  // ------------------------------------------------------------ salvamento confiável (só configuração)
  // Rascunho imediato no navegador + envio ao servidor; "Salvo" só com confirmação real (lib/editor/reliable-save).
  const draftKey = `zellon:split:pendente:${props.project.id}`;
  type Persisted = { title: string; cfg: SplitConfig; ids: Record<SplitSlot, string | null> };
  const persisted: Persisted = { title, cfg, ids };
  const { state: saveState, sid: saveSid, retryNow } = useReliableSave<Persisted>({
    storageKey: draftKey,
    enabled: props.canEdit,
    data: persisted,
    base: props.project.updatedAt,
    save: async (d) => {
      const { data, error } = await supabase
        .from("split_projects")
        .update({ title: d.title.trim() || "Tela dividida sem título", config: d.cfg, top_media_id: d.ids.top, bottom_media_id: d.ids.bottom })
        .eq("id", props.project.id)
        .select("id");
      return !error && Array.isArray(data) && data.length === 1;
    },
  });
  // Recuperação: alterações que não chegaram a ser confirmadas numa sessão anterior (recarregou, fechou, caiu a conexão).
  const [recovery, setRecovery] = useState<PendingDraft<Persisted> | null>(null);
  useEffect(() => {
    if (!props.canEdit) return;
    const d = readDraft<Persisted>(draftKey);
    if (!d || d.sid === saveSid) return;
    const server = JSON.stringify({ title: props.project.title, cfg: props.project.config, ids: { top: props.project.topMediaId, bottom: props.project.bottomMediaId } });
    const pending = JSON.stringify({ title: d.data.title, cfg: normalizeSplit(d.data.cfg), ids: d.data.ids });
    if (pending === server) removeDraft(draftKey); // já estava salvo
    else setRecovery(d);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const restoreDraft = () => {
    if (!recovery) return;
    const d = recovery.data;
    setRecovery(null);
    setTitle(typeof d.title === "string" ? d.title : title);
    setCfg(normalizeSplit(d.cfg));
    const next = { top: d.ids?.top ?? null, bottom: d.ids?.bottom ?? null };
    for (const s of SLOTS) if (next[s] !== ids[s]) void loadFromLibrary(s, next[s]);
    setIds(next);
  };
  const discardDraft = () => {
    removeDraft(draftKey);
    setRecovery(null);
  };

  // ------------------------------------------------------------ prévia: mesmo layout/tempo do arquivo final
  const draw = useCallback(() => {
    const c = canvasRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    ctx.fillStyle = "#0b0b0f";
    ctx.fillRect(0, 0, SPLIT_OUTPUT.width, SPLIT_OUTPUT.height);
    const rects = splitRects(cfg.ratio);
    for (const s of SLOTS) {
      const v = videos[s].current;
      const r = rects[s];
      const live = v && src[s] && v.readyState >= 2 && !v.seeking && v.videoWidth;
      if (live) {
        let cache = lastFrame.current[s];
        if (!cache || cache.width !== v.videoWidth || cache.height !== v.videoHeight) {
          cache = document.createElement("canvas");
          cache.width = v.videoWidth;
          cache.height = v.videoHeight;
          lastFrame.current[s] = cache;
        }
        cache.getContext("2d")!.drawImage(v, 0, 0);
      }
      const frame = src[s] ? lastFrame.current[s] : null;
      if (frame) {
        const crop = coverCrop({ width: frame.width, height: frame.height }, r, cfg[s]);
        ctx.drawImage(frame, crop.x, crop.y, crop.w, crop.h, r.x, r.y, r.w, r.h);
      } else {
        ctx.fillStyle = s === "top" ? "#1c1c24" : "#15151c";
        ctx.fillRect(r.x, r.y, r.w, r.h);
        ctx.fillStyle = "#8b8b99";
        ctx.font = "600 44px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(loading[s] ?? `Vídeo ${NAME[s]}`, r.x + r.w / 2, r.y + r.h / 2);
      }
    }
    // Creative Library: mesma função de cor do arquivo final, aplicada nas linhas de cada metade
    const luts = splitLuts(cfg);
    if (luts.top || luts.bottom) {
      const img = ctx.getImageData(0, 0, c.width, c.height);
      applySplitColor(img.data, c.width, rects, luts, Math.round(tRef.current * SPLIT_OUTPUT.fps), c.width / SPLIT_OUTPUT.width, compare ? Math.floor(c.width / 2) : 0);
      ctx.putImageData(img, 0, 0);
      if (compare) {
        ctx.fillStyle = "rgba(255,255,255,0.9)";
        ctx.fillRect(SPLIT_OUTPUT.width / 2 - 2, 0, 4, SPLIT_OUTPUT.height);
        ctx.font = "700 40px system-ui, sans-serif";
        ctx.textAlign = "center";
        for (const [txt, x] of [["Antes", SPLIT_OUTPUT.width / 4], ["Depois", (SPLIT_OUTPUT.width * 3) / 4]] as const) {
          ctx.fillStyle = "rgba(0,0,0,0.6)";
          ctx.fillRect(x - 100, 36, 200, 64);
          ctx.fillStyle = "#fff";
          ctx.fillText(txt, x, 82);
        }
      }
    }
    // linha de divisão (só na prévia, para orientar)
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    ctx.fillRect(0, rects.bottom.y - 1, SPLIT_OUTPUT.width, 2);
    // legendas: mesma função e mesmo tempo da exportação
    if (cap?.on && timelineCues.length) drawCaptions(ctx, timelineCues, cap.style, tRef.current, SPLIT_OUTPUT.width, SPLIT_OUTPUT.height);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg, src, loading, timelineCues, compare]);

  useEffect(() => {
    if (!capKey || !capMedia || !cap) return;
    let stop = false;
    const idsQ = [capMedia, extractedAudioFor(capMedia)].filter((x): x is string => !!x);
    void Promise.resolve(
      supabase.from("studio_transcripts").select("segments").in("media_id", idsQ).eq("language", cap.language).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    )
      .then(({ data }) => {
        if (stop) return;
        const segs = (data as { segments?: unknown } | null)?.segments;
        setCapSeg({ key: capKey, cues: Array.isArray(segs) && segs.length ? segmentsToCues(segs as never, { idPrefix: "s" }) : null });
      })
      .catch(() => !stop && setCapSeg({ key: capKey, cues: null }));
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capKey, supabase]);
  useEffect(() => {
    if (cap?.on) void ensureCaptionFont(cap.style).then(() => draw());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cap?.on, cap?.style.font, cap?.style.weight]);

  async function transcribeCaptions() {
    if (!cap || !capMedia || !src[cap.source] || !props.canEdit) return;
    const key = capKey;
    const s = src[cap.source]!;
    setCapError(null);
    setCapBusy("Pedindo a transcrição…");
    const r = await transcribeMedia({
      supabase,
      workspaceId: props.workspaceId,
      mediaId: capMedia,
      mediaName: s.name,
      language: cap.language,
      getBlob: async () => s.blob,
      onStep: (st, p) => setCapBusy(st === "extracting" ? `Extraindo o áudio… ${Math.round((p ?? 0) * 100)}%` : st === "uploading" ? "Enviando o áudio…" : st === "waiting" ? "Analisando o áudio…" : "Transcrevendo…"),
    });
    setCapBusy(null);
    if (!r.ok) return r.code === "canceled" ? undefined : setCapError(r.message);
    if (!r.segments.length) return setCapError("Nenhuma fala encontrada no vídeo.");
    setCapSeg({ key, cues: segmentsToCues(r.segments, { idPrefix: "s" }) });
    setServerCurrent(false);
  }
  const setCap = (patch: Partial<NonNullable<SplitConfig["captions"]>>) => setCfg((c) => ({ ...c, captions: { ...(c.captions ?? defaultSplitCaptions(c)), ...patch } }));

  const seek = useCallback(
    (time: number) => {
      const tt = Math.max(0, Math.min(time, total));
      tRef.current = tt;
      setT(tt);
      for (const s of SLOTS) {
        const v = videos[s].current;
        if (v && src[s]) v.currentTime = sourceTime(cfg, s, tt, src[s]!.info.durationS);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cfg, src, total],
  );

  // reposiciona quando muda trecho/fonte; redesenha a cada quadro buscado
  useEffect(() => {
    if (!playing) seek(Math.min(t, total));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg.top.startS, cfg.bottom.startS, cfg.top.endS, cfg.bottom.endS, cfg.duration, cfg.main, src.top, src.bottom]);
  useEffect(() => {
    const vs = SLOTS.map((s) => videos[s].current).filter(Boolean) as HTMLVideoElement[];
    vs.forEach((v) => v.addEventListener("seeked", draw));
    vs.forEach((v) => v.addEventListener("loadeddata", draw));
    draw();
    return () => vs.forEach((v) => (v.removeEventListener("seeked", draw), v.removeEventListener("loadeddata", draw)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draw]);

  // áudio da prévia conforme a escolha
  useEffect(() => {
    for (const s of SLOTS) {
      const v = videos[s].current;
      if (!v) continue;
      const on = cfg.audio.mode === s || cfg.audio.mode === "mix";
      v.muted = !on;
      v.volume = Math.min(1, s === "top" ? cfg.audio.topVolume : cfg.audio.bottomVolume);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg.audio, src]);

  // reprodução: o vídeo principal dá o relógio; o outro é ressincronizado se desviar
  useEffect(() => {
    if (!playing || !ready) return;
    const main = cfg.main;
    const sec: SplitSlot = main === "top" ? "bottom" : "top";
    const mv = videos[main].current!;
    const sv = videos[sec].current!;
    void mv.play().catch(() => setPlaying(false));
    void sv.play().catch(() => undefined);
    let raf = 0;
    const tick = () => {
      const tt = Math.max(0, mv.currentTime - cfg[main].startS);
      if (tt >= total - 0.04 || mv.ended) {
        mv.pause();
        sv.pause();
        setPlaying(false);
        setT(total);
        draw();
        return;
      }
      const target = sourceTime(cfg, sec, tt, durations[sec]);
      const frozen = cfg.duration === "main" && tt >= clipLength(cfg[sec], durations[sec]);
      if (frozen) sv.pause();
      else {
        if (sv.paused) void sv.play().catch(() => undefined);
        if (Math.abs(sv.currentTime - target) > 0.25) sv.currentTime = target;
      }
      tRef.current = tt;
      setT(tt);
      draw();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      mv.pause();
      sv.pause();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  const togglePlay = () => {
    if (!ready) return;
    if (!playing && t >= total - 0.05) seek(0);
    setPlaying((p) => !p);
  };

  // ------------------------------------------------------------ edição
  const setClip = (s: SplitSlot, patch: Partial<ClipConfig>) => setCfg((c) => ({ ...c, [s]: { ...c[s], ...patch } }));
  const swap = () => {
    setPlaying(false);
    setCfg((c) => swapSlots(c));
    setIds((x) => ({ top: x.bottom, bottom: x.top }));
    setSrc((x) => ({ top: x.bottom, bottom: x.top }));
    lastFrame.current = { top: lastFrame.current.bottom, bottom: lastFrame.current.top };
    setSlotError((x) => ({ top: x.bottom, bottom: x.top }));
  };
  const currentSourceTime = (s: SplitSlot) => (src[s] ? sourceTime(cfg, s, t, src[s]!.info.durationS) : 0);

  // ------------------------------------------------------------ gerar vídeo final
  async function generate() {
    if (!props.canEdit || abortRef.current || !src.top || !src.bottom || blocking.length || !rights || alreadyExported) return;
    if (!navigator.locks) return generateWithLock();
    await navigator.locks.request(`criaflow:split-render:${props.project.id}`, { ifAvailable: true }, async (lock) => {
      if (!lock) {
        if (!abortRef.current) {
          setRender((current) => ({ ...current, phase: "error", message: "Este projeto já está sendo exportado em outra aba." }));
        }
        return;
      }
      await generateWithLock();
    });
  }

  async function generateWithLock() {
    if (!props.canEdit || abortRef.current || !src.top || !src.bottom || blocking.length || !rights || alreadyExported) return;
    const sig = exportSig;
    setPlaying(false);
    const ac = new AbortController();
    abortRef.current = ac;
    setRender({ phase: "rendering", progress: 0 });
    // Concessão do servidor: um dispositivo por vez exporta este projeto (migration 62).
    const lease = renderLease(props.project.id);
    let renew: ReturnType<typeof setInterval> | null = null;
    try {
      const { error: startError } = await supabase.rpc("set_split_render_state", { p_project: props.project.id, p_state: "rendering", p_lease: lease });
      if (startError) {
        setRender({
          phase: "error",
          progress: 0,
          message: startError.code === "55P03"
            ? "Este projeto já está sendo exportado em outro dispositivo. Aguarde terminar; se aquela exportação foi interrompida, tente de novo em 2 minutos."
            : "Não foi possível iniciar a exportação. Verifique a conexão e tente novamente.",
        });
        return;
      }
      renew = setInterval(() => void supabase.rpc("renew_split_render", { p_project: props.project.id, p_lease: lease }), RENDER_RENEW_MS);
      const r = await renderSplitVideo(cfg, { top: src.top.blob, bottom: src.bottom.blob }, { signal: ac.signal, captions: cap?.on && timelineCues.length ? { cues: timelineCues, style: cap.style } : null, onProgress: (p) => setRender((x) => ({ ...x, progress: p })) });
      const url = URL.createObjectURL(r.blob);
      setRender({ phase: "uploading", progress: 1, url, audioPath: r.audioPath });
      const thumbnail = r.thumbnail ?? await makeThumbnail(new File([r.blob], "tela-dividida.mp4", { type: "video/mp4" }));
      const { mediaId } = await uploadToLibrary(supabase, { workspaceId: props.workspaceId, blob: r.blob, name: title || "Tela dividida", thumbnail });
      const { error } = await supabase.rpc("attach_split_render", { p_project: props.project.id, p_media: mediaId });
      if (error) throw new SplitRenderError("attach", "O vídeo foi para a Biblioteca, mas não foi possível ligá-lo ao projeto.");
      setRender({ phase: "done", progress: 1, url, mediaId, audioPath: r.audioPath });
      setExportedSig(sig);
    } catch (e) {
      const message = e instanceof SplitRenderError ? e.message : "Falha inesperada ao gerar o vídeo.";
      await supabase.rpc("set_split_render_state", { p_project: props.project.id, p_state: e instanceof SplitRenderError && e.code === "canceled" ? "draft" : "error", p_error: message, p_lease: lease });
      setRender((x) => ({ ...x, phase: "error", message }));
    } finally {
      if (renew) clearInterval(renew);
      abortRef.current = null;
    }
  }

  // ------------------------------------------------------------ UI
  const silent = issues.find((i) => i.code === "audio_silent");
  const radio = "relative cursor-pointer rounded-md border px-3 py-1.5 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60";
  const pct = Math.round(render.progress * 100);
  // "Exportar" (barra superior) leva ao bloco de geração, que fica sempre no rodapé do painel.
  const [exportOpen, setExportOpen] = useState(false);
  const [mobile, setMobile] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const on = () => setMobile(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const sheet = mobile && exportOpen;
  useEffect(() => {
    if (!sheet) return;
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    const el = document.getElementById("gerar");
    const focusables = () => [...(el?.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], input:not([disabled]), video[controls]") ?? [])];
    requestAnimationFrame(() => focusables()[0]?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return setExportOpen(false);
      if (e.key !== "Tab") return;
      const f = focusables();
      if (!f.length) return;
      const i = f.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) {
        e.preventDefault();
        f[f.length - 1]!.focus();
      } else if (!e.shiftKey && i === f.length - 1) {
        e.preventDefault();
        f[0]!.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.documentElement.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
    };
  }, [sheet]);
  const goToExport = () => {
    if (mobile) return setExportOpen(true);
    const el = document.getElementById("gerar");
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    (el?.querySelector<HTMLElement>(rights ? "[data-split-generate]" : "input[type=checkbox]") ?? el)?.focus({ preventScroll: true });
  };

  return (
    <div className="flex flex-col md:h-full md:min-h-0">
      <EditorHeader
        backHref={`/w/${props.slug}/create`}
        tool="Tela Dividida"
        icon={<Columns2 />}
        title={<TitleInput id="split-title" label="Nome do projeto" value={title} placeholder="Tela dividida sem título" disabled={!edit} onChange={setTitle} />}
        status={
          props.canEdit ? (
            <span className="inline-flex items-center gap-1">
              <SaveStatus state={saveState} className="max-sm:[&_[data-label]]:sr-only" />
              {saveState === "error" && (
                <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={retryNow}>
                  Tentar agora
                </Button>
              )}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">Somente leitura</span>
          )
        }
        actions={
          <>
            {busy && (
              <span className="inline-flex items-center gap-1 text-xs tabular-nums text-muted-foreground" aria-hidden>
                <Loader2 className="size-3.5 animate-spin" /> {render.phase === "rendering" ? `${pct}%` : "Enviando…"}
              </span>
            )}
            <Button type="button" size="sm" onClick={goToExport} aria-controls="gerar" aria-haspopup={mobile ? "dialog" : undefined} aria-expanded={mobile ? exportOpen : undefined}>
              <Download aria-hidden /> Exportar
            </Button>
          </>
        }
      />

      {recovery && (
        <div role="status" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b bg-warning/10 px-3 py-2 text-xs md:px-4" data-testid="split-recovery">
          <History className="size-4 shrink-0 text-warning" aria-hidden />
          <p className="min-w-0 flex-1">
            Há alterações deste projeto que não chegaram a ser salvas ({new Date(recovery.at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}).
            {recovery.base !== props.project.updatedAt && " O projeto foi salvo depois disso (talvez em outro dispositivo); restaurar substitui essa versão."}
          </p>
          <div className="flex shrink-0 gap-2">
            <Button type="button" size="sm" onClick={restoreDraft}>
              Restaurar alterações
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={discardDraft}>
              Descartar
            </Button>
          </div>
        </div>
      )}
      <div className="grid md:min-h-0 md:flex-1 md:grid-cols-[minmax(0,1fr)_min(var(--panel-w),48%)] md:grid-rows-[minmax(0,1fr)]" style={{ "--panel-w": `${panelW}px` } as React.CSSProperties}>
        {/* Palco: prévia vertical ampla e centralizada (mesmas regras do arquivo final) e controles logo abaixo */}
        <section aria-label="Prévia" className="flex min-h-0 flex-col items-center gap-3 bg-muted/30 p-3 md:p-4">
          <div ref={stageRef} className="grid min-h-0 w-full flex-1 place-items-center max-md:h-[58dvh] max-md:flex-none">
            <canvas
              ref={canvasRef}
              width={PREVIEW_W}
              height={Math.round(SPLIT_OUTPUT.height * SCALE)}
              style={fit ? { width: fit.w, height: fit.h } : undefined}
              className="max-h-full max-w-full rounded-xl border bg-black shadow-sm"
              role="img"
              aria-label="Prévia da tela dividida (9:16)"
            />
          </div>
          {SLOTS.map((s) => (
            <video key={s} ref={videos[s]} src={src[s]?.url} playsInline preload="auto" className="pointer-events-none fixed left-0 top-0 size-px opacity-0" aria-hidden tabIndex={-1} />
          ))}
          <div className="grid w-full max-w-xl shrink-0 gap-1.5">
            <div className="flex items-center gap-2 rounded-xl border bg-background/80 px-2 py-1.5">
              <Button type="button" size="icon-sm" variant="secondary" onClick={togglePlay} disabled={!ready} aria-label={playing ? "Pausar" : "Reproduzir"}>
                {playing ? <Pause /> : <Play />}
              </Button>
              <span className="w-[5.5rem] shrink-0 text-xs tabular-nums text-muted-foreground text-tech">
                {fmtS(t)} / {fmtS(total)}
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(0.1, total)}
                step={0.05}
                value={Math.min(t, total)}
                onChange={(e) => (setPlaying(false), seek(Number(e.target.value)))}
                disabled={!ready}
                aria-label="Posição na linha do tempo"
                className="min-w-0 flex-1 accent-[var(--color-primary)]"
              />
            </div>
            {ready && (
              <div className="grid gap-1 px-1 text-xs text-muted-foreground" aria-label="Trechos usados">
                {SLOTS.map((s) => {
                  const len = clipLength(cfg[s], durations[s]);
                  const shown = Math.min(1, len / Math.max(0.1, total));
                  return (
                    <div key={s} className="flex items-center gap-2">
                      <span className="w-14 capitalize">{NAME[s]}</span>
                      <span className="relative h-1.5 flex-1 overflow-hidden rounded bg-muted">
                        <span className={`absolute inset-y-0 left-0 rounded ${s === cfg.main ? "bg-primary" : "bg-primary/50"}`} style={{ width: `${(cfg.duration === "loop_other" && s !== cfg.main ? 1 : shown) * 100}%` }} />
                      </span>
                      <span className="shrink-0 whitespace-nowrap text-right text-tech">
                        {fmtS(cfg[s].startS)}–{fmtS(cfg[s].startS + len)}
                        {s === cfg.main ? " · principal" : cfg.duration === "loop_other" ? " · repete" : len < total ? " · congela" : ""}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Painel lateral: abas fixas, conteúdo com rolagem própria e geração sempre visível no rodapé */}
        <aside aria-label="Ajustes" className="relative flex min-h-0 flex-col border-t md:border-l md:border-t-0">
          <ResizeHandle
            label="Largura do painel de ajustes"
            value={panelW}
            {...panelLimits}
            onChange={resizePanel}
            grow="left"
            className="absolute -left-1.5 top-0 hidden h-full md:block"
          />
          <div className="shrink-0 px-3 pt-3 md:px-4">
            {!props.canEdit && <p className="mb-2 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">Você tem acesso de leitura: pode ver, mas não editar.</p>}
            <EditorTabs
              idPrefix="sp"
              label="Ajustes da tela dividida"
              value={tab}
              onChange={setTab}
              tabs={[
                { key: "fontes", label: "Fontes" },
                { key: "enquadramento", label: "Enquadramento" },
                { key: "cor", label: "Cor" },
                { key: "trechos", label: "Trechos" },
                { key: "audio", label: "Áudio", badge: silent ? <VolumeX className="size-3.5 text-warning" aria-label="áudio silenciado" /> : undefined },
                { key: "legendas", label: "Legendas" },
              ]}
            />
          </div>
          <div className="scrollbar-rf min-h-0 flex-1 px-3 md:overflow-y-auto md:overscroll-contain md:px-4">
            <EditorTabPanel idPrefix="sp" tab="fontes" current={tab} className="gap-0">
              <PanelSection
                title="Vídeos"
                action={
                  <Button type="button" size="sm" variant="outline" onClick={swap} disabled={!edit}>
                    <ArrowUpDown /> Trocar posição
                  </Button>
                }
              >
                {SLOTS.map((s) => (
                  <div key={s} className="grid gap-2" data-testid={`split-source-${s}`}>
                    <h3 className="text-sm font-medium">Vídeo {NAME[s]}</h3>
                    {src[s] && (
                      <div className="flex items-center gap-3 rounded-lg border bg-muted/40 p-2">
                        {/* Miniatura real: o primeiro quadro do próprio vídeo carregado */}
                        <video src={`${src[s]!.url}#t=0.1`} muted playsInline preload="metadata" className="h-12 w-20 shrink-0 rounded object-cover bg-black" aria-hidden tabIndex={-1} />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{src[s]!.name}</p>
                          <p className="text-xs text-muted-foreground text-tech">
                            {fmtS(src[s]!.info.durationS)} · {src[s]!.info.width}×{src[s]!.info.height} · {src[s]!.info.hasAudio ? `áudio ${src[s]!.info.audioCodec ?? ""}` : "sem áudio"}
                          </p>
                        </div>
                      </div>
                    )}
                    <div className="flex gap-2">
                      <Label htmlFor={`src-${s}`} className="sr-only">
                        Vídeo {NAME[s]} da Biblioteca
                      </Label>
                      <NativeSelect
                        id={`src-${s}`}
                        className="min-w-0 flex-1"
                        value={ids[s] ?? ""}
                        disabled={!edit || Boolean(loading[s])}
                        onChange={(e) => {
                          const v = e.target.value || null;
                          setIds((x) => ({ ...x, [s]: v }));
                          void loadFromLibrary(s, v);
                        }}
                      >
                        <option value="">{src[s] ? "Trocar pela Biblioteca…" : "Escolher da Biblioteca…"}</option>
                        {library.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                            {m.durationS ? ` · ${fmtS(m.durationS)}` : ""}
                            {m.size ? ` · ${m.size}` : ""}
                          </option>
                        ))}
                      </NativeSelect>
                      <label className={`inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm hover:bg-accent has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring ${!edit ? "pointer-events-none opacity-60" : ""}`}>
                        <Upload className="size-4" aria-hidden /> Enviar
                        <input
                          type="file"
                          accept="video/mp4,video/quicktime"
                          className="sr-only"
                          aria-label={`Enviar vídeo ${NAME[s]}`}
                          disabled={!edit}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (f) void uploadFor(s, f);
                          }}
                        />
                      </label>
                    </div>
                    <p className="text-xs text-muted-foreground" aria-live="polite">
                      {loading[s] ? (
                        <span className="inline-flex items-center gap-1">
                          <Loader2 className="size-3 animate-spin" aria-hidden /> {loading[s]}
                        </span>
                      ) : (
                        "MP4 ou MOV até 50 MB. Use só vídeos seus ou que você tem autorização para usar."
                      )}
                    </p>
                    {slotError[s] && <p className="text-xs text-destructive" role="alert">{slotError[s]}</p>}
                  </div>
                ))}
              </PanelSection>
              <PanelSection title="Divisão">
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Proporção da divisão">
                  {SPLIT_RATIOS.map((r) => (
                    <label key={r} className={radio}>
                      <input type="radio" name="ratio" className="sr-only" checked={cfg.ratio === r} onChange={() => setCfg((c) => ({ ...c, ratio: r }))} disabled={!edit} />
                      {r} <span className="text-xs text-muted-foreground">({splitRects(r).top.h}/{splitRects(r).bottom.h} px)</span>
                    </label>
                  ))}
                </div>
              </PanelSection>
            </EditorTabPanel>

            <EditorTabPanel idPrefix="sp" tab="enquadramento" current={tab} className="gap-0">
              {SLOTS.map((s) => (
                <PanelSection key={s}>
                  <fieldset className="grid gap-2" disabled={!edit || !src[s]}>
                    <div className="flex items-center justify-between">
                      <legend className="text-sm font-semibold">Enquadramento {NAME[s]}</legend>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setClip(s, { zoom: 1, offsetX: 0, offsetY: 0 })}>
                        <RotateCcw /> Centralizar
                      </Button>
                    </div>
                    {(
                      [
                        ["zoom", "Zoom", 1, 3, 0.05, (v: number) => `${Math.round(v * 100)}%`],
                        ["offsetX", "Horizontal", -1, 1, 0.02, (v: number) => (v === 0 ? "centro" : v < 0 ? "esquerda" : "direita")],
                        ["offsetY", "Vertical", -1, 1, 0.02, (v: number) => (v === 0 ? "centro" : v < 0 ? "acima" : "abaixo")],
                      ] as const
                    ).map(([k, label, min, max, step, show]) => (
                      <label key={k} className="grid grid-cols-[6rem_minmax(0,1fr)_4.5rem] items-center gap-2 text-sm">
                        <span className="text-muted-foreground">{label}</span>
                        <input type="range" min={min} max={max} step={step} value={cfg[s][k]} onChange={(e) => setClip(s, { [k]: Number(e.target.value) })} className="accent-[var(--color-primary)]" />
                        <span className="text-right text-xs tabular-nums text-muted-foreground">{show(cfg[s][k])}</span>
                      </label>
                    ))}
                  </fieldset>
                </PanelSection>
              ))}
            </EditorTabPanel>

            <EditorTabPanel idPrefix="sp" tab="trechos" current={tab} className="gap-0">
              {SLOTS.map((s) => (
                <PanelSection key={s}>
                  <fieldset className="grid gap-2" disabled={!edit || !src[s]}>
                    <legend className="text-sm font-semibold">Trecho {NAME[s]}</legend>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="grid gap-1 text-xs text-muted-foreground">
                        Início (s)
                        <Input inputMode="decimal" value={String(cfg[s].startS)} onChange={(e) => setClip(s, { startS: Math.max(0, num(e.target.value, 0)) })} />
                      </label>
                      <label className="grid gap-1 text-xs text-muted-foreground">
                        Fim (s) — vazio = até o final
                        <Input inputMode="decimal" value={cfg[s].endS === null ? "" : String(cfg[s].endS)} onChange={(e) => setClip(s, { endS: e.target.value.trim() === "" ? null : num(e.target.value, 0) })} />
                      </label>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" size="sm" variant="outline" onClick={() => setClip(s, { startS: Math.round(currentSourceTime(s) * 10) / 10 })}>
                        Início = posição atual
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => setClip(s, { endS: Math.round(currentSourceTime(s) * 10) / 10 })}>
                        Fim = posição atual
                      </Button>
                    </div>
                  </fieldset>
                </PanelSection>
              ))}
              <PanelSection title="Duração">
                <fieldset className="grid gap-2" disabled={!edit}>
                  <legend className="text-sm text-muted-foreground">Vídeo principal (define a duração)</legend>
                  <div className="flex flex-wrap gap-2">
                    {SLOTS.map((s) => (
                      <label key={s} className={radio}>
                        <input type="radio" name="main" className="sr-only" checked={cfg.main === s} onChange={() => setCfg((c) => ({ ...c, main: s }))} />
                        <span className="capitalize">{NAME[s]}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <fieldset className="grid gap-2" disabled={!edit}>
                  <legend className="text-sm text-muted-foreground">Quando o outro vídeo for mais curto</legend>
                  {(
                    [
                      ["main", "Encerrar com o principal (o outro para no último quadro)"],
                      ["loop_other", "Repetir o outro vídeo até o principal acabar"],
                      ["shortest", "Encerrar quando o mais curto acabar"],
                    ] as [DurationMode, string][]
                  ).map(([k, label]) => (
                    <label key={k} className="flex items-center gap-2 text-sm">
                      <input type="radio" name="duration" checked={cfg.duration === k} onChange={() => setCfg((c) => ({ ...c, duration: k }))} />
                      {label}
                    </label>
                  ))}
                  {ready && <p className="text-xs text-muted-foreground">Duração final: {fmtS(total)}</p>}
                </fieldset>
              </PanelSection>
            </EditorTabPanel>

            <EditorTabPanel idPrefix="sp" tab="audio" current={tab} className="gap-0">
              <PanelSection title="Áudio">
                {silent && (
                  <p className="flex items-start gap-1.5 rounded-lg bg-warning/10 px-2.5 py-2 text-xs text-warning" data-testid="split-audio-silent">
                    <VolumeX className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {silent.message}
                  </p>
                )}
                <fieldset className="grid gap-2" disabled={!edit}>
                  <legend className="sr-only">Origem do áudio</legend>
                  {(
                    [
                      ["top", "Só o áudio do vídeo superior"],
                      ["bottom", "Só o áudio do vídeo inferior"],
                      ["mix", "Misturar os dois"],
                      ["mute", "Silenciar ambos"],
                    ] as [AudioMode, string][]
                  ).map(([k, label]) => (
                    <label key={k} className="flex items-center gap-2 text-sm">
                      <input type="radio" name="audio" checked={cfg.audio.mode === k} onChange={() => setCfg((c) => ({ ...c, audio: { ...c.audio, mode: k } }))} />
                      {label}
                    </label>
                  ))}
                </fieldset>
                {cfg.audio.mode !== "mute" &&
                  SLOTS.filter((s) => cfg.audio.mode === "mix" || cfg.audio.mode === s).map((s) => {
                    const key = s === "top" ? "topVolume" : "bottomVolume";
                    return (
                      <label key={s} className="grid grid-cols-[6rem_minmax(0,1fr)_3.5rem] items-center gap-2 text-sm">
                        <span className="capitalize text-muted-foreground">Volume {NAME[s]}</span>
                        <input type="range" min={0} max={2} step={0.05} value={cfg.audio[key]} disabled={!edit} onChange={(e) => setCfg((c) => ({ ...c, audio: { ...c.audio, [key]: Number(e.target.value) } }))} className="accent-[var(--color-primary)]" />
                        <span className="text-right text-xs tabular-nums text-muted-foreground">{Math.round(cfg.audio[key] * 100)}%</span>
                      </label>
                    );
                  })}
                <p className="text-xs text-muted-foreground">
                  Um só áudio em 100% é copiado sem perda. Mistura ou volume diferente de 100% recodifica o áudio (AAC). Volumes acima de 100% só se aplicam no arquivo final. Música de fundo: em breve.
                </p>
              </PanelSection>
            </EditorTabPanel>

            <EditorTabPanel idPrefix="sp" tab="cor" current={tab} className="gap-0">
              <PanelSection title="Filtros e ajustes">
                <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg bg-muted/40 p-1" role="tablist" aria-label="Metade">
                  {SLOTS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      role="tab"
                      aria-selected={colorSlot === s}
                      onClick={() => setColorSlot(s)}
                      className={`rounded-md px-2 py-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${colorSlot === s ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                    >
                      Vídeo {NAME[s]}
                    </button>
                  ))}
                </div>
                <LookPanel
                  value={cfg[colorSlot].color}
                  disabled={!edit}
                  onChange={(next) => setCfg((c) => normalizeSplit({ ...c, [colorSlot]: { ...c[colorSlot], color: next ?? undefined } }))}
                  source={() => lastFrame.current[colorSlot] ?? null}
                  sourceKey={`${colorSlot}:${src[colorSlot]?.mediaId ?? ""}`}
                  compare={compare}
                  onCompare={setCompare}
                  scope={{ label: "Aplicar às duas metades", onApplyAll: () => setCfg((c) => normalizeSplit({ ...c, top: { ...c.top, color: c[colorSlot].color }, bottom: { ...c.bottom, color: c[colorSlot].color } })) }}
                  note={`Aplicado ao vídeo ${NAME[colorSlot]} inteiro. A prévia usa o mesmo cálculo do arquivo exportado; os vídeos originais não são alterados.`}
                />
              </PanelSection>
            </EditorTabPanel>
            <EditorTabPanel idPrefix="sp" tab="legendas" current={tab} className="gap-0">
              <PanelSection title="Legendas automáticas">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    data-testid="split-captions-on"
                    checked={Boolean(cap?.on)}
                    disabled={!edit}
                    onChange={(e) => setCfg((c) => ({ ...c, captions: e.target.checked ? { ...(c.captions ?? defaultSplitCaptions(c)), on: true } : c.captions ? { ...c.captions, on: false } : null }))}
                  />
                  Mostrar legendas no vídeo
                </label>
                {cap?.on && (
                  <>
                    <fieldset className="grid gap-1.5" disabled={!edit}>
                      <legend className="mb-1 text-xs text-muted-foreground">Fala de qual vídeo</legend>
                      {SLOTS.map((s) => (
                        <label key={s} className="flex items-center gap-2 text-sm">
                          <input type="radio" name="cap-source" checked={cap.source === s} onChange={() => setCap({ source: s })} />
                          Vídeo {NAME[s]}
                        </label>
                      ))}
                    </fieldset>
                    <label className="grid gap-1 text-xs text-muted-foreground">
                      Idioma falado
                      <NativeSelect value={cap.language} disabled={!edit} onChange={(e) => setCap({ language: TRANSCRIBE_LANGUAGES.find((l) => l === e.target.value) ?? "pt" })}>
                        {TRANSCRIBE_LANGUAGES.map((l) => (
                          <option key={l} value={l}>
                            {LANG_LABEL[l]}
                          </option>
                        ))}
                      </NativeSelect>
                    </label>
                    <p className="text-xs text-muted-foreground" data-testid="split-captions-status" aria-live="polite">
                      {!capMedia
                        ? `Escolha o vídeo ${NAME[cap.source]} na aba Fontes.`
                        : capCues === undefined
                          ? "Procurando transcrição salva…"
                          : capCues
                            ? `Transcrição salva: ${capCues.length} trechos — sem consumo de cota.`
                            : "Este vídeo ainda não tem transcrição salva neste idioma."}
                    </p>
                    {capMedia && capCues === null && (
                      <>
                        <Button type="button" size="sm" onClick={() => void transcribeCaptions()} disabled={!edit || !src[cap.source] || Boolean(capBusy)}>
                          {capBusy ? <Loader2 className="animate-spin" /> : null} Transcrever áudio do vídeo {NAME[cap.source]}
                        </Button>
                        <p className="text-[11px] text-muted-foreground">
                          Consome até {src[cap.source] ? fmtS(src[cap.source]!.info.durationS) : "—"} da cota de transcrição; depois fica salva para reutilizar.
                        </p>
                      </>
                    )}
                    {capBusy && <p className="text-xs text-muted-foreground">{capBusy}</p>}
                    {capError && <p className="text-xs text-destructive" role="alert">{capError}</p>}
                    <label className="grid gap-1 text-xs text-muted-foreground">
                      Estilo
                      <NativeSelect value={cap.style.preset} disabled={!edit} onChange={(e) => { const p = CAPTION_PRESET_IDS.find((x) => x === e.target.value) ?? "bold"; setCap({ style: { ...CAPTION_PRESETS[p], y: cap.style.y } }); }}>
                        {CAPTION_PRESET_IDS.map((p) => (
                          <option key={p} value={p}>
                            {CAPTION_PRESET_LABEL[p]}
                          </option>
                        ))}
                      </NativeSelect>
                    </label>
                    <div className="grid gap-1 text-xs text-muted-foreground">
                      Fonte
                      <FontPicker label="Fonte da legenda" value={cap.style.font} disabled={!edit} onChange={(font) => setCap({ style: normalizeCaptionStyle({ ...cap.style, font }) })} />
                    </div>
                    <label className="grid grid-cols-[6rem_minmax(0,1fr)_3.5rem] items-center gap-2 text-sm">
                      <span className="text-muted-foreground">Posição</span>
                      <input type="range" min={0.1} max={0.92} step={0.01} value={cap.style.y} disabled={!edit} aria-label="Posição vertical da legenda" onChange={(e) => setCap({ style: { ...cap.style, y: Number(e.target.value) } })} />
                      <span className="text-right text-xs tabular-nums text-muted-foreground">{Math.round(cap.style.y * 100)}%</span>
                    </label>
                    <Button type="button" size="sm" variant="outline" disabled={!edit} onClick={() => setCap({ style: { ...cap.style, y: splitDividerY(cfg.ratio) } })}>
                      Centralizar na divisa
                    </Button>
                    <p className="text-[11px] text-muted-foreground">As legendas aparecem na prévia e são gravadas no vídeo final, no mesmo tempo.</p>
                  </>
                )}
              </PanelSection>
            </EditorTabPanel>
          </div>

          {/* Gerar vídeo final: sempre visível (rodapé do painel), com pendências compactas */}
          {sheet && <div className="fixed inset-0 z-40 bg-black/60" aria-hidden onClick={() => setExportOpen(false)} />}
          <section
            id="gerar"
            aria-labelledby="gerar-title"
            role={sheet ? "dialog" : undefined}
            aria-modal={sheet ? true : undefined}
            className={`scrollbar-rf grid shrink-0 gap-2 border-t bg-background px-3 py-3 md:max-h-[45%] md:overflow-y-auto md:px-4 ${
              exportOpen ? "max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-50 max-md:max-h-[85dvh] max-md:overflow-y-auto max-md:rounded-t-2xl max-md:border max-md:pb-[max(1rem,env(safe-area-inset-bottom))] max-md:shadow-2xl" : "max-md:hidden"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 id="gerar-title" className="text-sm font-semibold">
                Gerar vídeo final
              </h2>
              {sheet && (
                <Button type="button" size="icon-sm" variant="ghost" onClick={() => setExportOpen(false)} aria-label="Fechar exportação">
                  <X />
                </Button>
              )}
            </div>
            {issues.length > 0 && (
              <ul className="grid gap-0.5 text-xs" aria-label="Pendências">
                {issues.map((i) => (
                  <li key={i.code} className={i.blocking ? "text-destructive" : "text-warning"}>
                    {i.blocking ? "• " : "Aviso: "}
                    {i.message}
                  </li>
                ))}
              </ul>
            )}
            <label className="flex items-start gap-2 text-xs">
              <input type="checkbox" className="mt-0.5" checked={rights} onChange={(e) => setRights(e.target.checked)} disabled={!edit} />
              Confirmo que os dois vídeos são meus ou que tenho autorização para usá-los e publicá-los.
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" data-split-generate onClick={generate} disabled={!edit || !ready || blocking.length > 0 || !rights || alreadyExported}>
                {busy ? <Loader2 className="animate-spin" /> : null} Gerar vídeo final
              </Button>
              {render.phase === "rendering" && (
                <Button type="button" size="sm" variant="ghost" onClick={() => abortRef.current?.abort()}>
                  Cancelar
                </Button>
              )}
              {render.url && (
                <Button asChild size="sm" variant="outline">
                  <a href={render.url} download={`${(title || "tela-dividida").replace(/[\\/:*?"<>|]+/g, " ").trim()}.mp4`}>
                    <Download /> Baixar MP4
                  </a>
                </Button>
              )}
            </div>
            {busy && (
              <div className="grid gap-1" aria-live="polite">
                <div className="h-1.5 overflow-hidden rounded bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Progresso da renderização">
                  <div className="h-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
                </div>
                <p className="text-xs text-muted-foreground">
                  {render.phase === "rendering" ? `Renderizando no seu navegador… ${pct}%. Mantenha esta aba aberta.` : "Enviando para a Biblioteca…"}
                </p>
              </div>
            )}
            {alreadyExported && !busy && (
              <p className="text-xs text-muted-foreground" data-testid="split-already-exported">
                Este vídeo já foi exportado com a configuração atual. Altere algo para gerar uma nova versão.{" "}
                <Link href={`/w/${props.slug}/library`} className="underline">
                  Abrir Biblioteca
                </Link>
              </p>
            )}
            {render.phase === "error" && (
              <p role="alert" className="text-xs text-destructive">
                {render.message}
              </p>
            )}
            {render.phase === "done" && (
              <p role="status" className="text-xs text-success">
                Vídeo gerado e salvo na Biblioteca como uma mídia nova (os vídeos de origem não foram alterados). Ele fica pronto para agendar depois da verificação automática.{" "}
                <Link href={`/w/${props.slug}/library`} className="underline">
                  Abrir Biblioteca
                </Link>
              </p>
            )}
            {render.url && <video src={render.url} controls playsInline className="max-h-48 justify-self-start rounded-lg border bg-black" aria-label="Vídeo final gerado" />}
            {render.phase === "idle" && interrupted && <p className="text-xs text-muted-foreground">A exportação anterior foi interrompida. Gere o vídeo novamente para retomar.</p>}
            {render.phase === "idle" && props.rendered && (
              <p className="text-xs text-muted-foreground">
                Último vídeo gerado: {props.rendered.status === "ready" ? "pronto na Biblioteca" : props.rendered.status === "failed" ? "recusado na verificação" : "em verificação"}.
                {props.project.renderStatus === "draft" ? " A configuração mudou desde então; gere de novo para atualizar." : ""}
              </p>
            )}
            {props.project.renderError && render.phase === "idle" && props.project.renderStatus === "error" && <p className="text-xs text-destructive">Última tentativa: {props.project.renderError}</p>}
          </section>
        </aside>
      </div>
    </div>
  );
}
