"use client";
import { useRef } from "react";
import { Music, PictureInPicture2, Type, VolumeX } from "lucide-react";
import { MIN_CLIP_S, clipDuration, clipStarts, musicWindow, overlayDuration, totalDuration, type StudioConfig } from "@reelsflow/domain";
import { cn } from "@/lib/utils";

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/**
 * Linha do tempo do Studio: régua (clique/arraste busca), faixa de clipes (selecionar, arrastar para
 * reordenar, alças para cortar início/fim), faixa da música e cursor de reprodução.
 * Toda alteração passa pelas funções puras do domínio (trim/move), as mesmas que o arquivo final usa.
 */
export function Timeline({
  cfg,
  t,
  pxPerS,
  selected,
  names,
  canEdit,
  onSelect,
  onSeek,
  onTrim,
  onMove,
  selectedText = null,
  onSelectText,
  onMoveText,
  selectedOverlay = null,
  onSelectOverlay,
  onMoveOverlay,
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
}) {
  const total = totalDuration(cfg);
  const starts = clipStarts(cfg);
  const width = Math.max(total * pxPerS + 80, 320);
  const rulerRef = useRef<HTMLDivElement>(null);
  const dragId = useRef<string | null>(null);
  const win = musicWindow(cfg);
  // marcas da régua: o menor passo que deixa ≥ 44 px entre rótulos (no celular, 1 s pode ter só ~30 px)
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s * pxPerS >= 44) ?? 600;

  const seekFromPointer = (clientX: number) => {
    const r = rulerRef.current?.getBoundingClientRect();
    if (!r) return;
    onSeek(Math.max(0, Math.min(total, (clientX - r.left) / pxPerS)));
  };

  const startTrim = (e: React.PointerEvent, id: string, edge: "in" | "out") => {
    if (!canEdit) return;
    e.stopPropagation();
    e.preventDefault();
    const c = cfg.clips.find((x) => x.id === id);
    if (!c) return;
    const x0 = e.clientX;
    const base = { inS: c.inS, outS: c.outS };
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const d = (ev.clientX - x0) / pxPerS;
      onTrim(id, edge === "in" ? { inS: base.inS + d } : { outS: base.outS + d });
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };

  return (
    <div className="scrollbar-rf h-full overflow-x-auto overflow-y-hidden" data-testid="timeline">
      {/* A faixa de clipes cresce com a altura da linha do tempo (alvos maiores ao ampliá-la). */}
      <div className="relative grid h-full grid-rows-[1.5rem_minmax(2.5rem,1fr)_1.75rem] gap-1.5 pb-2" style={{ width }}>
        {/* régua */}
        <div
          ref={rulerRef}
          className="relative h-6 cursor-pointer select-none border-b text-[10px] text-muted-foreground"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            seekFromPointer(e.clientX);
          }}
          onPointerMove={(e) => e.buttons === 1 && seekFromPointer(e.clientX)}
          aria-hidden
        >
          {Array.from({ length: Math.floor(total / step) + 1 }, (_, i) => i * step).map((s) => (
            <span key={s} className="absolute top-0 flex h-full flex-col justify-between" style={{ left: s * pxPerS }}>
              <span className="pl-1 text-tech">{fmt(s)}</span>
              <span className="h-1.5 w-px bg-border" />
            </span>
          ))}
        </div>

        {/* clipes */}
        <ol className="relative flex h-full max-h-28 min-h-10" aria-label="Clipes na linha do tempo">
          {cfg.clips.length === 0 && (
            <li className="grid h-full w-full place-items-center rounded-lg border border-dashed text-xs text-muted-foreground">
              Adicione vídeos da Biblioteca em “Mídia” para montar a sequência.
            </li>
          )}
          {cfg.clips.map((c, i) => {
            const w = Math.max(clipDuration(c) * pxPerS, 18);
            const sel = c.id === selected;
            return (
              <li
                key={c.id}
                className="relative h-full shrink-0 pr-0.5"
                style={{ width: w }}
                draggable={canEdit}
                onDragStart={(e) => {
                  dragId.current = c.id;
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", c.id);
                }}
                onDragOver={(e) => {
                  if (dragId.current) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragId.current && dragId.current !== c.id) onMove(dragId.current, i);
                  dragId.current = null;
                }}
                onDragEnd={() => (dragId.current = null)}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelect(c.id);
                    if (t < starts[i]! || t >= starts[i]! + clipDuration(c)) onSeek(starts[i]!);
                  }}
                  aria-pressed={sel}
                  aria-label={`Clipe ${i + 1}: ${names[c.mediaId] ?? "vídeo"}, ${fmt(c.inS)} a ${fmt(c.outS)} do original${c.muted ? ", mudo" : ""}`}
                  className={cn(
                    "flex h-full w-full min-w-0 flex-col justify-between overflow-hidden rounded-md border px-2 py-1 text-left text-[11px] leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    sel ? "border-primary bg-primary/25 px-3.5 text-foreground" : "border-border bg-primary/10 text-foreground/90 hover:bg-primary/20",
                  )}
                >
                  <span className="truncate font-medium">{names[c.mediaId] ?? "Vídeo"}</span>
                  <span className="flex items-center gap-1 text-muted-foreground text-tech">
                    {fmt(clipDuration(c))}
                    {c.muted && <VolumeX className="size-3" aria-hidden />}
                  </span>
                </button>
                {canEdit && sel && (
                  <>
                    <span
                      role="presentation"
                      title="Arraste para cortar o início"
                      onPointerDown={(e) => startTrim(e, c.id, "in")}
                      className="absolute inset-y-0 left-0 w-2.5 cursor-ew-resize rounded-l-md bg-primary/80 hover:bg-primary"
                    />
                    <span
                      role="presentation"
                      title="Arraste para cortar o fim"
                      onPointerDown={(e) => startTrim(e, c.id, "out")}
                      className="absolute inset-y-0 right-0.5 w-2.5 cursor-ew-resize rounded-r-md bg-primary/80 hover:bg-primary"
                    />
                  </>
                )}
              </li>
            );
          })}
        </ol>

        {/* 2ª trilha de vídeo (PiP / tela dividida): arrastar move no tempo, sem invadir o vizinho */}
        {(cfg.overlays?.length ?? 0) > 0 && (
          <ul className="relative h-7" aria-label="2ª trilha de vídeo">
            {cfg.overlays!.map((o, i) => (
              <li
                key={o.id}
                className={cn(
                  "absolute inset-y-0 flex cursor-grab items-center gap-1 overflow-hidden rounded-md border px-1.5 text-[11px] active:cursor-grabbing",
                  selectedOverlay === o.id ? "border-primary bg-primary/30" : "border-chart-4/60 bg-chart-4/20",
                  o.startAtS >= total && "opacity-50",
                )}
                style={{ left: o.startAtS * pxPerS, width: Math.max(overlayDuration(o) * pxPerS, 16) }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onSelectOverlay?.(o.id);
                  if (!canEdit || !onMoveOverlay) return;
                  const x0 = e.clientX;
                  const s0 = o.startAtS;
                  const el = e.currentTarget as HTMLElement;
                  el.setPointerCapture(e.pointerId);
                  const move = (ev: PointerEvent) => onMoveOverlay(o.id, Math.max(0, Math.round((s0 + (ev.clientX - x0) / pxPerS) * 10) / 10));
                  const up = () => {
                    el.removeEventListener("pointermove", move);
                    el.removeEventListener("pointerup", up);
                  };
                  el.addEventListener("pointermove", move);
                  el.addEventListener("pointerup", up);
                }}
              >
                <PictureInPicture2 className="size-3 shrink-0" aria-hidden />
                <button type="button" className="truncate text-left focus-visible:outline-none" aria-label={`2ª trilha ${i + 1}: ${names[o.mediaId] ?? "vídeo"}`} onClick={() => onSelectOverlay?.(o.id)}>
                  {names[o.mediaId] ?? "Vídeo"} · {o.layout === "pip" ? "PiP" : "dividida"}
                </button>
              </li>
            ))}
          </ul>
        )}

        {/* textos: uma linha por sobreposição (até 3); arrastar move o texto no tempo mantendo a duração */}
        {(cfg.texts?.length ?? 0) > 0 && (() => {
          const rows: number[] = [];
          const placed = cfg.texts!.map((x) => {
            let r = rows.findIndex((end) => end <= x.startS + 1e-6);
            if (r < 0) r = rows.length;
            rows[r] = x.endS;
            return { x, r: Math.min(r, 2) };
          });
          const n = Math.min(3, Math.max(1, rows.length));
          return (
            <ul className="relative" style={{ height: n * 22 }} aria-label="Faixa de textos">
              {placed.map(({ x, r }) => (
                <li
                  key={x.id}
                  className={cn(
                    "absolute flex h-5 cursor-grab items-center gap-1 overflow-hidden rounded-md border px-1.5 text-[11px] active:cursor-grabbing",
                    selectedText === x.id ? "border-primary bg-primary/30" : "border-chart-2/60 bg-chart-2/20",
                    x.startS >= total && "opacity-50",
                  )}
                  style={{ left: x.startS * pxPerS, width: Math.max((x.endS - x.startS) * pxPerS, 16), top: r * 22 }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelectText?.(x.id);
                    if (!canEdit || !onMoveText) return;
                    const x0 = e.clientX;
                    const s0 = x.startS;
                    const el = e.currentTarget as HTMLElement;
                    el.setPointerCapture(e.pointerId);
                    const move = (ev: PointerEvent) => onMoveText(x.id, Math.max(0, Math.round((s0 + (ev.clientX - x0) / pxPerS) * 10) / 10));
                    const up = () => {
                      el.removeEventListener("pointermove", move);
                      el.removeEventListener("pointerup", up);
                    };
                    el.addEventListener("pointermove", move);
                    el.addEventListener("pointerup", up);
                  }}
                >
                  <Type className="size-3 shrink-0" aria-hidden />
                  <button type="button" className="truncate text-left focus-visible:outline-none" aria-label={`Texto: ${x.text}`} onClick={() => onSelectText?.(x.id)}>
                    {x.text.replace(/\n/g, " ")}
                  </button>
                </li>
              ))}
            </ul>
          );
        })()}

        {/* música */}
        <div className="relative h-7" aria-label="Faixa da música">
          {cfg.music && win ? (
            <div
              className="absolute inset-y-0 flex items-center gap-1 overflow-hidden rounded-md border border-chart-3/60 bg-chart-3/20 px-2 text-[11px]"
              style={{ left: win.from * pxPerS, width: Math.max((win.to - win.from) * pxPerS, MIN_CLIP_S * pxPerS) }}
            >
              <Music className="size-3 shrink-0" aria-hidden />
              <span className="truncate">{cfg.music.name ?? "Música"}</span>
            </div>
          ) : (
            <p className="pl-2 text-[11px] text-muted-foreground">{cfg.music ? "A música começa depois do fim do vídeo." : "Sem música de fundo."}</p>
          )}
        </div>

        {/* cursor */}
        <span className="pointer-events-none absolute inset-y-0 w-0.5 bg-foreground" style={{ left: Math.min(t, total) * pxPerS }} aria-hidden />
      </div>
    </div>
  );
}
