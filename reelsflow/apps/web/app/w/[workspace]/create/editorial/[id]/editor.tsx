"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorTabPanel, EditorTabs } from "@/components/ui/editor-tabs";
import {
  AlertCircle,
  ArrowLeft,
  CalendarPlus,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  ImageIcon,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  Save,
  Scan,
  Sparkles,
  Trash2,
  TriangleAlert,
  Upload,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  CARD_FORMATS,
  CARD_FORMAT_KEYS,
  DEFAULT_CARD_STYLE,
  usesReelsLayout,
  HEADLINE_MAX_CHARS,
  cardPublishRestrictions,
  headlineLength,
  normalizeUsername,
  type CardContent,
  type CardFit,
  type CardFormat,
  type CardLayout,
  type CardMediaKind,
  type CardStyle,
  type FocalPoint,
} from "@reelsflow/domain";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input, NativeSelect } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import type { CardRenderStatus, EditorialCardRow } from "@/lib/database.types";
import type { Drawable } from "@/lib/editorial/draw";
import { CardRenderError, renderCardImage, renderCardVideo, type CardRenderInput } from "@/lib/editorial/export";
import { ensureCardFonts } from "@/lib/editorial/fonts";
import { renderPreview } from "@/lib/editorial/preview";
import { uploadFinalRender, waitForRenderVerdict } from "@/lib/editorial/publish-render";
import { copySource, fetchSource, sourceAccept, sourceHint, uploadSource, validateSource, type LoadedSource, type SourceKind } from "@/lib/editorial/sources";
import { deleteCardAction, duplicateCardAction } from "../../actions";
import { useConfirm } from "@/components/ui/confirm";

type Account = { id: string; display_name: string; username: string | null; platform: string; provider: "native" | "zernio" };
/** `copyFrom`: caminho de um vídeo da Biblioteca — ao salvar, o arquivo é copiado no armazenamento, não reenviado. */
type Slot = { src: LoadedSource | null; path: string | null; dirty: boolean; copyFrom?: string };
export type LibraryVideo = { id: string; name: string; storage_path: string; duration_ms: number | null; size_bytes: number };
type Style = CardStyle & { watermark: CardStyle["watermark"] & { logoPath?: string | null } };

const STATUS: Record<CardRenderStatus, { label: string; variant: "secondary" | "warning" | "success" | "outline" }> = {
  draft: { label: "Rascunho", variant: "secondary" },
  rendering: { label: "Renderizando", variant: "warning" },
  processing: { label: "Verificando o arquivo final", variant: "warning" },
  ready: { label: "Pronto para agendar", variant: "success" },
  error: { label: "Erro de render", variant: "outline" },
};
const KIND_LABEL: Record<CardMediaKind, string> = { image: "Foto", image_pair: "Duas imagens lado a lado", video: "Vídeo" };
const KIND_SHORT: Record<CardMediaKind, string> = { image: "Foto", image_pair: "2 imagens", video: "Vídeo" };
const FORMAT_LABEL: Record<CardFormat, string> = { feed: "Feed 4:5", square: "Quadrado 1:1", vertical: "Vertical 9:16" };
const emptySlot = (): Slot => ({ src: null, path: null, dirty: false });

/** Painel de propriedades: largura ajustável (px), lembrada só neste navegador. */
const PANEL_MIN = 300;
const PANEL_MAX = 520;
const PANEL_DEFAULT = 360;
const PANEL_KEY = "zellon:card-editorial:panel-width";
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2;
const ZOOM_BTN = "grid size-8 place-items-center text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const SEG =
  "relative flex cursor-pointer items-center justify-center rounded-md px-2 py-1.5 text-center text-xs font-medium text-muted-foreground transition-colors hover:text-foreground has-[:checked]:bg-card has-[:checked]:text-foreground has-[:checked]:shadow-xs has-[:disabled]:cursor-not-allowed has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring";
