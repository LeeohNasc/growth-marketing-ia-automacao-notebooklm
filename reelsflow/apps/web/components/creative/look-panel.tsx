"use client";
/**
 * Creative Library — painel de cor compartilhado pelos quatro editores: galeria dos 30 filtros (miniaturas reais do
 * quadro atual, calculadas com o MESMO processamento do arquivo final), intensidade, 15 ajustes, antes/depois,
 * restaurar e escopo (trecho selecionado ou vídeo inteiro). Não guarda estado: o editor é a fonte da verdade.
 */
import { useEffect, useRef, useState } from "react";
import { RotateCcw, SplitSquareHorizontal } from "lucide-react";
import {
  ADJUST_RANGE,
  COLOR_PRESETS,
  FILTER_CATEGORIES,
  FILTER_IDS,
  NEUTRAL_COLOR,
  applyColorLut,
  buildColorLut,
  isNeutralColor,
  normalizeColor,
  resetAdjust,
  type ClipColor,
  type ColorAdjustKey,
  type ColorPreset,
  type FilterCategory,
} from "@reelsflow/domain";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { FavButton, LibrarySearch, matches, useLibraryPrefs } from "./library-prefs";

export const ADJUST_GROUPS: { label: string; keys: { key: ColorAdjustKey; label: string }[] }[] = [
  {
    label: "Luz",
    keys: [
      { key: "exposure", label: "Exposição" },
      { key: "brightness", label: "Brilho" },
      { key: "contrast", label: "Contraste" },
      { key: "highlights", label: "Realces" },
      { key: "shadows", label: "Sombras" },
      { key: "whites", label: "Brancos" },
      { key: "blacks", label: "Pretos" },
    ],
  },
  {
    label: "Cor",
    keys: [
      { key: "saturation", label: "Saturação" },
      { key: "vibrance", label: "Vibração" },
      { key: "temperature", label: "Temperatura" },
      { key: "tint", label: "Matiz" },
    ],
  },
  {
    label: "Efeitos",
    keys: [
      { key: "fade", label: "Esmaecer" },
      { key: "vignette", label: "Vinheta" },
      { key: "grain", label: "Grão" },
      { key: "sharpness", label: "Nitidez" },
    ],
  },
];

const THUMB_W = 72;
const THUMB_H = 96;

/** Quadro neutro de referência quando ainda não há imagem (pele, céu, verde e sombras). */
function referenceFrame(): ImageData {
  const d = new ImageData(THUMB_W, THUMB_H);
  for (let y = 0; y < THUMB_H; y++)
    for (let x = 0; x < THUMB_W; x++) {
      const i = (y * THUMB_W + x) * 4;
      const t = y / THUMB_H;
      const sky: [number, number, number] = [110 + 60 * t, 160 + 40 * t, 220];
      const skin: [number, number, number] = [214, 160, 128];
      const grass: [number, number, number] = [70, 130 - 40 * t, 60];
      const c = t < 0.45 ? sky : Math.hypot(x - THUMB_W / 2, y - THUMB_H * 0.62) < 16 ? skin : grass;
      const shade = 0.55 + 0.45 * (x / THUMB_W);
      d.data[i] = c[0] * shade;
      d.data[i + 1] = c[1] * shade;
      d.data[i + 2] = c[2] * shade;
      d.data[i + 3] = 255;
    }
  return d;
}

/** Recorta (cover) a fonte para o tamanho da miniatura. */
function grab(src: CanvasImageSource & { width?: number; height?: number; videoWidth?: number; videoHeight?: number }): ImageData | null {
  const w = src.videoWidth || (src.width as number) || 0;
  const h = src.videoHeight || (src.height as number) || 0;
  if (!w || !h) return null;
  const c = document.createElement("canvas");
  c.width = THUMB_W;
  c.height = THUMB_H;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  const s = Math.max(THUMB_W / w, THUMB_H / h);
  const dw = w * s;
  const dh = h * s;
  try {
    ctx.drawImage(src, (THUMB_W - dw) / 2, (THUMB_H - dh) / 2, dw, dh);
    return ctx.getImageData(0, 0, THUMB_W, THUMB_H);
  } catch {
    return null; // origem sem CORS: usa o quadro de referência
  }
}

