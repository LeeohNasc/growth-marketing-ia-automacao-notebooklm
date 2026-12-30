"use client";
import { useEffect, useRef, useState } from "react";
import { AudioLines, Captions, Film, Music, PictureInPicture2, Type, VolumeX } from "lucide-react";
import { MIN_CLIP_S, clipSpeed, freezeLength, clipDuration, clipStarts, musicWindow, overlayDuration, totalDuration, type StudioConfig, type TimelineCue, formatClock, snapLayerStart, snapTimelineTime, sfxInfo, trackMuted, type AudioTrack } from "@reelsflow/domain";
import { cn } from "@/lib/utils";
import type { WaveformResult } from "@/lib/studio/timeline-waveform";
import { Waveform } from "./waveform";

const fmt = (s: number) => formatClock(s);
// Studio 5.0: coluna de rótulos mais estreita no celular, para sobrar área para os clipes.
const LABEL_WIDTH_WIDE = 124;
const LABEL_WIDTH_NARROW = 88;
function useLabelWidth() {
  const [w, setW] = useState(LABEL_WIDTH_WIDE);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(min-width: 640px)");
    const update = () => setW(mq.matches ? LABEL_WIDTH_WIDE : LABEL_WIDTH_NARROW);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return w;
}
// V3: no toque (dedo), faixas e alças maiores; no mouse, as medidas originais.
function useCoarse() {
  const [c, setC] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(pointer: coarse)");
    const update = () => setC(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return c;
}

type DragEvent = React.PointerEvent<HTMLElement>;
/** Captura o ponteiro durante o gesto. Cancelamento e perda da captura também soltam os listeners. */
function dragPointer(e: DragEvent, move: (delta: number) => void) {
  const el = e.currentTarget;
  const x = e.clientX;
  const pointer = e.pointerId;
  el.setPointerCapture(pointer);
  const drag = (ev: PointerEvent) => { if (ev.pointerId === pointer) move(ev.clientX - x); };
  const finish = (ev: PointerEvent) => {
    if (ev.pointerId !== pointer) return;
    el.removeEventListener("pointermove", drag);
    el.removeEventListener("pointerup", finish);
    el.removeEventListener("pointercancel", finish);
    el.removeEventListener("lostpointercapture", finish);
  };
  el.addEventListener("pointermove", drag);
  el.addEventListener("pointerup", finish);
  el.addEventListener("pointercancel", finish);
  el.addEventListener("lostpointercapture", finish);
}

export function Timeline({
  cfg, t, pxPerS, selected, names, canEdit, onSelect, onSeek, onTrim, onMove,
  selectedText = null, onSelectText, onMoveText,
  selectedOverlay = null, onSelectOverlay, onMoveOverlay,
  captions = [], onSelectCaption, posters = {}, markers = [], snapping = true, showWaveforms = false, waveforms = {},
  onTrimText, selectedSfx = null, onSelectSfx, onMoveSfx, onToggleTrack, onMusic,
}: {
  cfg: StudioConfig;
  t: number;
  pxPerS: number;
  selected: string | null;
  names: Record<string, string>;
  canEdit: boolean;
  onSelect: (id: string | null) => void;
  onSeek: (t: number) => void;
  onTrim: (id: string, patch: { inS?: number; outS?: number }) => void;
  onMove: (id: string, to: number) => void;
  selectedText?: string | null;
  onSelectText?: (id: string) => void;
  onMoveText?: (id: string, startS: number) => void;
  selectedOverlay?: string | null;
  onSelectOverlay?: (id: string) => void;
  onMoveOverlay?: (id: string, startAtS: number) => void;
  captions?: readonly TimelineCue[];
  onSelectCaption?: (cue: TimelineCue) => void;
  posters?: Record<string, string>;
  markers?: readonly number[];
  snapping?: boolean;
  showWaveforms?: boolean;
  waveforms?: Record<string, WaveformResult>;
  /** V3: ajustar início/fim de um texto pelas bordas. */
  onTrimText?: (id: string, patch: { startS?: number; endS?: number }) => void;
  /** V3.1: mover a música (início na linha do tempo) e aparar o começo/fim do trecho usado. */
  onMusic?: (patch: { startAtS?: number; inS?: number; outS?: number }) => void;
  selectedSfx?: string | null;
  onSelectSfx?: (id: string) => void;
  onMoveSfx?: (id: string, atS: number) => void;
  onToggleTrack?: (k: AudioTrack) => void;
}) {
  const LABEL_WIDTH = useLabelWidth();
  const coarse = useCoarse();
  const RULER_H = coarse ? 40 : 30;
  const VIDEO_H = coarse ? 76 : 64;
  const LANE_H = coarse ? 48 : 30; // V4.1: blocos de 44 px no toque (faixa − borda − margens)
  const tracks = ([2,3] as const).filter(k=>(cfg.overlays??[]).some(o=>(o.track??2)===k));
  const videoH = showWaveforms ? VIDEO_H + 22 : VIDEO_H;
  const audioLaneH = showWaveforms ? LANE_H + 22 : LANE_H;
  const total = totalDuration(cfg);
  const starts = clipStarts(cfg);
  const width = Math.max(total * pxPerS + 32, 220);
  const rulerRef = useRef<HTMLDivElement>(null);
  const dragId = useRef<string | null>(null);
  const win = musicWindow(cfg);
  const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s * pxPerS >= 52) ?? 600;
  const points = [0, ...starts, total, ...markers.filter((m) => m <= total)];
  const targets = [...points, t];
  const seekFromPointer = (clientX: number) => {
    const r = rulerRef.current?.getBoundingClientRect();
    if (!r) return;
    const time = Math.max(0, Math.min(total, (clientX - r.left) / pxPerS));
    onSeek(snapTimelineTime(time, points, pxPerS, snapping));
  };

  const startTrim = (e: DragEvent, id: string, edge: "in" | "out") => {
    if (!canEdit || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const index = cfg.clips.findIndex((x) => x.id === id);
    const c = cfg.clips[index];
    if (!c || freezeLength(c)) return;
    const start = starts[index]!;
    // O início é um trim ripple (a posição do clipe não muda); não prometemos encaixe
    // na posição de uma borda que permanece fixa. O fim encaixa no cursor/marcadores.
    dragPointer(e, (delta) => {
      const d = delta / pxPerS;
      if (edge === "in") onTrim(id, { inS: c.inS + d * clipSpeed(c) });
      else {
        const end = start + clipDuration(c) + d;
        const valid = [t, ...markers].filter((v) => v >= start + MIN_CLIP_S / clipSpeed(c) && v <= start + (c.sourceDurationS - c.inS) / clipSpeed(c));
        onTrim(id, { outS: c.inS + (snapTimelineTime(end, valid, pxPerS, snapping) - start) * clipSpeed(c) });
      }
    });
  };

  // Uma linha por conjunto simultâneo de textos, sem esconder a quarta ou as seguintes.
  const textRows: number[] = [];
  const texts = [...(cfg.texts ?? [])].sort((a, b) => a.startS - b.startS).map((x) => {
    let row = textRows.findIndex((end) => end <= x.startS + 1e-6);
    if (row < 0) row = textRows.length;
    textRows[row] = x.endS;
    return { x, row };
  });
  // Studio 5.0: rótulo da trilha com ícone na cor da faixa e um resumo do conteúdo real.
  const label = (name: string, detail: string, Icon: typeof Film, h: number, tone: string, mute?: AudioTrack) => {
    const off = mute ? trackMuted(cfg.audio, mute) : false;
    return (
      <div className={cn("flex shrink-0 items-center gap-1.5 border-b border-border/60 px-1.5", off && "opacity-60")} style={{ height: h }}>
        {mute && onToggleTrack ? (
          <button type="button" data-testid={`timeline-mute-${mute}`} aria-pressed={off} disabled={!canEdit}
            aria-label={off ? `Restaurar o som da faixa ${name}` : `Silenciar a faixa ${name}`} title={off ? "Faixa silenciada: toque para restaurar" : "Silenciar a faixa"}
            onClick={() => onToggleTrack(mute)}
            className={cn("relative grid shrink-0 place-items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60", coarse ? "size-10 before:absolute before:-inset-1 before:content-['']" : "size-7", off ? "bg-destructive/20 text-destructive" : tone)}>
            {off ? <VolumeX size={13} aria-hidden /> : <Icon size={13} aria-hidden />}
          </button>
        ) : <span className={cn("grid size-6 shrink-0 place-items-center rounded-md", tone)} aria-hidden><Icon size={13} /></span>}
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="truncate text-[11px] font-semibold text-foreground">{name}</span>
          <span className="truncate text-[10px] text-muted-foreground" title={detail}>{off ? "silenciada" : detail}</span>
        </span>
      </div>
    );
  };
  const sfx = cfg.sfx ?? [];
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const minor = "relative shrink-0 border-b border-border/60 bg-muted/10";
  const ph = Math.min(t, total) * pxPerS;
  const moveStart = (start: number, duration: number, delta: number) =>
    snapLayerStart(Math.max(0, start + delta / pxPerS), duration, targets, pxPerS, snapping);

  return (
    <div className="scrollbar-rf h-full min-h-0 overflow-auto rounded-md border bg-background/50" data-testid="timeline">
      <div className="flex min-w-full" style={{ width: width + LABEL_WIDTH }}>
        <div className="sticky left-0 z-20 shrink-0 border-r bg-background" style={{ width: LABEL_WIDTH }}>
          <div className="flex items-center border-b px-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground" style={{ height: RULER_H }}>Trilhas</div>
          {label("Vídeo A", cfg.clips.length ? count(cfg.clips.length, "clipe", "clipes") : "vazia", Film, videoH, "bg-primary/20 text-primary-on-tint", "video")}
          {tracks.map(k=><div key={k}>{label(k===2?"Vídeo B":"Vídeo C",count((cfg.overlays??[]).filter(o=>(o.track??2)===k).length,"sobreposição","sobreposições"),PictureInPicture2,audioLaneH,"bg-sky-400/15 text-sky-300")}</div>)}
          {texts.length > 0 && label("Texto", count(texts.length, "texto", "textos"), Type, Math.max(1, textRows.length) * LANE_H, "bg-chart-2/20 text-chart-2")}
          {captions.length > 0 && label("Legenda", count(captions.length, "segmento", "segmentos"), Captions, LANE_H, "bg-amber-500/20 text-amber-300")}
          {sfx.length > 0 && label("Efeitos", count(sfx.length, "efeito", "efeitos"), AudioLines, LANE_H, "bg-fuchsia-400/15 text-fuchsia-300", "sfx")}
          {label("Áudio", cfg.music ? (cfg.music.name ?? "Música de fundo") : "Sem música", Music, audioLaneH, "bg-teal-400/15 text-teal-300", cfg.music ? "music" : undefined)}
        </div>
        <div className="relative min-w-0 flex-1 select-none">
          <div ref={rulerRef} role="slider" tabIndex={0} aria-label="Posição de reprodução" aria-valuemin={0} aria-valuemax={total}
            aria-valuenow={Math.min(t, total)} aria-valuetext={fmt(t)}
            className="relative cursor-pointer touch-none border-b bg-muted/20 text-[10px] text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            style={{ height: RULER_H }}
            onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); seekFromPointer(e.clientX); }}
            onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) seekFromPointer(e.clientX); }}
            onKeyDown={(e) => {
              const value = e.key === "Home" ? 0 : e.key === "End" ? total :
                e.key === "ArrowLeft" ? t - (e.shiftKey ? 1 : 1 / 30) :
                e.key === "ArrowRight" ? t + (e.shiftKey ? 1 : 1 / 30) : null;
              if (value === null) return;
              e.preventDefault(); e.stopPropagation(); onSeek(Math.max(0, Math.min(total, value)));
            }}>
            {Array.from({ length: Math.floor(total / step) + 1 }, (_, i) => i * step).map((s) => (
              <span key={s} className="pointer-events-none absolute inset-y-0 flex flex-col justify-between" style={{ left: s * pxPerS }}>
                <span className="pl-1 text-tech">{step < 1 ? formatClock(s, true) : fmt(s)}</span>
                <span className="h-2 w-px bg-border" />
              </span>
            ))}
            {markers.filter((m) => m <= total).map((m) => (
              <span key={m} title={`Marcador ${formatClock(m, true)}`} className="pointer-events-none absolute bottom-0 size-2 -translate-x-1/2 rotate-45 border border-background bg-amber-400" style={{ left: m * pxPerS }} />
            ))}
          </div>

          <ol className="relative flex shrink-0 items-stretch border-b border-border/60 bg-muted/10" style={{ height: videoH }} aria-label="Clipes na linha do tempo">
            {cfg.clips.length === 0 && <li className="flex w-full items-center px-3 text-xs text-muted-foreground">Adicione um vídeo em Mídia para começar.</li>}
            {cfg.clips.map((c, i) => {
              const w = clipDuration(c) * pxPerS;
              const sel = c.id === selected;
              const poster = posters[c.mediaId];
              return (
                <li key={c.id} className="relative h-full min-w-0 shrink-0 py-1" style={{ width: w }} draggable={canEdit}
                  onDragStart={(e) => { dragId.current = c.id; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", c.id); }}
                  onDragOver={(e) => { if (dragId.current) e.preventDefault(); }}
                  onDrop={(e) => { e.preventDefault(); if (canEdit && dragId.current && dragId.current !== c.id) onMove(dragId.current, i); dragId.current = null; }}
                  onDragEnd={() => (dragId.current = null)}>
                  <button type="button" onClick={() => { onSelect(c.id); if (t < starts[i]! || t >= starts[i]! + clipDuration(c)) onSeek(starts[i]!); }}
                    aria-pressed={sel} aria-label={`Clipe ${i + 1}: ${names[c.mediaId] ?? "vídeo"}, ${fmt(c.inS)} a ${fmt(c.outS)} do original${c.muted ? ", mudo" : ""}`}
                    title={names[c.mediaId] ?? "Vídeo"}
                    className={cn("relative flex h-full w-full min-w-0 flex-col justify-end overflow-hidden rounded-lg border text-left text-[11px] leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", sel ? "border-primary bg-primary/25 ring-1 ring-inset ring-primary" : "border-primary/35 bg-primary/10 hover:border-primary")}>
                    {poster && w >= 24 && <span aria-hidden data-testid="timeline-thumbnail" className="pointer-events-none absolute inset-y-0 left-0 w-24 max-w-full bg-cover bg-center opacity-80" style={{ backgroundImage: `url(${poster})` }} />}
                    <span className={cn("relative flex min-w-0 flex-col gap-0.5 bg-background/85 px-2 py-1", sel && w >= 36 && "px-3", poster && w >= 160 && !showWaveforms && "ml-24 bg-transparent")}>
                      <span className="truncate font-medium">{names[c.mediaId] ?? "Vídeo"}</span>
                      {w >= 40 && <span className="flex items-center gap-1 text-muted-foreground text-tech">{fmt(clipDuration(c))}{freezeLength(c) ? " · Parado" : clipSpeed(c) !== 1 ? ` · ${clipSpeed(c)}×` : ""}{c.transition ? " · Transição" : ""}{c.muted && <VolumeX size={12} aria-hidden />}</span>}
                    </span>
                    {showWaveforms && <span className="relative mx-2 mb-0.5 block min-w-0"><Waveform result={waveforms[c.mediaId]} inS={c.inS} outS={c.outS} muted={c.muted || c.volume === 0} /></span>}
                  </button>
                  {canEdit && sel && w >= 18 && !freezeLength(c) && (["in", "out"] as const).map((edge) => (
                    <span key={edge} role="presentation" title={edge === "in" ? "Arraste para cortar o início (ripple)" : "Arraste para cortar o fim"}
                      onPointerDown={(e) => startTrim(e, c.id, edge)}
                      className={cn("absolute inset-y-1 z-10 cursor-ew-resize touch-none bg-primary/80 hover:bg-primary", coarse ? "w-5" : "w-2.5", edge === "in" ? "left-0 rounded-l-md" : "right-0 rounded-r-md")} />
                  ))}
                </li>
              );
            })}
          </ol>

          {tracks.map(track => {
            const lane = (cfg.overlays??[]).filter(o=>(o.track??2)===track);
            return <ul key={track} className={minor} style={{ height: audioLaneH }} aria-label={`${track}ª trilha de vídeo`}>
              {lane.map((o, i) => {
                const prev = lane[i - 1];
                const next = lane[i + 1];
                const lower = prev ? prev.startAtS + overlayDuration(prev) : 0;
                const upper = (next?.startAtS ?? total) - overlayDuration(o);
                return (
                <li key={o.id} className={cn("absolute flex items-center gap-1 overflow-hidden rounded border px-1.5 text-[11px]", coarse ? "inset-y-px" : "inset-y-0.5", showWaveforms && "flex-col items-stretch justify-center gap-0.5", canEdit && "cursor-grab touch-none active:cursor-grabbing", selectedOverlay === o.id ? "border-primary bg-primary/30" : "border-sky-400/50 bg-sky-400/15", o.startAtS >= total && "opacity-50")}
                  style={{ left: o.startAtS * pxPerS, width: overlayDuration(o) * pxPerS }}
                  onPointerDown={(e) => { if (e.button !== 0) return; onSelectOverlay?.(o.id); if (canEdit && onMoveOverlay && upper >= lower) dragPointer(e, (d) => onMoveOverlay(o.id, Math.max(lower, Math.min(upper, moveStart(o.startAtS, overlayDuration(o), d))))); }}>
                  <span className="flex min-w-0 items-center gap-1"><PictureInPicture2 size={13} className="shrink-0" aria-hidden />
                  <button type="button" className="truncate text-left focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${track}ª trilha ${i + 1}: ${names[o.mediaId] ?? "vídeo"}`} onClick={() => onSelectOverlay?.(o.id)}>{names[o.mediaId] ?? "Vídeo"} · {o.layout === "pip" ? "PiP" : "dividida"}</button></span>
                  {showWaveforms && <Waveform result={waveforms[o.mediaId]} inS={o.inS} outS={o.outS} muted={o.muted || o.volume === 0} />}
                </li>
                );
              })}
            </ul>;
          })}

          {texts.length > 0 && (
            <ul className={minor} style={{ height: textRows.length * LANE_H }} aria-label="Faixa de textos">
              {texts.map(({ x, row }) => (
                <li key={x.id} className={cn("absolute flex items-center gap-1 overflow-hidden rounded border px-1.5 text-[11px]", canEdit && "cursor-grab touch-none active:cursor-grabbing", selectedText === x.id ? "border-primary bg-primary/30" : "border-chart-2/60 bg-chart-2/20", x.startS >= total && "opacity-50")}
                  style={{ left: x.startS * pxPerS, width: (x.endS - x.startS) * pxPerS, top: row * LANE_H + 2, height: LANE_H - 4 }}
                  onPointerDown={(e) => { if (e.button !== 0) return; onSelectText?.(x.id); if (canEdit && onMoveText) dragPointer(e, (d) => onMoveText(x.id, moveStart(x.startS, x.endS - x.startS, d))); }}>
                  <Type size={13} className="shrink-0" aria-hidden />
                  <button type="button" className="truncate text-left focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Texto: ${x.text}, ${fmt(x.startS)} a ${fmt(x.endS)}`} onClick={() => onSelectText?.(x.id)}>{x.text.replace(/\n/g, " ")}</button>
                  {canEdit && onTrimText && selectedText === x.id && (["startS", "endS"] as const).map((edge) => (
                    <span key={edge} role="presentation" data-testid={`text-trim-${edge}`} title={edge === "startS" ? "Arraste para mudar o início" : "Arraste para mudar o fim"}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation(); e.preventDefault();
                        const v0 = x[edge];
                        dragPointer(e, (d) => {
                          const v = snapTimelineTime(Math.max(0, v0 + d / pxPerS), targets, pxPerS, snapping);
                          onTrimText(x.id, edge === "startS" ? { startS: Math.min(v, x.endS - 0.2), endS: x.endS } : { endS: Math.max(v, x.startS + 0.2) });
                        });
                      }}
                      className={cn("absolute inset-y-0 z-10 cursor-ew-resize touch-none bg-primary/80 hover:bg-primary", coarse ? "w-5 before:absolute before:inset-y-0 before:-inset-x-2 before:content-['']" : "w-3", edge === "startS" ? "left-0" : "right-0")} />
                  ))}
                </li>
              ))}
            </ul>
          )}

          {captions.length > 0 && (
            <div className={minor} style={{ height: LANE_H }} aria-label="Faixa de legendas">
              {captions.map((cue, i) => (
                <button key={`${cue.clipId}-${cue.cueId}-${i}`} type="button" title={cue.t}
                  className={cn("absolute rounded-md border border-amber-400/50 bg-amber-400/15 px-1.5 text-left text-[10px] leading-5 hover:bg-amber-400/25 focus-visible:ring-2 focus-visible:ring-ring", coarse ? "inset-y-0.5 before:absolute before:inset-y-0 before:left-1/2 before:w-11 before:-translate-x-1/2 before:content-['']" : "inset-y-1 overflow-hidden")}
                  style={{ left: cue.start * pxPerS, width: (cue.end - cue.start) * pxPerS }}
                  aria-label={`Legenda: ${cue.t}, ${fmt(cue.start)}`}
                  onClick={() => { onSeek(cue.start); onSelectCaption?.(cue); }}><span className="block truncate">{cue.t}</span></button>
              ))}
            </div>
          )}

          {sfx.length > 0 && (
            <ul className={cn(minor, trackMuted(cfg.audio, "sfx") && "opacity-50")} style={{ height: LANE_H }} aria-label="Faixa de efeitos sonoros" data-testid="timeline-sfx">
              {sfx.map((x) => {
                const info = sfxInfo(x.sfxId) as ReturnType<typeof sfxInfo> | undefined;
                const w = Math.max(coarse ? 44 : 14, (info?.durationS ?? 0.5) * pxPerS);
                const sel = selectedSfx === x.id;
                return (
                  <li key={x.id} data-testid="timeline-sfx-item" className={cn("absolute inset-y-1 flex items-center gap-1 overflow-hidden rounded-md border px-1 text-[10px]", canEdit && "cursor-grab touch-none active:cursor-grabbing", sel ? "border-primary bg-primary/30" : "border-fuchsia-400/60 bg-fuchsia-400/15", (x.muted || x.atS >= total) && "opacity-50")}
                    style={{ left: x.atS * pxPerS, width: w }}
                    onPointerDown={(e) => { if (e.button !== 0) return; onSelectSfx?.(x.id); if (canEdit && onMoveSfx) dragPointer(e, (d) => onMoveSfx(x.id, Math.min(Math.max(0, total - 0.05), snapTimelineTime(Math.max(0, x.atS + d / pxPerS), targets, pxPerS, snapping)))); }}>
                    <span aria-hidden className="h-full w-0.5 shrink-0 rounded bg-fuchsia-300" />
                    <button type="button" className="truncate text-left focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Efeito ${info?.label ?? x.sfxId} em ${formatClock(x.atS, true)}${x.muted ? ", mudo" : ""}. Setas movem 0,1 s.`}
                      onClick={() => onSelectSfx?.(x.id)}
                      onKeyDown={(e) => {
                        if (!canEdit || !onMoveSfx || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
                        e.preventDefault(); e.stopPropagation();
                        onMoveSfx(x.id, Math.max(0, Math.min(total - 0.05, x.atS + (e.key === "ArrowLeft" ? -0.1 : 0.1))));
                      }}>{info?.label ?? x.sfxId}</button>
                    {x.muted && <VolumeX size={11} className="shrink-0" aria-hidden />}
                  </li>
                );
              })}
            </ul>
          )}
          <div className={cn(minor, trackMuted(cfg.audio, "music") && "opacity-50")} style={{ height: audioLaneH }} aria-label="Faixa da música">
            {cfg.music && win ? (() => {
              const m = cfg.music;
              const len = m.outS - m.inS;
              const movable = canEdit && Boolean(onMusic);
              const moveTo = (v: number) => onMusic!({ startAtS: Math.max(0, Math.min(Math.max(0, total - 0.05), v)) });
              // Aparar o começo mantém o som no mesmo lugar do vídeo (início e trecho andam juntos);
              // o fim parte da borda visível (a música pode passar do fim do vídeo).
              const trim = (e: DragEvent, edge: "in" | "out") => {
                if (e.button !== 0) return;
                e.stopPropagation(); e.preventDefault();
                const s0 = m.startAtS, in0 = m.inS, visEnd = win.to;
                dragPointer(e, (d) => {
                  if (edge === "in") {
                    const at = snapTimelineTime(Math.max(0, s0 + d / pxPerS), targets, pxPerS, snapping);
                    const shift = Math.max(-in0, Math.min(at - s0, m.outS - in0 - MIN_CLIP_S));
                    onMusic!({ startAtS: s0 + shift, inS: in0 + shift });
                  } else {
                    const end = snapTimelineTime(visEnd + d / pxPerS, targets, pxPerS, snapping);
                    onMusic!({ outS: Math.min(m.sourceDurationS, Math.max(in0 + MIN_CLIP_S, in0 + end - s0)) });
                  }
                });
              };
              return (
                <div data-testid="timeline-music" className={cn("absolute flex items-center gap-1 overflow-hidden rounded border border-teal-400/50 bg-teal-400/10 px-2 text-[11px]", coarse ? "inset-y-px" : "inset-y-0.5", showWaveforms && "flex-col items-stretch justify-center gap-0.5", movable && "cursor-grab touch-none active:cursor-grabbing")} style={{ left: win.from * pxPerS, width: (win.to - win.from) * pxPerS }}
                  onPointerDown={(e) => { if (e.button !== 0 || !movable) return; const s0 = m.startAtS; dragPointer(e, (d) => moveTo(moveStart(s0, len, d))); }}>
                  <button type="button" disabled={!movable} className="flex min-w-0 items-center gap-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
                    aria-label={`Música: ${m.name ?? "música de fundo"}, de ${formatClock(win.from, true)} a ${formatClock(win.to, true)}.${movable ? " Setas movem 0,1 s." : ""}`}
                    onKeyDown={(e) => { if (!movable || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return; e.preventDefault(); moveTo(m.startAtS + (e.key === "ArrowLeft" ? -0.1 : 0.1)); }}>
                    <Music size={13} className="shrink-0 text-teal-300" aria-hidden /><span className="truncate">{m.name ?? "Música"}</span>
                  </button>
                  {showWaveforms && <Waveform result={waveforms[m.mediaId]} inS={m.inS} outS={m.inS + win.to - win.from} muted={m.volume === 0} />}
                  {movable && (["in", "out"] as const).map((edge) => (
                    <span key={edge} role="presentation" data-testid={`music-trim-${edge}`} title={edge === "in" ? "Arraste para aparar o começo da música" : "Arraste para aparar o fim da música"}
                      onPointerDown={(e) => trim(e, edge)}
                      className={cn("absolute inset-y-0 z-10 cursor-ew-resize touch-none bg-teal-400/70 hover:bg-teal-300", coarse ? "w-5 before:absolute before:inset-y-0 before:-inset-x-2 before:content-['']" : "w-3", edge === "in" ? "left-0" : "right-0")} />
                  ))}
                </div>
              );
            })() : <p className="px-2 py-1.5 text-[11px] text-muted-foreground">{cfg.music ? "Música fora do vídeo" : "Sem música de fundo"}</p>}
          </div>
          {markers.filter((m) => m <= total).map((m) => <span key={m} style={{ top: RULER_H, left: m * pxPerS }} className="pointer-events-none absolute bottom-0 z-10 w-px border-l border-dashed border-amber-400/70" aria-hidden />)}
          {/* Studio 5.0: cursor com cabeça e indicador do tempo atual. */}
          <span className="pointer-events-none absolute inset-y-0 z-20 w-0.5 -translate-x-1/2 bg-primary shadow-[0_0_6px_var(--primary)]" style={{ left: ph }} aria-hidden />
          <span className="pointer-events-none absolute z-30 size-2.5 -translate-x-1/2 rotate-45 rounded-[2px] bg-primary" style={{ left: ph, top: RULER_H - 6 }} aria-hidden />
          <span data-testid="playhead-time" aria-hidden className="pointer-events-none absolute top-1 z-30 whitespace-nowrap rounded bg-primary px-1.5 text-[10px] font-semibold leading-4 text-primary-foreground text-tech shadow"
            style={{ left: ph, transform: ph < 30 ? "translateX(-2px)" : "translateX(-50%)" }}>{formatClock(Math.min(t, total), true)}</span>
        </div>
      </div>
    </div>
  );
}