/** Bloqueios de campo obrigatório → rótulo curto da pendência e campo a focar. */
const REQUIRED: Record<string, { label: string; field: string }> = {
  page_name_required: { label: "nome da página", field: "ec-name" },
  username_required: { label: "@usuário", field: "ec-user" },
  headline_required: { label: "manchete", field: "ec-headline" },
};
const fieldFor = (code: string) => (code.startsWith("page_name") ? "ec-name" : code.startsWith("username") ? "ec-user" : code === "headline_overflow" ? "ec-scale" : "ec-headline");
const joinPt = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} e ${xs.at(-1)}`);

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function EditorialEditor(props: {
  slug: string;
  workspaceId: string;
  canEdit: boolean;
  card: EditorialCardRow;
  sourceUrls: { avatar: string | null; media: (string | null)[]; logo: string | null };
  /** Vídeos prontos da Biblioteca (sem os arquivos gerados por cards). */
  libraryVideos?: LibraryVideo[];
  /** Vídeo da Biblioteca a carregar automaticamente (vindo da Publicação rápida). */
  initialLibraryVideoId?: string;
  accounts: Account[];
  renderedUrl: string | null;
}) {
  const supabase = useMemo(() => createClient(), []);
  const c = props.card;
  const [title, setTitle] = useState(c.title);
  const [tab, setTab] = useState<"conteudo" | "estilo" | "exportacao">("conteudo");
  const ask = useConfirm();
  const deleteConfirmed = useRef(false);
  const [pageName, setPageName] = useState(c.page_name);
  const [username, setUsername] = useState(c.username);
  const [headline, setHeadline] = useState(c.headline);
  const [caption, setCaption] = useState(c.caption ?? "");
  const [format, setFormat] = useState<CardFormat>(c.format);
  const [mediaKind, setMediaKind] = useState<CardMediaKind>(c.media_kind);
  const [fit, setFit] = useState<CardFit>(c.fit);
  const [focal, setFocal] = useState<FocalPoint[]>(() => {
    const f = Array.isArray(c.focal) ? (c.focal as FocalPoint[]) : [];
    return [f[0] ?? { x: 0.5, y: 0.5 }, f[1] ?? { x: 0.5, y: 0.5 }];
  });
  const [style, setStyle] = useState<Style>(() => {
    const s = (c.style ?? {}) as Partial<Style>;
    return { ...DEFAULT_CARD_STYLE, ...s, watermark: { ...DEFAULT_CARD_STYLE.watermark, ...(s.watermark ?? {}) } } as Style;
  });
  const [accountId, setAccountId] = useState<string>(c.social_account_id ?? "");
  const [avatar, setAvatar] = useState<Slot>(emptySlot);
  const [media, setMedia] = useState<[Slot, Slot]>([emptySlot(), emptySlot()]);
  const [logo, setLogo] = useState<Slot>(emptySlot);
  const [status, setStatus] = useState<CardRenderStatus>(c.render_status);
  const [renderError, setRenderError] = useState<string | null>(c.render_error);
  const [renderedMediaId, setRenderedMediaId] = useState<string | null>(c.rendered_media_id);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [layout, setLayout] = useState<CardLayout | null>(null);
  const [showSafe, setShowSafe] = useState(false);
  const [lastRender, setLastRender] = useState<{ blob: Blob; name: string } | null>(null);
  const [loadingSources, setLoadingSources] = useState(true);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [time, setTime] = useState({ t: 0, d: 0 });
  const touch = () => setDirty(true);

  // Carrega as origens já salvas (URLs assinadas de curta duração → Blob, sem contaminar o canvas).
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await ensureCardFonts();
        const load = async (kind: SourceKind, url: string | null, path: string | null): Promise<Slot> =>
          url ? { src: await fetchSource(kind, url).catch(() => null), path, dirty: false } : emptySlot();
        const [a, m0, m1, l] = await Promise.all([
          load("avatar", props.sourceUrls.avatar, c.avatar_path),
          load(c.media_kind === "video" ? "video" : "image", props.sourceUrls.media[0] ?? null, c.media_paths[0] ?? null),
          load("image", props.sourceUrls.media[1] ?? null, c.media_paths[1] ?? null),
          load("logo", props.sourceUrls.logo, ((c.style ?? {}) as Style).watermark?.logoPath ?? null),
        ]);
        if (!alive) return;
        // Nunca sobrescrever um arquivo que o usuário escolheu enquanto o carregamento acontecia.
        const keep = (cur: Slot, loaded: Slot) => (cur.dirty || cur.src ? cur : loaded);
        setAvatar((cur) => keep(cur, a));
        setMedia((cur) => [keep(cur[0], m0), keep(cur[1], m1)]);
        setLogo((cur) => keep(cur, l));
      } finally {
        if (alive) setLoadingSources(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Vídeo de origem → elemento <video> (prévia com controles; o arquivo final usa o vídeo inteiro).
  const videoBlob = mediaKind === "video" && media[0].src?.kind === "video" ? media[0].src.blob : null;
  const videoUrl = useMemo(() => (videoBlob ? URL.createObjectURL(videoBlob) : null), [videoBlob]);
  useEffect(() => () => void (videoUrl && URL.revokeObjectURL(videoUrl)), [videoUrl]);

  const reelsLayout = usesReelsLayout({ format, templateVersion: c.template_version });
  const content: CardContent = useMemo(
    () => ({ format, pageName, username: normalizeUsername(username), headline, mediaKind, fit, templateVersion: c.template_version }),
    [format, pageName, username, headline, mediaKind, fit, c.template_version],
  );

  const renderInput = useCallback(
    (videoFrame?: Drawable | null): CardRenderInput => ({
      content,
      style,
      focal,
      avatar: avatar.src?.drawable ?? null,
      media: mediaKind === "video" ? [videoFrame ?? null] : mediaKind === "image_pair" ? [media[0].src?.drawable ?? null, media[1].src?.drawable ?? null] : [media[0].src?.drawable ?? null],
      logo: logo.src?.drawable ?? null,
    }),
    [content, style, focal, avatar, media, logo, mediaKind],
  );

  const videoDrawable = useCallback((): Drawable | null => {
    const v = videoRef.current;
    if (!v || !v.videoWidth || v.readyState < 2) return null;
    return { width: v.videoWidth, height: v.videoHeight, draw: (ctx, sx, sy, sw, sh, dx, dy, dw, dh) => ctx.drawImage(v, sx, sy, sw, sh, dx, dy, dw, dh) };
  }, []);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setLayout(renderPreview(canvas, renderInput(mediaKind === "video" ? videoDrawable() : null), { showSafeArea: showSafe }));
  }, [renderInput, mediaKind, videoDrawable, showSafe]);

  useEffect(() => {
    let raf = 0;
    ensureCardFonts().then(() => (raf = requestAnimationFrame(draw)));
    return () => cancelAnimationFrame(raf);
  }, [draw]);

  // Enquanto o vídeo toca, redesenha a cada quadro. O desenho mais recente fica num ref: editar
  // texto/foto durante a reprodução atualiza o próximo quadro SEM reiniciar nem pausar o vídeo.
  const drawRef = useRef(draw);
  useEffect(() => {
    drawRef.current = draw;
  }, [draw]);
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    let raf = 0;
    const loop = () => {
      drawRef.current();
      setTime({ t: v.currentTime, d: v.duration || 0 });
      if (!v.paused && !v.ended) raf = requestAnimationFrame(loop);
    };
    const onPlay = () => {
      setPlaying(true);
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(loop);
    };
    const onStop = () => {
      setPlaying(false);
      drawRef.current();
    };
    const onSeek = () => {
      drawRef.current();
      setTime({ t: v.currentTime, d: v.duration || 0 });
    };
    v.addEventListener("play", onPlay);
    v.addEventListener("pause", onStop);
    v.addEventListener("ended", onStop);
    v.addEventListener("seeked", onSeek);
    v.addEventListener("loadeddata", onSeek);
    if (!v.paused && !v.ended) onPlay();
    return () => {
      cancelAnimationFrame(raf);
      v.removeEventListener("play", onPlay);
      v.removeEventListener("pause", onStop);
      v.removeEventListener("ended", onStop);
      v.removeEventListener("seeked", onSeek);
      v.removeEventListener("loadeddata", onSeek);
    };
  }, [videoUrl]);

  // Celular: prévia compacta (padrão), expandida ou recolhida. Ao digitar num campo de texto, recolhe
  // para o teclado virtual não esconder o campo; ao sair do campo, volta ao modo anterior.
  const [previewMode, setPreviewMode] = useState<"compact" | "expanded" | "collapsed">("compact");
  const modeBeforeTyping = useRef<"compact" | "expanded" | "collapsed" | null>(null);
  const isSmall = () => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
  const isTextField = (el: EventTarget | null) =>
    el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && ["text", "search", "url", "email", ""].includes(el.type));
  const onFormFocus = (e: React.FocusEvent) => {
    // Teclado (tablet/desktop): o campo focado fica INTEIRO dentro do painel (o navegador só garante o cursor).
    const t = e.target as HTMLElement;
    if (!isSmall() && t.matches(":focus-visible")) {
      const el = t.classList.contains("sr-only") ? (t.parentElement ?? t) : t;
      el.scrollIntoView({ block: "nearest" });
    }
    if (!isSmall() || !isTextField(e.target) || previewMode === "collapsed") return;
    modeBeforeTyping.current = previewMode;
    setPreviewMode("collapsed");
  };
  const onFormBlur = (e: React.FocusEvent) => {
    if (!isSmall() || !isTextField(e.target) || isTextField(e.relatedTarget)) return;
    if (modeBeforeTyping.current) setPreviewMode(modeBeforeTyping.current);
    modeBeforeTyping.current = null;
  };

  const pick = async (kind: SourceKind, file: File | undefined, set: (s: Slot) => void) => {
    if (!file) return;
    setNotice(null);
    try {
      set({ src: await validateSource(kind, file), path: null, dirty: true });
      touch();
    } catch (e) {
      setNotice({ ok: false, text: e instanceof CardRenderError ? e.message : "Não foi possível ler o arquivo." });
    }
  };

  /** Vídeo escolhido na Biblioteca: baixa para a prévia/render; ao salvar, copia no armazenamento. */
  const pickFromLibrary = async (id: string) => {
    const v = props.libraryVideos?.find((x) => x.id === id);
    if (!v) return;
    setNotice(null);
    setBusy("Carregando o vídeo da Biblioteca…");
    try {
      const { data } = await supabase.storage.from("media").createSignedUrl(v.storage_path, 600);
      if (!data?.signedUrl) throw new CardRenderError("fetch", "Não foi possível abrir este vídeo da Biblioteca.");
      const src = await fetchSource("video", data.signedUrl);
      setMedia((m) => [{ src, path: null, dirty: true, copyFrom: v.storage_path }, m[1]]);
      touch();
    } catch (e) {
      setNotice({ ok: false, text: e instanceof CardRenderError ? e.message : "Não foi possível abrir este vídeo da Biblioteca." });
    } finally {
      setBusy(null);
    }
  };

  // Vindo da Publicação rápida: carrega o vídeo escolhido uma única vez, se o card ainda não tem vídeo.
  const autoPicked = useRef(false);
  useEffect(() => {
    if (autoPicked.current || loadingSources || !props.initialLibraryVideoId || media[0].src) return;
    autoPicked.current = true;
    void pickFromLibrary(props.initialLibraryVideoId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadingSources, props.initialLibraryVideoId]);

  const blocking = layout?.blocking ?? [];
  const warnings = layout?.warnings ?? [];
  const restrictions = cardPublishRestrictions(format, mediaKind);
  const needMedia = mediaKind === "image_pair" ? [media[0], media[1]] : [media[0]];
  const mediaMissing = needMedia.some((s) => !s.src) || (mediaKind === "video" ? media[0].src?.kind !== "video" : needMedia.some((s) => s.src?.kind !== "image"));
  const exportBlockers = [...blocking.map((b) => b.message), ...(mediaMissing ? [mediaKind === "image_pair" ? "Envie as duas imagens." : mediaKind === "video" ? "Envie o vídeo." : "Envie a foto."] : [])];
  const hlCount = headlineLength(headline);

  /** Salva o rascunho: envia origens novas e grava os campos. */
  const save = async (): Promise<boolean> => {
    setBusy("Salvando rascunho…");
    setNotice(null);
    try {
      const up = async (slot: Slot, set: (s: Slot) => void): Promise<string | null> => {
        if (!slot.src) return null;
        if (!slot.dirty && slot.path) return slot.path;
        const path = slot.copyFrom
          ? await copySource(supabase, props.workspaceId, c.id, slot.src, slot.copyFrom)
          : await uploadSource(supabase, props.workspaceId, c.id, slot.src);
        set({ ...slot, path, dirty: false, copyFrom: undefined });
        return path;
      };
      const avatarPath = await up(avatar, setAvatar);
      const m0 = await up(media[0], (s) => setMedia((m) => [s, m[1]]));
      const m1 = mediaKind === "image_pair" ? await up(media[1], (s) => setMedia((m) => [m[0], s])) : null;
      const logoPath = style.watermark.kind === "logo" ? await up(logo, setLogo) : null;
      const nextStyle: Style = { ...style, showSafeArea: undefined, watermark: { ...style.watermark, logoPath } };
      const { error } = await supabase
        .from("editorial_cards")
        .update({
          title: title.trim() || "Card sem título",
          page_name: pageName.trim(),
          username: normalizeUsername(username),
          headline,
          caption: caption.trim() || null,
          format,
          media_kind: mediaKind,
          fit,
          style: nextStyle,
          focal,
          avatar_path: avatarPath,
          media_paths: [m0, m1].filter((p): p is string => Boolean(p)),
          media_meta: { width: media[0].src?.width ?? null, height: media[0].src?.height ?? null, durationS: media[0].src?.durationS ?? null },
          social_account_id: accountId || null,
        })
        .eq("id", c.id);
      if (error) throw new CardRenderError("save", error.message.includes("check") ? "Algum campo está fora do permitido (ex.: @ com caracteres inválidos)." : "Não foi possível salvar o rascunho.");
      const { data: fresh } = await supabase.from("editorial_cards").select("render_status").eq("id", c.id).maybeSingle();
      if (fresh) setStatus((fresh as { render_status: CardRenderStatus }).render_status);
      setDirty(false);
      setNotice({ ok: true, text: "Rascunho salvo." });
      return true;
    } catch (e) {
      setNotice({ ok: false, text: e instanceof CardRenderError ? e.message : "Não foi possível salvar o rascunho." });
      return false;
    } finally {
      setBusy(null);
    }
  };

  /** Renderiza o ARQUIVO FINAL, envia pelo pipeline de mídia e aguarda a verificação do servidor. */
  const render = async () => {
    if (exportBlockers.length) return;
    if (!(await save())) return;
    const abort = new AbortController();
    setRenderError(null);
    setProgress(0);
    try {
      await supabase.rpc("set_card_render_state", { p_card: c.id, p_state: "rendering" });
      setStatus("rendering");
      setBusy("Renderizando o arquivo final…");
      let final: { blob: Blob; mime: "image/jpeg" | "video/mp4"; thumbnail?: Blob | null };
      if (mediaKind === "video") {
        const v = videoRef.current;
        v?.pause();
        const r = await renderCardVideo(renderInput(null), media[0].src!.blob, { onProgress: (p) => setProgress(Math.round(p * 100)), signal: abort.signal });
        const frame = videoDrawable();
        final = { blob: r.blob, mime: "video/mp4", thumbnail: frame ? await renderCardImage(renderInput(frame), "image/jpeg").catch(() => null) : null };
      } else {
        final = { blob: await renderCardImage(renderInput(), "image/jpeg"), mime: "image/jpeg" };
      }
      setProgress(null);
      setLastRender({ blob: final.blob, name: `${title || "card"}.${final.mime === "video/mp4" ? "mp4" : "jpg"}` });
      const res = await uploadFinalRender(supabase, {
        workspaceId: props.workspaceId,
        cardId: c.id,
        title,
        render: final,
        onStep: (s) => setBusy(s === "hashing" ? "Verificando integridade…" : s === "uploading" ? "Enviando o arquivo final…" : "Concluindo envio…"),
      });
      setRenderedMediaId(res.mediaId);
      setStatus("processing");
      setBusy("O servidor está verificando o arquivo final…");
      const verdict = await waitForRenderVerdict(supabase, c.id);
      setStatus(verdict.status as CardRenderStatus);
      if (verdict.status === "ready") setNotice({ ok: true, text: "Arquivo final pronto. Ele já está na Biblioteca e pode ser agendado." });
      else if (verdict.status === "error") setRenderError(verdict.error ?? "O servidor recusou o arquivo final.");
      else setNotice({ ok: true, text: "O arquivo foi enviado e continua em verificação. Atualize a página em instantes." });
    } catch (e) {
      const msg = e instanceof CardRenderError ? e.message : "Falha inesperada na renderização.";
      setRenderError(msg);
      setStatus("error");
      await supabase.rpc("set_card_render_state", { p_card: c.id, p_state: "error", p_error: msg });
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const downloadFinal = async () => {
    if (lastRender) return download(lastRender.blob, lastRender.name);
    if (props.renderedUrl) {
      const res = await fetch(props.renderedUrl);
      if (res.ok) download(await res.blob(), `${title || "card"}${mediaKind === "video" ? ".mp4" : ".jpg"}`);
    }
  };
  const downloadPng = async () => {
    try {
      download(await renderCardImage(renderInput(mediaKind === "video" ? videoDrawable() : null), "image/png"), `${title || "card"}.png`);
    } catch (e) {
      setNotice({ ok: false, text: e instanceof CardRenderError ? e.message : "Não foi possível gerar o PNG." });
    }
  };

  const prefill = (id: string) => {
    setAccountId(id);
    const a = props.accounts.find((x) => x.id === id);
    if (!a) return;
    setPageName(a.display_name.replace(/^@/, ""));
    if (a.username) setUsername(a.username);
    touch();
  };

  const ready = status === "ready" && !dirty && renderedMediaId;
  const dims = CARD_FORMATS[format];
  const disabled = !props.canEdit || Boolean(busy) || loadingSources;
  const filesDisabled = !props.canEdit || loadingSources;

  // ——— Interface do workspace (só apresentação: não altera dados, validações nem o motor de render) ———
  const [panelW, setPanelW] = useState(PANEL_DEFAULT);
  useEffect(() => {
    // Lido após a hidratação (o servidor não conhece o armazenamento do navegador).
    const raf = requestAnimationFrame(() => {
      try {
        const v = Number(localStorage.getItem(PANEL_KEY));
        if (v >= PANEL_MIN && v <= PANEL_MAX) setPanelW(v);
      } catch {
        /* armazenamento indisponível: fica a largura padrão */
      }
    });
    return () => cancelAnimationFrame(raf);
  }, []);
  const resizePanel = (w: number) => {
    const v = Math.round(Math.min(PANEL_MAX, Math.max(PANEL_MIN, w)));
    setPanelW(v);
    try {
      localStorage.setItem(PANEL_KEY, String(v));
    } catch {
      /* sem persistência */
    }
  };
  const dragFrom = useRef<{ x: number; w: number } | null>(null);

  // Zoom da prévia: 100% = caber inteira no palco (medido); o canvas mantém a resolução REAL do arquivo.
  const [zoom, setZoom] = useState(1);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageBox, setStageBox] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const r = e!.contentRect;
      setStageBox((b) => (b && Math.abs(b.w - r.width) < 1 && Math.abs(b.h - r.height) < 1 ? b : { w: r.width, h: r.height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const fitScale = stageBox && stageBox.w > 40 && stageBox.h > 40 ? Math.min(stageBox.w / dims.width, stageBox.h / dims.height) : null;
  const shown = fitScale ? { width: Math.floor(dims.width * fitScale * zoom), height: Math.floor(dims.height * fitScale * zoom) } : null;
  const stepZoom = (d: number) => setZoom((z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round((z + d) * 10) / 10)));

  // Pendências compactas: os mesmos bloqueios de sempre (exportBlockers), resumidos numa linha.
  const missing = [
    ...blocking.filter((b) => REQUIRED[b.code]).map((b) => REQUIRED[b.code]!),
    ...(mediaMissing ? [{ label: "mídia", field: "ec-media-0" }] : []),
  ];
  const otherBlockers = blocking.filter((b) => !REQUIRED[b.code]);
  const pendingText = [missing.length ? `Falta ${joinPt(missing.map((m) => m.label))}.` : null, ...otherBlockers.map((b) => b.message)].filter(Boolean).join(" ");
  const firstField = missing[0]?.field ?? (otherBlockers[0] ? fieldFor(otherBlockers[0].code) : null);
  const goToField = (id: string) => {
    setTab("conteudo");
    requestAnimationFrame(() => {
      const el = document.getElementById(id);
      if (!el) return;
      el.focus({ preventScroll: true });
      (el.closest("label") ?? el).scrollIntoView({ block: "center", behavior: "smooth" });
    });
  };

  const dupForm = useRef<HTMLFormElement>(null);
  const delForm = useRef<HTMLFormElement>(null);

  const mainActions = (
    <>
      <Button type="button" variant="outline" size="xs" onClick={save} disabled={disabled} className="max-md:h-10 max-md:flex-1 max-md:text-sm">
        <Save />
        <span>
          Salvar<span className="md:max-xl:sr-only"> rascunho</span>
        </span>
      </Button>
      <Button type="button" size="xs" onClick={render} disabled={disabled || exportBlockers.length > 0} title={exportBlockers.join(" ") || undefined} className="max-md:h-10 max-md:flex-1 max-md:text-sm">
        <Sparkles />
        <span>
          Renderizar<span className="sr-only"> arquivo final</span>
        </span>
      </Button>
      {ready && (
        <Button asChild size="xs" variant="secondary" className="max-md:h-10 max-md:flex-1 max-md:text-sm">
          <Link href={`/w/${props.slug}/create/quick?media=${renderedMediaId}`}>
            <CalendarPlus /> Agendar
          </Link>
        </Button>
      )}
    </>
  );

  return (
    <div className="flex flex-col md:h-full md:min-h-0">
      {/* Barra superior: voltar, trilha, título editável, estado e ações principais */}
      <header className="flex h-12 shrink-0 items-center gap-1.5 border-b px-2 md:gap-2 md:px-3">
        <Link
          href={`/w/${props.slug}/create`}
          aria-label="Voltar para Studio"
          title="Voltar para Studio"
          className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft className="size-4" aria-hidden />
        </Link>
        <div className="flex shrink-0 items-center gap-1.5 max-xl:sr-only">
          <span className="flex items-center gap-1 text-sm text-muted-foreground">
            Studio <Sparkles className="size-3.5 text-sidebar-sparkle" aria-hidden />
          </span>
          <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
          <h1 className="whitespace-nowrap text-sm font-semibold">Card Editorial</h1>
        </div>
        <span aria-hidden className="mx-1 hidden h-5 w-px shrink-0 bg-border xl:block" />
        <div className="relative min-w-0 flex-1 md:max-w-[18rem]">
          <input
            id="ec-title"
            aria-label="Título interno"
            value={title}
            maxLength={120}
            placeholder="Card sem título"
            onChange={(e) => (setTitle(e.target.value), touch())}
            disabled={!props.canEdit}
            className="h-8 w-full truncate rounded-md border border-transparent bg-transparent pl-2 pr-7 text-sm font-medium transition-colors placeholder:text-muted-foreground hover:border-input focus-visible:border-input focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
          />
          {props.canEdit && <Pencil className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />}
        </div>
        <Badge variant={STATUS[status].variant} className="min-w-0 max-w-[9rem] shrink truncate">
          {STATUS[status].label}
        </Badge>
        {dirty && (
          <Badge variant="outline" className="shrink-0" title="Alterações não salvas">
            <span aria-hidden className="xl:hidden">
              •
            </span>
            <span className="max-xl:sr-only">Alterações não salvas</span>
          </Badge>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {props.canEdit && <div className="flex items-center gap-2 max-md:hidden">{mainActions}</div>}
          {props.canEdit && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Mais ações" title="Mais ações">
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={Boolean(busy)} onSelect={() => setTimeout(() => dupForm.current?.requestSubmit(), 0)}>
                  <Copy /> Duplicar
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={Boolean(busy)} className="text-destructive focus:text-destructive" onSelect={() => setTimeout(() => delForm.current?.requestSubmit(), 0)}>
                  <Trash2 /> Excluir
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </header>

      {/* Corpo: painel de propriedades (redimensionável) + palco da prévia. No celular as partes viram uma coluna. */}
      <div className="contents md:grid md:min-h-0 md:flex-1 md:grid-rows-[minmax(0,1fr)]" style={{ gridTemplateColumns: `min(${panelW}px, 42%) minmax(0,1fr)` }}>
        <div className="relative max-md:order-3 md:flex md:min-h-0 md:flex-col md:border-r">
          <form
            className="scrollbar-rf grid content-start md:min-h-0 md:flex-1 md:overflow-y-auto md:overscroll-contain"
            style={{ scrollPaddingTop: "3.75rem", scrollPaddingBottom: "1rem" }}
            onSubmit={(e) => e.preventDefault()}
            onFocusCapture={onFormFocus}
            onBlurCapture={onFormBlur}
            aria-label="Configuração do card"
          >
            <div className="z-10 bg-background px-3 pb-1 pt-3 md:sticky md:top-0 md:px-4">
              <EditorTabs
                idPrefix="ec"
                label="Ajustes do card"
                value={tab}
                onChange={setTab}
                tabs={[
                  {
                    key: "conteudo",
                    label: "Conteúdo",
                    badge: exportBlockers.length ? (
                      <span className="rounded-full bg-destructive/15 px-1.5 text-[0.6875rem] font-semibold tabular-nums text-destructive" title="Pendências obrigatórias">
                        {exportBlockers.length}
                      </span>
                    ) : undefined,
                  },
                  { key: "estilo", label: "Estilo" },
                  { key: "exportacao", label: "Exportação" },
                ]}
              />
            </div>

            <EditorTabPanel idPrefix="ec" tab="conteudo" current={tab} className="gap-0 px-3 md:px-4">
              <Section title="Perfil">
                {props.accounts.length > 0 && (
                  <div className="grid gap-1.5">
                    <Label htmlFor="ec-account">Preencher com uma conta conectada</Label>
                    <NativeSelect id="ec-account" value={accountId} onChange={(e) => prefill(e.target.value)} disabled={!props.canEdit}>
                      <option value="">— escolher —</option>
                      {props.accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.display_name}
                          {a.username ? ` (@${a.username})` : ""}
                        </option>
                      ))}
                    </NativeSelect>
                    <p className="text-xs text-muted-foreground">Preenche nome e @ (editáveis). A foto você envia abaixo.</p>
                  </div>
                )}
                <DropZone id="ec-avatar" label="Foto do perfil (recorte redondo central)" title="foto do perfil" kind="avatar" slot={avatar} disabled={filesDisabled} compact onFile={(f) => pick("avatar", f, setAvatar)} />
                <div className="grid grid-cols-2 gap-2">
                  <div className="grid min-w-0 gap-1.5">
                    <Label htmlFor="ec-name">Nome da página</Label>
                    <Input id="ec-name" value={pageName} maxLength={60} onChange={(e) => (setPageName(e.target.value), touch())} disabled={!props.canEdit} />
                  </div>
                  <div className="grid min-w-0 gap-1.5">
                    <Label htmlFor="ec-user">@usuário</Label>
                    <Input id="ec-user" value={username} maxLength={31} onChange={(e) => (setUsername(e.target.value), touch())} disabled={!props.canEdit} placeholder="seuperfil" />
                  </div>
                </div>
              </Section>

              <Section title="Manchete">
                <div className="grid gap-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="ec-headline">Texto do card</Label>
                    <span className={hlCount > HEADLINE_MAX_CHARS ? "text-xs font-medium text-destructive" : "text-xs tabular-nums text-muted-foreground"} aria-live="polite">
                      {hlCount}/{HEADLINE_MAX_CHARS}
                    </span>
                  </div>
                  <textarea
                    id="ec-headline"
                    value={headline}
                    rows={3}
                    onChange={(e) => (setHeadline(e.target.value), touch())}
                    disabled={!props.canEdit}
                    className="min-h-[4.5rem] resize-y rounded-md border border-input bg-transparent px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    placeholder="🚨 VEJA | Escreva a manchete"
                  />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="ec-scale">Tamanho da fonte da manchete: {Math.round(style.headlineScale * 100)}%</Label>
                  <input id="ec-scale" type="range" min={0.7} max={1} step={0.05} value={style.headlineScale} onChange={(e) => (setStyle({ ...style, headlineScale: Number(e.target.value) }), touch())} disabled={!props.canEdit} />
                  <p className="text-xs text-muted-foreground">Reduza só se precisar: o texto nunca é cortado sem aviso.</p>
                </div>
              </Section>

              <Section title="Mídia">
                <fieldset>
                  <legend className="sr-only">Tipo de mídia</legend>
                  <div className="grid grid-cols-3 gap-0.5 rounded-lg border bg-muted/40 p-0.5">
                    {(["image", "image_pair", "video"] as const).map((k) => (
                      <label key={k} title={KIND_LABEL[k]} className={SEG}>
                        <input type="radio" name="kind" className="sr-only" checked={mediaKind === k} onChange={() => (setMediaKind(k), setMedia([emptySlot(), emptySlot()]), touch())} disabled={!props.canEdit} />
                        <span aria-hidden>{KIND_SHORT[k]}</span>
                        <span className="sr-only">{KIND_LABEL[k]}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                {(mediaKind === "image_pair" ? [0, 1] : [0]).map((i) => (
                  <div key={i} className="grid gap-2">
                    <DropZone
                      id={`ec-media-${i}`}
                      label={mediaKind === "video" ? "Arquivo do vídeo" : mediaKind === "image_pair" ? `Arquivo da imagem ${i + 1}` : "Arquivo da foto"}
                      title={mediaKind === "video" ? "vídeo" : mediaKind === "image_pair" ? `imagem ${i + 1}` : "foto"}
                      kind={mediaKind === "video" ? "video" : "image"}
                      slot={media[i]!}
                      disabled={filesDisabled}
                      onFile={(f) => pick(mediaKind === "video" ? "video" : "image", f, (s) => setMedia((m) => (i === 0 ? [s, m[1]] : [m[0], s])))}
                    />
                    {mediaKind === "video" && (props.libraryVideos?.length ?? 0) > 0 && (
                      <div className="grid gap-1.5">
                        <Label htmlFor="ec-library">Ou escolha um vídeo que já está na Biblioteca</Label>
                        <NativeSelect id="ec-library" value="" onChange={(e) => e.target.value && pickFromLibrary(e.target.value)} disabled={filesDisabled}>
                          <option value="">Escolher da Biblioteca…</option>
                          {props.libraryVideos!.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name}
                              {v.duration_ms ? ` · ${Math.round(v.duration_ms / 1000)} s` : ""}
                            </option>
                          ))}
                        </NativeSelect>
                      </div>
                    )}
                    {fit === "cover" && media[i]?.src && (
                      <div className="grid grid-cols-2 gap-3 text-xs text-muted-foreground">
                        <label className="grid gap-1">
                          Foco horizontal
                          <input type="range" min={0} max={1} step={0.01} value={focal[i]!.x} onChange={(e) => (setFocal((f) => f.map((p, j) => (j === i ? { ...p, x: Number(e.target.value) } : p))), touch())} disabled={!props.canEdit} />
                        </label>
                        <label className="grid gap-1">
                          Foco vertical
                          <input type="range" min={0} max={1} step={0.01} value={focal[i]!.y} onChange={(e) => (setFocal((f) => f.map((p, j) => (j === i ? { ...p, y: Number(e.target.value) } : p))), touch())} disabled={!props.canEdit} />
                        </label>
                      </div>
                    )}
                  </div>
                ))}
                <fieldset className="grid gap-1.5">
                  <legend className="mb-1.5 text-sm font-medium">Enquadramento</legend>
                  <div className="grid grid-cols-2 gap-0.5 rounded-lg border bg-muted/40 p-0.5">
                    {(["cover", "contain"] as const).map((f) => (
                      <label key={f} className={SEG}>
                        <input type="radio" name="fit" className="sr-only" checked={fit === f} onChange={() => (setFit(f), touch())} disabled={!props.canEdit} />
                        {f === "cover" ? "Preencher (recortar)" : "Mostrar tudo"}
                      </label>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">A mídia nunca é esticada ou distorcida.</p>
                </fieldset>
              </Section>
            </EditorTabPanel>

            <EditorTabPanel idPrefix="ec" tab="estilo" current={tab} className="gap-0 px-3 md:px-4">
              <Section title="Estilo — Clássico">
                {!reelsLayout && (
                  <div className="grid gap-1">
                    <Label htmlFor="ec-pad">Respiro inferior: {style.bottomPadding}px</Label>
                    <input id="ec-pad" type="range" min={0} max={240} step={4} value={style.bottomPadding} onChange={(e) => (setStyle({ ...style, bottomPadding: Number(e.target.value) }), touch())} disabled={!props.canEdit} />
                  </div>
                )}
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-1" checked={Boolean(style.badge?.enabled)} onChange={(e) => (setStyle({ ...style, badge: { enabled: e.target.checked } }), touch())} disabled={!props.canEdit} />
                  <span>
                    Selo ao lado do nome
                    <span className="block text-xs text-muted-foreground">Selo próprio da sua identidade visual (estrela). Não é o selo de verificação do Instagram.</span>
                  </span>
                </label>
              </Section>
              <Section title="Marca-d’água">
                {reelsLayout ? (
                  <p className="text-xs text-muted-foreground">
                    No 9:16 o vídeo vai até a base do quadro e não há marca-d’água inferior: ela ficaria atrás da legenda do Instagram. O seu @ continua no cabeçalho.
                  </p>
                ) : (
                  <>
                    <div className="grid gap-1.5">
                      <Label htmlFor="ec-wm">Marca-d’água (sua)</Label>
                      <NativeSelect id="ec-wm" value={style.watermark.kind} onChange={(e) => (setStyle({ ...style, watermark: { ...style.watermark, kind: e.target.value as Style["watermark"]["kind"] } }), touch())} disabled={!props.canEdit}>
                        <option value="none">Sem marca-d’água</option>
                        <option value="username">Seu @usuário</option>
                        <option value="logo">Seu logo</option>
                      </NativeSelect>
                    </div>
                    {style.watermark.kind === "logo" && (
                      <DropZone id="ec-logo" label="Logo (PNG com fundo transparente funciona melhor)" title="logo" kind="logo" slot={logo} disabled={filesDisabled} compact onFile={(f) => pick("logo", f, setLogo)} />
                    )}
                    {style.watermark.kind !== "none" && (
                      <div className="grid grid-cols-2 gap-3">
                        <div className="grid min-w-0 gap-1.5">
                          <Label htmlFor="ec-wm-pos">Posição</Label>
                          <NativeSelect id="ec-wm-pos" value={style.watermark.position} onChange={(e) => (setStyle({ ...style, watermark: { ...style.watermark, position: e.target.value as "bottom-right" | "bottom-left" } }), touch())} disabled={!props.canEdit}>
                            <option value="bottom-right">Embaixo à direita</option>
                            <option value="bottom-left">Embaixo à esquerda</option>
                          </NativeSelect>
                        </div>
                        <div className="grid min-w-0 gap-1.5">
                          <Label htmlFor="ec-wm-op">Opacidade: {Math.round(style.watermark.opacity * 100)}%</Label>
                          <input id="ec-wm-op" type="range" min={0.2} max={1} step={0.05} value={style.watermark.opacity} onChange={(e) => (setStyle({ ...style, watermark: { ...style.watermark, opacity: Number(e.target.value) } }), touch())} disabled={!props.canEdit} />
                        </div>
                      </div>
                    )}
                  </>
                )}
              </Section>
            </EditorTabPanel>

            <EditorTabPanel idPrefix="ec" tab="exportacao" current={tab} className="gap-0 px-3 md:px-4">
              <Section title="Arquivo final">
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                  <dt className="text-muted-foreground">Formato</dt>
                  <dd>
                    {FORMAT_LABEL[format]} · {dims.width}×{dims.height}
                  </dd>
                  <dt className="text-muted-foreground">Arquivo</dt>
                  <dd>{mediaKind === "video" ? "MP4 (H.264 + AAC)" : "JPEG"}</dd>
                </dl>
                <p className="text-xs text-muted-foreground">O formato é escolhido na barra abaixo da prévia. “Renderizar”, no topo, gera o arquivo e o salva na Biblioteca.</p>
                {props.canEdit && (
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" size="xs" onClick={downloadPng} disabled={disabled || exportBlockers.length > 0}>
                      <ImageIcon /> Baixar PNG
                    </Button>
                    <Button type="button" variant="outline" size="xs" onClick={downloadFinal} disabled={disabled || (!lastRender && !props.renderedUrl)}>
                      <Download /> Baixar arquivo final
                    </Button>
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  {ready ? "Arquivo pronto: use “Agendar” na barra superior." : "“Agendar” aparece quando o arquivo final estiver pronto e sem alterações pendentes."}
                </p>
              </Section>
              <Section title="Legenda da postagem">
                <p className="text-xs text-muted-foreground">Texto publicado na rede social, separado do texto impresso no card.</p>
                <textarea id="ec-caption" aria-label="Legenda da postagem" value={caption} rows={4} maxLength={2200} onChange={(e) => (setCaption(e.target.value), touch())} disabled={!props.canEdit} className="resize-y rounded-md border border-input bg-transparent px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
                <Button type="button" variant="outline" size="xs" className="justify-self-start" onClick={() => (setCaption(headline), touch())} disabled={!props.canEdit || !headline.trim()}>
                  <Copy /> Copiar a manchete para a legenda
                </Button>
              </Section>
            </EditorTabPanel>
          </form>
          {/* Alça de redimensionamento do painel (arrastar, setas do teclado; duplo clique volta ao padrão) */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Largura do painel de propriedades"
            aria-valuemin={PANEL_MIN}
            aria-valuemax={PANEL_MAX}
            aria-valuenow={panelW}
            tabIndex={0}
            title="Arraste para redimensionar"
            className="group absolute -right-1.5 top-0 z-20 hidden h-full w-3 cursor-col-resize touch-none focus-visible:outline-none md:block"
            onPointerDown={(e) => {
              dragFrom.current = { x: e.clientX, w: panelW };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => dragFrom.current && resizePanel(dragFrom.current.w + e.clientX - dragFrom.current.x)}
            onPointerUp={() => (dragFrom.current = null)}
            onPointerCancel={() => (dragFrom.current = null)}
            onDoubleClick={() => resizePanel(PANEL_DEFAULT)}
            onKeyDown={(e) => {
              const d = e.key === "ArrowLeft" ? -20 : e.key === "ArrowRight" ? 20 : 0;
              if (e.key === "Home") resizePanel(PANEL_MIN);
              else if (e.key === "End") resizePanel(PANEL_MAX);
              else if (d) resizePanel(panelW + d);
              else return;
              e.preventDefault();
            }}
          >
            <span aria-hidden className="mx-auto block h-full w-px bg-transparent transition-colors group-hover:bg-primary/60 group-focus-visible:bg-primary" />
          </div>
        </div>

        {/* Palco da prévia */}
        <section aria-label="Prévia do card" className="contents md:flex md:min-h-0 md:flex-col">
          {/* No celular só este bloco fica fixo no topo (prévia compacta); o resto rola abaixo. */}
          <div className="flex min-h-0 flex-col max-md:sticky max-md:top-14 max-md:z-20 max-md:order-1 max-md:border-b max-md:bg-background md:flex-1">
            <div
              ref={stageRef}
              id="ec-preview-stage"
              data-mode={previewMode}
              className={cn(
                "scrollbar-rf relative min-h-0 overflow-auto bg-muted/30 p-3 md:flex-1 md:p-4",
                previewMode === "collapsed" && "max-md:hidden",
                previewMode === "compact" && "max-md:h-[38dvh]",
                previewMode === "expanded" && "max-md:h-[62dvh]",
              )}
            >
              <div className="grid min-h-full min-w-full place-items-center">
                {/* O canvas tem a resolução REAL do formato; o CSS só escala para caber (proporção preservada). */}
                <canvas
                  ref={canvasRef}
                  width={dims.width}
                  height={dims.height}
                  className={cn("block rounded-lg bg-white shadow-lg ring-1 ring-black/10", !shown && "h-auto max-h-full w-auto max-w-full")}
                  style={shown ? { width: shown.width, height: shown.height, aspectRatio: `${dims.width} / ${dims.height}` } : { aspectRatio: `${dims.width} / ${dims.height}` }}
                  role="img"
                  aria-label={`Prévia do card ${dims.width}×${dims.height}: ${pageName} @${normalizeUsername(username)} — ${headline}`}
                />
              </div>
              {loadingSources && (
                <p className="absolute left-1/2 top-3 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full border bg-background/90 px-3 py-1 text-xs text-muted-foreground shadow-sm" aria-live="polite">
                  <Loader2 className="size-3 animate-spin" aria-hidden /> Carregando arquivos salvos… (os campos de arquivo liberam em instantes)
                </p>
              )}
            </div>
            {mediaKind === "video" && videoUrl && (
              <div className={cn("flex shrink-0 items-center gap-2 border-t px-2 py-1 md:px-3", previewMode === "collapsed" && "max-md:hidden")}>
                <video ref={videoRef} src={videoUrl} muted={muted} playsInline preload="auto" className="hidden" />
                <Button type="button" size="icon-sm" variant="ghost" aria-label={playing ? "Pausar" : "Reproduzir"} onClick={() => (videoRef.current?.paused ? videoRef.current.play() : videoRef.current?.pause())}>
                  {playing ? <Pause /> : <Play />}
                </Button>
                <input
                  type="range"
                  aria-label="Posição do vídeo"
                  className="min-w-0 flex-1"
                  min={0}
                  max={time.d || 0}
                  step={0.01}
                  value={time.t}
                  onChange={(e) => videoRef.current && (videoRef.current.currentTime = Number(e.target.value))}
                />
                <span className="shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                  {time.t.toFixed(1)}s / {time.d.toFixed(1)}s
                </span>
                <Button type="button" size="icon-sm" variant="ghost" aria-label={muted ? "Ativar som" : "Silenciar"} onClick={() => setMuted((m) => !m)}>
                  {muted ? <VolumeX /> : <Volume2 />}
                </Button>
              </div>
            )}
            {/* Barra da prévia: formato, zoom, ajustar, área segura (celular: ampliar/recolher) */}
            <div role="toolbar" aria-label="Controles da prévia" className="flex shrink-0 items-center gap-2 border-t px-2 py-1.5 max-md:order-first max-md:border-b max-md:border-t-0 md:px-3">
              <NativeSelect
                id="ec-format"
                aria-label="Formato do arquivo"
                value={format}
                onChange={(e) => {
                  const f = e.target.value as CardFormat;
                  setFormat(f);
                  setShowSafe(f === "vertical");
                  touch();
                }}
                disabled={!props.canEdit}
                className="h-8 w-auto shrink-0 py-0 pl-2.5 text-xs"
              >
                {CARD_FORMAT_KEYS.map((f) => (
                  <option key={f} value={f}>
                    {FORMAT_LABEL[f]}
                  </option>
                ))}
              </NativeSelect>
              <div className="flex items-center rounded-md border max-md:hidden">
                <button type="button" aria-label="Diminuir zoom" title="Diminuir zoom" onClick={() => stepZoom(-0.1)} disabled={zoom <= ZOOM_MIN} className={ZOOM_BTN}>
                  <Minus className="size-3.5" aria-hidden />
                </button>
                <output aria-label="Zoom da prévia" className="w-11 text-center text-xs tabular-nums">
                  {Math.round(zoom * 100)}%
                </output>
                <button type="button" aria-label="Aumentar zoom" title="Aumentar zoom" onClick={() => stepZoom(0.1)} disabled={zoom >= ZOOM_MAX} className={ZOOM_BTN}>
                  <Plus className="size-3.5" aria-hidden />
                </button>
              </div>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Ajustar à tela" title="Ajustar à tela (100%)" onClick={() => setZoom(1)} disabled={zoom === 1} className="max-md:hidden">
                <Scan />
              </Button>
              <label className="ml-auto flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                <input type="checkbox" checked={showSafe} onChange={(e) => setShowSafe(e.target.checked)} /> Área segura
              </label>
              <span className="flex gap-1 md:hidden">
                {previewMode !== "collapsed" && (
                  <Button type="button" size="icon-sm" variant="outline" onClick={() => setPreviewMode(previewMode === "expanded" ? "compact" : "expanded")} aria-expanded={previewMode === "expanded"}>
                    {previewMode === "expanded" ? <Minimize2 /> : <Maximize2 />}
                    <span className="sr-only">{previewMode === "expanded" ? "Reduzir" : "Ampliar"}</span>
                  </Button>
                )}
                <Button type="button" size="icon-sm" variant="outline" onClick={() => setPreviewMode(previewMode === "collapsed" ? "compact" : "collapsed")} aria-controls="ec-preview-stage" aria-expanded={previewMode !== "collapsed"}>
                  {previewMode === "collapsed" ? <ChevronDown /> : <ChevronUp />}
                  <span className="sr-only">{previewMode === "collapsed" ? "Mostrar prévia" : "Recolher"}</span>
                </Button>
              </span>
            </div>
          </div>

          {/* Pendências e avisos, compactos (as validações continuam as mesmas e bloqueiam a renderização) */}
          <div aria-live="polite" className="scrollbar-rf grid shrink-0 gap-1.5 border-t px-3 py-2 text-xs empty:hidden max-md:order-2 md:max-h-36 md:overflow-y-auto">
            {busy && (
              <div className="grid gap-1">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <Loader2 className="size-4 animate-spin" aria-hidden /> {busy}
                  {progress !== null && <span className="tabular-nums">{progress}%</span>}
                </p>
                {progress !== null && (
                  <div className="h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
                    <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${progress}%` }} />
                  </div>
                )}
              </div>
            )}
            {notice && (
              <p className={cn("flex items-start gap-1.5", notice.ok ? "text-success" : "text-destructive")}>
                {notice.ok ? <CheckCircle2 className="mt-px size-3.5 shrink-0" aria-hidden /> : <AlertCircle className="mt-px size-3.5 shrink-0" aria-hidden />}
                {notice.text}
              </p>
            )}
            {renderError && (
              <p className="flex items-start gap-1.5 text-destructive">
                <AlertCircle className="mt-px size-3.5 shrink-0" aria-hidden />
                <span>Erro de render: {renderError} Você pode corrigir e renderizar de novo; o rascunho foi preservado.</span>
              </p>
            )}
            {exportBlockers.length > 0 && (
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <AlertCircle className="size-3.5 shrink-0 text-destructive" aria-hidden />
                <span className="font-medium">{pendingText}</span>
                {firstField && props.canEdit && (
                  <button type="button" onClick={() => goToField(firstField)} className="font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    Editar conteúdo →
                  </button>
                )}
              </p>
            )}
            {restrictions.map((r) => (
              <p key={r.code} className="flex items-start gap-1.5 rounded-md bg-warning/10 px-2 py-1">
                <TriangleAlert className="mt-px size-3.5 shrink-0 text-warning" aria-hidden />
                {r.message}
              </p>
            ))}
            {warnings.map((w) => (
              <p key={w.code} className="text-muted-foreground">
                {w.message}
              </p>
            ))}
            {!dirty && status === "draft" && renderedMediaId && <p className="text-muted-foreground">Aguardando nova renderização.</p>}
          </div>
        </section>
      </div>

      {/* Celular: ações principais sempre à mão, acima da barra de navegação do app */}
      {props.canEdit && (
        <div className="sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-20 order-4 mt-2 flex gap-2 rounded-xl border bg-background p-2 shadow-lg md:hidden">{mainActions}</div>
      )}

      {/* Formulários das ações do menu "Mais ações" (fora do menu para sobreviver ao fechamento dele) */}
      <form ref={dupForm} action={duplicateCardAction} className="hidden">
        <input type="hidden" name="slug" value={props.slug} />
        <input type="hidden" name="card" value={c.id} />
      </form>
      <form
        ref={delForm}
        action={deleteCardAction}
        className="hidden"
        onSubmit={(e) => {
          if (deleteConfirmed.current) return;
          e.preventDefault();
          const form = e.currentTarget;
          void ask({ title: "Excluir este card?", description: "O arquivo final continua na Biblioteca.", confirmLabel: "Excluir card", destructive: true }).then((ok) => {
            if (!ok) return;
            deleteConfirmed.current = true;
            form.requestSubmit();
          });
        }}
      >
        <input type="hidden" name="slug" value={props.slug} />
        <input type="hidden" name="card" value={c.id} />
      </form>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3 border-b py-4 last:border-b-0">
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** Área de envio: clique ou arraste. Usa o mesmo `pick()` (validação real de tipo e tamanho). */
function DropZone({ id, label, title, kind, slot, disabled, compact, onFile }: { id: string; label: string; title: string; kind: SourceKind; slot: Slot; disabled: boolean; compact?: boolean; onFile: (f: File | undefined) => void }) {
  const [over, setOver] = useState(false);
  const src = slot.src;
  const info = src ? `${src.width}×${src.height}${src.durationS ? ` · ${src.durationS.toFixed(1)} s` : ""}` : null;
  return (
    <label
      htmlFor={id}
      onDragOver={(e) => {
        if (disabled) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (!disabled) onFile(e.dataTransfer.files?.[0]);
      }}
      className={cn(
        "relative flex cursor-pointer items-center gap-3 rounded-lg border border-dashed px-3 text-sm transition-colors hover:border-primary/60 hover:bg-primary/5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
        compact ? "py-2" : "py-4",
        over && "border-primary bg-primary/10",
        src && "border-solid",
        disabled && "cursor-not-allowed opacity-60 hover:border-border hover:bg-transparent",
      )}
    >
      <input id={id} type="file" className="sr-only" aria-label={label} accept={sourceAccept(kind)} disabled={disabled} onChange={(e) => onFile(e.target.files?.[0])} />
      <span className={cn("grid shrink-0 place-items-center rounded-lg", compact ? "size-8" : "size-10", src ? "bg-success/15 text-success" : "bg-muted text-muted-foreground")} aria-hidden>
        {src ? <CheckCircle2 className="size-4" /> : <Upload className="size-4" />}
      </span>
      <span className="grid min-w-0 gap-0.5">
        <span className="truncate font-medium">{src ? `Trocar ${title}` : `Adicionar ${title}`}</span>
        <span className="truncate text-xs text-muted-foreground">{info ? `${info} · clique ou arraste outro arquivo` : `${sourceHint(kind)} · clique ou arraste`}</span>
      </span>
    </label>
  );
}
