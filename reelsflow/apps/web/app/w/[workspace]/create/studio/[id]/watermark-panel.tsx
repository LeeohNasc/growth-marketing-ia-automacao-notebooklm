"use client";
import { Trash2 } from "lucide-react";
import {
  WATERMARK_DEFAULT,
  WATERMARK_POSITIONS,
  type StudioWatermark,
  type WatermarkPosition,
} from "@reelsflow/domain";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type LibraryImage = { id: string; name: string };
const POS_LABEL: Record<WatermarkPosition, string> = {
  tl: "Superior esquerdo",
  tr: "Superior direito",
  bl: "Inferior esquerdo",
  br: "Inferior direito",
};

/** Marca d'água: imagem da Biblioteca (logo) num canto do vídeo, igual na prévia e no arquivo final. */
export function WatermarkPanel(props: {
  watermark: StudioWatermark | undefined;
  images: LibraryImage[];
  edit: boolean;
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
  onSet: (wm: Partial<StudioWatermark> | null, group?: string) => void;
}) {
  const { watermark: wm, images, edit } = props;
  const range = (
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    show: string,
    key: "size" | "opacity" | "x" | "y" | "rotation",
  ) => (
    <label className="grid grid-cols-[5rem_minmax(0,1fr)_3rem] items-center gap-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={!edit}
        data-testid={`watermark-${key}`}
        onChange={(e) =>
          props.onSet({ [key]: Number(e.target.value) }, `wm-${key}`)
        }
        className="accent-[var(--color-primary)]"
      />
      <span className="text-right text-xs tabular-nums text-muted-foreground">
        {show}
      </span>
    </label>
  );
  return (
    <section className="grid gap-2 border-t pt-3" aria-labelledby="wm-title">
      <h2 id="wm-title" className="text-sm font-semibold">
        Marca d&apos;água
      </h2>
      {images.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Envie uma imagem (PNG ou JPEG) para a Biblioteca para usar como marca
          d&apos;água.
        </p>
      ) : (
        <label className="grid gap-1 text-sm">
          <span className="text-muted-foreground">Imagem</span>
          <NativeSelect
            value={wm?.mediaId ?? ""}
            disabled={!edit}
            data-testid="watermark-image"
            onChange={(e) =>
              props.onSet(e.target.value ? { mediaId: e.target.value } : null)
            }
          >
            <option value="">Sem marca d&apos;água</option>
            {images.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </NativeSelect>
        </label>
      )}
      {wm && (
        <>
          {props.status === "loading" && (
            <p className="text-xs text-muted-foreground">Carregando imagem…</p>
          )}
          {props.status === "error" && (
            <p role="alert" className="text-xs text-destructive">
              {props.error ?? "Não foi possível carregar a imagem."}
            </p>
          )}
          <div
            role="radiogroup"
            aria-label="Canto da marca d'água"
            className="grid grid-cols-2 gap-1"
          >
            {WATERMARK_POSITIONS.map((p) => (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={!wm.free && wm.position === p}
                disabled={!edit}
                data-testid={`watermark-pos-${p}`}
                onClick={() => props.onSet({ position: p, free: false })}
                className={cn(
                  "rounded-md border px-2 py-1 text-xs",
                  !wm.free && wm.position === p
                    ? "border-primary bg-primary/10"
                    : "hover:bg-accent",
                )}
              >
                {POS_LABEL[p]}
              </button>
            ))}
          </div>
          <label className="flex gap-2 text-xs items-center"><input type="checkbox" checked={wm.free === true} disabled={!edit} onChange={e => props.onSet({free: e.target.checked})} /> Posicionamento livre (imagem sobreposta)</label>
          {wm.free && <>
            {range("Horizontal", wm.x ?? .5, 0, 1, .01, String(Math.round((wm.x ?? .5) * 100)) + "%", "x")}
            {range("Vertical", wm.y ?? .5, 0, 1, .01, String(Math.round((wm.y ?? .5) * 100)) + "%", "y")}
            {range("Rotação", wm.rotation ?? 0, -180, 180, 1, String(wm.rotation ?? 0) + "°", "rotation")}
            <div className="grid grid-cols-2 gap-2">
              <label className="grid gap-1 text-xs">Início (s)<input className="rounded border bg-background px-2 py-1" type="number" min="0" step=".1" disabled={!edit} value={wm.startS ?? 0} onChange={e => props.onSet({startS: Number(e.target.value)})} /></label>
              <label className="grid gap-1 text-xs">Fim (s, vazio = final)<input className="rounded border bg-background px-2 py-1" type="number" min="0.1" step=".1" disabled={!edit} value={wm.endS ?? ""} onChange={e => props.onSet({endS: e.target.value === "" ? undefined : Number(e.target.value)})} /></label>
            </div>
          </>}
          {range(
            "Tamanho",
            wm.size,
            0.06,
            wm.free ? 0.9 : 0.4,
            0.01,
            `${Math.round(wm.size * 100)}%`,
            "size",
          )}
          {range(
            "Opacidade",
            wm.opacity,
            0.1,
            1,
            0.05,
            `${Math.round(wm.opacity * 100)}%`,
            "opacity",
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!edit}
            onClick={() => props.onSet(null)}
            data-testid="watermark-remove"
          >
            <Trash2 aria-hidden /> Remover marca d&apos;água
          </Button>
        </>
      )}
      <p className="text-[11px] text-muted-foreground">
        Padrão: {POS_LABEL[WATERMARK_DEFAULT.position].toLowerCase()},{" "}
        {Math.round(WATERMARK_DEFAULT.size * 100)}% da largura.
      </p>
    </section>
  );
}
