"use client";
import { Trash2 } from "lucide-react";
import { SPLIT_SIDES, overlayDuration, overlayEnd, type OverlayPatch, type SplitSide, type StudioOverlay, formatClock } from "@reelsflow/domain";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const SIDE_LABEL: Record<SplitSide, string> = { top: "Em cima", bottom: "Embaixo", left: "À esquerda", right: "À direita" };
const fmt = (s: number) => formatClock(s, true);

/** 2ª trilha de vídeo: lista e ajustes do clipe selecionado (PiP ou tela dividida). */
export function OverlayPanel(props: {
  overlays: StudioOverlay[];
  selectedId: string | null;
  names: Record<string, string>;
  edit: boolean;
  total: number;
  onSelect: (id: string) => void;
  onUpdate: (id: string, patch: OverlayPatch, group?: string) => void;
  onRemove: (id: string) => void;
}) {
  const { overlays, edit } = props;
  const o = overlays.find((x) => x.id === props.selectedId) ?? null;
  const range = (label: string, value: number, min: number, max: number, step: number, show: string, key: keyof OverlayPatch) => (
    <label className="grid grid-cols-[5.5rem_minmax(0,1fr)_3rem] items-center gap-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={!edit}
        data-testid={`overlay-${key}`}
        onChange={(e) => o && props.onUpdate(o.id, { [key]: Number(e.target.value) }, `ov-${key}-${o.id}`)}
        className="accent-[var(--color-primary)]"
      />
      <span className="text-right text-xs tabular-nums text-muted-foreground">{show}</span>
    </label>
  );
  const numberField = (label: string, value: number, key: "startAtS" | "inS" | "outS", max: number) => (
    <label className="grid gap-1 text-[11px] text-muted-foreground">
      {label}
      <input
        type="number"
        step={0.1}
        min={0}
        max={max}
        value={Number(value.toFixed(2))}
        disabled={!edit}
        data-testid={`overlay-${key}`}
        onChange={(e) => o && Number.isFinite(e.target.valueAsNumber) && props.onUpdate(o.id, { [key]: e.target.valueAsNumber }, `ov-${key}-${o.id}`)}
        className="h-8 rounded-md border bg-background px-2 text-sm text-foreground"
      />
    </label>
  );
  return (
    <section className="grid gap-2 rounded-lg border p-2" aria-labelledby="ov-title" data-testid="overlay-panel">
      <h2 id="ov-title" className="text-sm font-semibold">
        Sobreposições (trilhas 2 e 3)
      </h2>
      {overlays.length === 0 ? (
        <p className="text-xs text-muted-foreground">Use o botão “Sobrepor” de um vídeo da Biblioteca para colocá-lo por cima do vídeo principal a partir do cursor.</p>
      ) : (
        <ul className="grid gap-1" aria-label="Clipes da 2ª trilha">
          {overlays.map((x, i) => (
            <li key={x.id}>
              <button
                type="button"
                onClick={() => props.onSelect(x.id)}
                aria-pressed={x.id === o?.id}
                className={cn("w-full truncate rounded-md border px-2 py-1 text-left text-xs", x.id === o?.id ? "border-primary bg-primary/10" : "hover:bg-accent")}
              >
                {i + 1}. {props.names[x.mediaId] ?? "Vídeo"} · Trilha {x.track ?? 2} · {x.layout === "pip" ? "PiP" : "Tela dividida"} · {fmt(x.startAtS)}–{fmt(overlayEnd(x))}
                {x.startAtS >= props.total ? " (depois do fim)" : ""}
              </button>
            </li>
          ))}
        </ul>
      )}
      {o && (
        <div className="grid gap-2 border-t pt-2">
          <div role="radiogroup" aria-label="Modo da sobreposição" className="grid grid-cols-2 gap-1">
            {(o.track===3?["pip"] as const:["pip", "split"] as const).map((l) => (
              <button
                key={l}
                type="button"
                role="radio"
                aria-checked={o.layout === l}
                disabled={!edit}
                data-testid={`overlay-layout-${l}`}
                onClick={() => props.onUpdate(o.id, { layout: l })}
                className={cn("rounded-md border px-2 py-1 text-xs", o.layout === l ? "border-primary bg-primary/10" : "hover:bg-accent")}
              >
                {l === "pip" ? "Picture-in-Picture" : "Tela dividida"}
              </button>
            ))}
          </div>
          {o.layout === "pip" ? (
            <>
              {range("Horizontal", o.x, 0, 1, 0.01, `${Math.round(o.x * 100)}%`, "x")}
              {range("Vertical", o.y, 0, 1, 0.01, `${Math.round(o.y * 100)}%`, "y")}
              {range("Tamanho", o.size, 0.15, 0.9, 0.01, `${Math.round(o.size * 100)}%`, "size")}
            </>
          ) : (
            <div role="radiogroup" aria-label="Metade da 2ª trilha" className="grid grid-cols-2 gap-1">
              {SPLIT_SIDES.map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={o.side === s}
                  disabled={!edit}
                  data-testid={`overlay-side-${s}`}
                  onClick={() => props.onUpdate(o.id, { side: s })}
                  className={cn("rounded-md border px-2 py-1 text-xs", o.side === s ? "border-primary bg-primary/10" : "hover:bg-accent")}
                >
                  {SIDE_LABEL[s]}
                </button>
              ))}
            </div>
          )}
          {range("Rotação",o.rotation??0,-180,180,1,`${o.rotation??0}°`,"rotation")}
          {range("Opacidade",o.opacity??1,0,1,.01,`${Math.round((o.opacity??1)*100)}%`,"opacity")}
          {range("Zoom", o.zoom, 1, 3, 0.05, `${Math.round(o.zoom * 100)}%`, "zoom")}
          {range("Enquadrar", o.offsetX, -1, 1, 0.05, `${Math.round(o.offsetX * 100)}`, "offsetX")}
          <div className="grid grid-cols-3 gap-2">
            {numberField("Começa em (s)", o.startAtS, "startAtS", props.total)}
            {numberField("Início no vídeo", o.inS, "inS", o.sourceDurationS)}
            {numberField("Fim no vídeo", o.outS, "outS", o.sourceDurationS)}
          </div>
          <p className="text-[11px] text-muted-foreground">Duração: {overlayDuration(o).toFixed(1)} s</p>
          {range("Volume", o.volume, 0, 2, 0.05, `${Math.round(o.volume * 100)}%`, "volume")}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={o.muted} disabled={!edit} onChange={(e) => props.onUpdate(o.id, { muted: e.target.checked })} data-testid="overlay-muted" />
            Sem som
          </label>
          <Button type="button" variant="outline" size="sm" disabled={!edit} onClick={() => props.onRemove(o.id)} data-testid="overlay-remove">
            <Trash2 aria-hidden /> Remover da 2ª trilha
          </Button>
        </div>
      )}
    </section>
  );
}