function FilterThumb({ base, preset, intensity }: { base: ImageData; preset: ColorPreset; intensity: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const img = new ImageData(new Uint8ClampedArray(base.data), base.width, base.height);
    const lut = buildColorLut({ ...NEUTRAL_COLOR, preset, intensity });
    if (lut) applyColorLut(img.data, img.width, lut);
    c.getContext("2d")?.putImageData(img, 0, 0);
  }, [base, preset, intensity]);
  return <canvas ref={ref} width={THUMB_W} height={THUMB_H} className="h-auto w-full rounded-md bg-muted" aria-hidden />;
}

export type LookScope = { label: string; onApplyAll: () => void; disabled?: boolean } | null;

export function LookPanel({
  value,
  onChange,
  source,
  sourceKey,
  disabled,
  compare,
  onCompare,
  scope,
  note,
}: {
  value: ClipColor | null | undefined;
  /** `group` agrupa alterações contínuas (arrastar o controle) num único passo de desfazer, quando o editor suporta. */
  onChange: (next: ClipColor | null, group?: string) => void;
  /** Quadro atual para as miniaturas (vídeo, imagem ou canvas). */
  source?: (() => CanvasImageSource | null) | null;
  /** Muda quando o quadro de referência muda (ex.: clipe selecionado). */
  sourceKey?: string;
  disabled?: boolean;
  compare?: boolean;
  onCompare?: (on: boolean) => void;
  /** Botão "aplicar a todo o vídeo" (quando o editor trabalha por trecho). */
  scope?: LookScope;
  note?: string;
}) {
  const cur = value ?? NEUTRAL_COLOR;
  const [cat, setCat] = useState<FilterCategory | "fav" | "recent">(() => COLOR_PRESETS[cur.preset]?.category ?? "natural");
  const [q, setQ] = useState("");
  const prefs = useLibraryPrefs("filter", FILTER_IDS);
  const [base, setBase] = useState<ImageData | null>(null);
  const sourceRef = useRef(source);
  useEffect(() => {
    sourceRef.current = source;
  });
  // Miniaturas: lê o quadro atual uma vez por clipe/mídia (não a cada renderização), fora do ciclo de render.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const s = sourceRef.current?.();
      setBase((s && grab(s as never)) || referenceFrame());
    });
    return () => cancelAnimationFrame(id);
  }, [sourceKey]);
  const catLabel = (c: FilterCategory | null) => FILTER_CATEGORIES.find((x) => x.id === c)?.label ?? "";
  const list: ColorPreset[] = q.trim()
    ? FILTER_IDS.filter((id) => matches(q, COLOR_PRESETS[id].label, catLabel(COLOR_PRESETS[id].category)))
    : cat === "fav" ? FILTER_IDS.filter((id) => prefs.fav.includes(id))
    : cat === "recent" ? prefs.recent.filter((id): id is ColorPreset => (FILTER_IDS as readonly string[]).includes(id))
    : FILTER_IDS.filter((id) => COLOR_PRESETS[id].category === cat);
  const set = (next: ClipColor, group?: string) => onChange(normalizeColor(next) ?? null, group);
  const pick = (id: ColorPreset) => {
    if (id !== "none") prefs.touch(id);
    set({ ...cur, preset: id, intensity: cur.preset === "none" || cur.preset === id ? cur.intensity || 1 : cur.intensity });
  };
  const neutral = isNeutralColor(value);
  const adjustNeutral = isNeutralColor({ ...NEUTRAL_COLOR, adjust: cur.adjust });

  return (
    <fieldset className="grid gap-3" disabled={disabled} data-creative-look>
      <legend className="sr-only">Filtros e ajustes de imagem</legend>
      <LibrarySearch value={q} onChange={setQ} label="Buscar filtro" placeholder="Buscar filtro (ex.: vintage, frio)" />
      <div className={cn("flex flex-wrap gap-1", q.trim() && "hidden")} role="tablist" aria-label="Categorias de filtro">
        {([{ id: "fav", label: `★ Favoritos (${prefs.fav.length})` }, { id: "recent", label: "Recentes" }] as const).map((c) => (
          <button key={c.id} type="button" role="tab" aria-selected={cat === c.id} onClick={() => setCat(c.id)}
            className={cn("min-h-8 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", cat === c.id ? "border-primary bg-primary/15 text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground")}>
            {c.label}
          </button>
        ))}
        {FILTER_CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={cat === c.id}
            onClick={() => setCat(c.id)}
            className={cn(
              "min-h-8 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              cat === c.id ? "border-primary bg-primary/15 text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            {c.label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Filtro">
        <FilterButton id="none" active={cur.preset === "none"} base={base} onPick={() => set({ ...cur, preset: "none", intensity: 1 })} />
        {list.map((id) => (
          <FilterButton key={id} id={id} active={cur.preset === id} base={base} onPick={() => pick(id)} />
        ))}
      </div>
      {list.length === 0 && (
        <p className="text-xs text-muted-foreground">{q.trim() ? "Nenhum filtro com esse nome." : cat === "fav" ? "Escolha um filtro e toque na estrela para guardá-lo aqui." : "Os filtros que você usar aparecem aqui."}</p>
      )}
      {cur.preset !== "none" && (
        <div className="-mb-2 flex items-center justify-between gap-2 text-xs">
          <span className="font-medium">{COLOR_PRESETS[cur.preset].label}</span>
          <FavButton on={prefs.isFav(cur.preset)} label={COLOR_PRESETS[cur.preset].label} onToggle={() => prefs.toggleFav(cur.preset)} />
        </div>
      )}
      <Range
        label="Intensidade"
        value={cur.intensity}
        min={0}
        max={1}
        show={`${Math.round(cur.intensity * 100)}%`}
        disabled={disabled || cur.preset === "none"}
        onChange={(v) => set({ ...cur, intensity: v }, "look-intensity")}
      />
      <details className="group rounded-lg border" open>
        <summary className="cursor-pointer select-none px-2.5 py-1.5 text-xs font-semibold">Ajustes de imagem (15)</summary>
        <div className="grid gap-3 px-2.5 pb-2.5">
          {ADJUST_GROUPS.map((g) => (
            <div key={g.label} className="grid gap-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{g.label}</p>
              {g.keys.map(({ key, label }) => {
                const [lo, hi] = ADJUST_RANGE[key];
                const v = (cur.adjust as Record<string, number | undefined>)[key] ?? 0;
                return (
                  <Range
                    key={key}
                    label={label}
                    value={v}
                    min={lo}
                    max={hi}
                    show={`${v > 0 && lo < 0 ? "+" : ""}${Math.round(v * 100)}`}
                    disabled={disabled}
                    onChange={(n) => set({ ...cur, adjust: { ...cur.adjust, [key]: n } }, `look-${key}`)}
                    onReset={() => set({ ...cur, adjust: { ...cur.adjust, [key]: 0 } })}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </details>
      <div className="flex flex-wrap gap-1.5">
        {onCompare && (
          <Button type="button" size="sm" variant={compare ? "secondary" : "outline"} aria-pressed={Boolean(compare)} disabled={neutral && !compare} onClick={() => onCompare(!compare)}>
            <SplitSquareHorizontal /> Antes/depois
          </Button>
        )}
        <Button type="button" size="sm" variant="ghost" disabled={disabled || adjustNeutral} onClick={() => onChange(resetAdjust(cur) ?? null)}>
          <RotateCcw /> Restaurar ajustes
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={disabled || neutral} onClick={() => onChange(null)}>
          <RotateCcw /> Original
        </Button>
        {scope && (
          <Button type="button" size="sm" variant="outline" disabled={disabled || scope.disabled} onClick={scope.onApplyAll}>
            {scope.label}
          </Button>
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">{note ?? "A prévia usa o mesmo cálculo do arquivo exportado. A mídia original não é alterada."}</p>
    </fieldset>
  );
}

function FilterButton({ id, active, base, onPick }: { id: ColorPreset; active: boolean; base: ImageData | null; onPick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      title={COLOR_PRESETS[id].label}
      onClick={onPick}
      data-filter={id}
      className={cn(
        "grid gap-1 rounded-lg border p-1 text-[10px] font-medium leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
        active ? "border-primary bg-primary/15 text-foreground" : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      {base ? <FilterThumb base={base} preset={id} intensity={1} /> : <span className="aspect-[3/4] rounded-md bg-muted" />}
      <span className="truncate">{COLOR_PRESETS[id].label}</span>
    </button>
  );
}

function Range({ label, value, min, max, show, disabled, onChange, onReset }: { label: string; value: number; min: number; max: number; show: string; disabled?: boolean; onChange: (v: number) => void; onReset?: () => void }) {
  return (
    <label className="grid grid-cols-[5.5rem_minmax(0,1fr)_2.75rem] items-center gap-2 text-xs" onDoubleClick={onReset}>
      <span className="text-muted-foreground">{label}</span>
      <input type="range" min={min} max={max} step={0.01} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} className="accent-[var(--color-primary)]" aria-valuetext={show} />
      <span className="text-right tabular-nums text-muted-foreground">{show}</span>
    </label>
  );
}
