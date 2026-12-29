"use client";
import { useState } from "react";
import { AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, Copy, Plus, Trash2 } from "lucide-react";
import {
  MAX_TEXTS,
  MAX_TEXT_CHARS,
  STUDIO_FONTS,
  TEXT_ANIMS,
  TEXT_ANIM_LABEL,
  TEXT_ANIM_OUT_LABEL,
  TEXT_LOOPS,
  TEXT_LOOP_LABEL,
  MAX_ANIM_S,
  type TextLoop,
  sanitizeText,
  type StudioText,
  type TextAnim,
  formatClock,
} from "@reelsflow/domain";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";
import { FontPicker } from "@/components/creative/font-picker";
import { cn } from "@/lib/utils";

type Patch = Partial<Omit<StudioText, "id">>;

const fmt = (s: number) => formatClock(s, true);

/**
 * Painel "Texto" do Studio: adicionar, listar e editar textos sobrepostos. Toda alteração passa pelas funções puras
 * do domínio (o mesmo desenho na prévia e no arquivo). Emoji não são aceitos nesta versão.
 */
export function TextPanel({
  texts,
  selectedId,
  t,
  total,
  edit,
  fontError,
  onAdd,
  onSelect,
  onUpdate,
  onRemove,
  onDuplicate,
  onLayer,
}: {
  texts: StudioText[];
  selectedId: string | null;
  t: number;
  total: number;
  edit: boolean;
  fontError: string | null;
  onAdd: () => void;
  onSelect: (id: string) => void;
  onUpdate: (id: string, patch: Patch, group?: string) => void;
  onRemove: (id: string) => void;
  onDuplicate: (id: string) => void;
  onLayer: (id: string, dir: 1 | -1) => void;
}) {
  const sel = texts.find((x) => x.id === selectedId) ?? null;
  const [draft, setDraft] = useState(sel?.text ?? "");
  const [emojiNote, setEmojiNote] = useState(false);
  // Trocou o texto selecionado: o rascunho do campo passa a ser o do novo texto (ajuste durante a renderização).
  const [draftFor, setDraftFor] = useState(sel?.id ?? null);
  if ((sel?.id ?? null) !== draftFor) {
    setDraftFor(sel?.id ?? null);
    setDraft(sel?.text ?? "");
    setEmojiNote(false);
  }

  const slider = (label: string, value: number, min: number, max: number, step: number, show: string, onChange: (v: number) => void) => (
    <label className="grid grid-cols-[5rem_minmax(0,1fr)_3rem] items-center gap-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} disabled={!edit} onChange={(e) => onChange(Number(e.target.value))} className="accent-[var(--color-primary)]" />
      <span className="text-right text-xs tabular-nums text-muted-foreground">{show}</span>
    </label>
  );
  const color = (label: string, value: string, onChange: (v: string) => void) => (
    <label className="flex items-center justify-between gap-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <input type="color" value={value} disabled={!edit} onChange={(e) => onChange(e.target.value)} className="h-7 w-10 cursor-pointer rounded border bg-transparent" aria-label={label} />
    </label>
  );

  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Textos</h2>
        <Button type="button" size="sm" variant="outline" onClick={onAdd} disabled={!edit || texts.length >= MAX_TEXTS || total <= 0}>
          <Plus className="size-3.5" aria-hidden /> Adicionar texto
        </Button>
      </div>
      {total <= 0 && <p className="text-xs text-muted-foreground">Adicione um clipe antes de colocar textos.</p>}
      {fontError && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
          {fontError}
        </p>
      )}

      {texts.length > 0 && (
        <ul className="grid gap-1" aria-label="Textos do projeto">
          {texts.map((x) => (
            <li key={x.id}>
              <button
                type="button"
                onClick={() => onSelect(x.id)}
                aria-pressed={x.id === selectedId}
                className={cn(
                  "grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md border px-2 py-1.5 text-left text-xs",
                  x.id === selectedId ? "border-primary bg-primary/15" : "hover:bg-accent",
                )}
              >
                <span className="truncate" style={{ fontFamily: `"${STUDIO_FONTS[x.font].family}"` }}>
                  {x.text.replace(/\n/g, " ")}
                </span>
                <span className="tabular-nums text-muted-foreground">
                  {fmt(x.startS)}–{fmt(x.endS)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {sel && (
        <fieldset className="grid gap-3 rounded-lg border p-2.5" disabled={!edit} aria-label="Texto selecionado">
          <legend className="sr-only">Texto selecionado</legend>
          <label className="grid gap-1 text-xs">
            <span className="flex justify-between text-muted-foreground">
              Texto <span className="tabular-nums">{draft.length}/{MAX_TEXT_CHARS}</span>
            </span>
            <textarea
              value={draft}
              rows={3}
              maxLength={MAX_TEXT_CHARS}
              aria-label="Conteúdo do texto"
              className="min-h-16 resize-y rounded-md border bg-background px-2 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onChange={(e) => {
                const { text, removedEmoji } = sanitizeText(e.target.value);
                setDraft(text);
                setEmojiNote(removedEmoji);
                if (text.trim()) onUpdate(sel.id, { text }, `text-${sel.id}`);
              }}
            />
            {emojiNote && <span className="text-[11px] text-muted-foreground">Emoji ainda não são aceitos nos textos e foram removidos.</span>}
            {!draft.trim() && <span className="text-[11px] text-destructive">O texto não pode ficar vazio (use Excluir para remover).</span>}
          </label>

          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-1 text-[11px] text-muted-foreground">
              Fonte
              <FontPicker
                value={sel.font}
                onChange={(f) => {
                  const ws = STUDIO_FONTS[f].weights as readonly number[];
                  const weight = ws.reduce((best, w) => (Math.abs(w - sel.weight) < Math.abs(best - sel.weight) ? w : best), ws[0]!);
                  onUpdate(sel.id, { font: f, weight });
                }}
              />
            </div>
            <label className="grid gap-1 text-[11px] text-muted-foreground">
              Peso
              <NativeSelect aria-label="Peso da fonte" value={sel.weight} disabled={STUDIO_FONTS[sel.font].weights.length < 2} onChange={(e) => onUpdate(sel.id, { weight: Number(e.target.value) })}>
                {STUDIO_FONTS[sel.font].weights.map((w) => (
                  <option key={w} value={w}>
                    {w === 400 ? "Normal" : w === 700 ? "Negrito" : "Extra"}
                  </option>
                ))}
              </NativeSelect>
            </label>
          </div>

          {slider("Tamanho", sel.size, 0.02, 0.3, 0.005, `${Math.round(sel.size * 1000) / 10}%`, (v) => onUpdate(sel.id, { size: v }, `size-${sel.id}`))}
          {slider("Largura", sel.maxWidth, 0.2, 1, 0.01, `${Math.round(sel.maxWidth * 100)}%`, (v) => onUpdate(sel.id, { maxWidth: v }, `w-${sel.id}`))}
          {slider("Horizontal", sel.x, 0, 1, 0.005, `${Math.round(sel.x * 100)}%`, (v) => onUpdate(sel.id, { x: v }, `pos-${sel.id}`))}
          {slider("Vertical", sel.y, 0, 1, 0.005, `${Math.round(sel.y * 100)}%`, (v) => onUpdate(sel.id, { y: v }, `pos-${sel.id}`))}

          <div role="radiogroup" aria-label="Alinhamento" className="flex gap-1">
            {(
              [
                ["left", AlignLeft, "Alinhar à esquerda"],
                ["center", AlignCenter, "Centralizar"],
                ["right", AlignRight, "Alinhar à direita"],
              ] as const
            ).map(([a, Icon, label]) => (
              <button
                key={a}
                type="button"
                role="radio"
                aria-checked={sel.align === a}
                aria-label={label}
                onClick={() => onUpdate(sel.id, { align: a })}
                className={cn("grid size-8 place-items-center rounded-md border", sel.align === a ? "border-primary bg-primary/15" : "hover:bg-accent")}
              >
                <Icon className="size-4" aria-hidden />
              </button>
            ))}
          </div>

          {color("Cor do texto", sel.color, (v) => onUpdate(sel.id, { color: v }, `color-${sel.id}`))}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={!!sel.stroke} onChange={(e) => onUpdate(sel.id, { stroke: e.target.checked ? { color: "#000000", width: 0.08 } : null })} />
            Contorno
          </label>
          {sel.stroke && (
            <>
              {color("Cor do contorno", sel.stroke.color, (v) => onUpdate(sel.id, { stroke: { ...sel.stroke!, color: v } }, `sc-${sel.id}`))}
              {slider("Espessura", sel.stroke.width, 0.01, 0.3, 0.01, `${Math.round(sel.stroke.width * 100)}%`, (v) => onUpdate(sel.id, { stroke: { ...sel.stroke!, width: v } }, `sw-${sel.id}`))}
            </>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={sel.shadow} onChange={(e) => onUpdate(sel.id, { shadow: e.target.checked })} />
            Sombra
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={!!sel.box} onChange={(e) => onUpdate(sel.id, { box: e.target.checked ? { color: "#000000", opacity: 0.6 } : null })} />
            Tarja atrás do texto
          </label>
          {sel.box && (
            <>
              {color("Cor da tarja", sel.box.color, (v) => onUpdate(sel.id, { box: { ...sel.box!, color: v } }, `bc-${sel.id}`))}
              {slider("Opacidade", sel.box.opacity, 0.05, 1, 0.05, `${Math.round(sel.box.opacity * 100)}%`, (v) => onUpdate(sel.id, { box: { ...sel.box!, opacity: v } }, `bo-${sel.id}`))}
            </>
          )}

          <div className="grid grid-cols-2 gap-2">
            {(["animIn", "animOut"] as const).map((k) => (
              <label key={k} className="grid gap-1 text-[11px] text-muted-foreground">
                {k === "animIn" ? "Entrada" : "Saída"}
                <NativeSelect aria-label={k === "animIn" ? "Animação de entrada" : "Animação de saída"} value={sel[k]} onChange={(e) => onUpdate(sel.id, { [k]: e.target.value as TextAnim })}>
                  {TEXT_ANIMS.map((a) => (
                    <option key={a} value={a}>
                      {(k === "animOut" && TEXT_ANIM_OUT_LABEL[a]) || TEXT_ANIM_LABEL[a]}
                    </option>
                  ))}
                </NativeSelect>
              </label>
            ))}
            <label className="col-span-2 grid gap-1 text-[11px] text-muted-foreground">
              Contínua (durante todo o texto)
              <NativeSelect aria-label="Animação contínua" value={sel.animLoop ?? "none"} onChange={(e) => onUpdate(sel.id, { animLoop: e.target.value === "none" ? undefined : (e.target.value as TextLoop) })}>
                {TEXT_LOOPS.map((a) => (
                  <option key={a} value={a}>
                    {TEXT_LOOP_LABEL[a]}
                  </option>
                ))}
              </NativeSelect>
            </label>
          </div>
          {(sel.animIn !== "none" || sel.animOut !== "none") &&
            slider("Duração da animação", sel.animS, 0.1, MAX_ANIM_S, 0.1, `${sel.animS.toFixed(1)} s`, (v) => onUpdate(sel.id, { animS: v }, `anim-${sel.id}`))}
          {(sel.animIn !== "none" || sel.animOut !== "none") && sel.animS > (sel.endS - sel.startS) / 2 && (
            <p className="text-[11px] text-muted-foreground">O texto dura {(sel.endS - sel.startS).toFixed(1)} s: a animação usa no máximo metade ({((sel.endS - sel.startS) / 2).toFixed(1)} s) em cada ponta.</p>
          )}

          <div className="grid gap-1.5 text-xs">
            <span className="text-muted-foreground">
              Na linha do tempo: {fmt(sel.startS)} a {fmt(sel.endS)} ({(sel.endS - sel.startS).toFixed(1)} s)
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              <Button type="button" size="sm" variant="outline" onClick={() => onUpdate(sel.id, { startS: t, endS: Math.max(t + 0.2, sel.endS) })}>
                Começar aqui
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={t <= sel.startS + 0.2} onClick={() => onUpdate(sel.id, { endS: t })}>
                Terminar aqui
              </Button>
            </div>
            {sel.startS >= total && <span className="text-destructive">Este texto começa depois do fim do vídeo e não vai aparecer.</span>}
          </div>

          <div className="flex flex-wrap gap-1.5">
            <Button type="button" size="sm" variant="ghost" onClick={() => onLayer(sel.id, 1)} aria-label="Trazer para frente">
              <ArrowUp className="size-3.5" aria-hidden /> Frente
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => onLayer(sel.id, -1)} aria-label="Mandar para trás">
              <ArrowDown className="size-3.5" aria-hidden /> Trás
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => onDuplicate(sel.id)} disabled={texts.length >= MAX_TEXTS}>
              <Copy className="size-3.5" aria-hidden /> Duplicar
            </Button>
            <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => onRemove(sel.id)}>
              <Trash2 className="size-3.5" aria-hidden /> Excluir
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">Arraste o texto na prévia para posicionar. Com a prévia em foco, as setas movem 1% (Shift: 5%).</p>
        </fieldset>
      )}
      <p className="text-[11px] text-muted-foreground">Fontes de licença aberta (SIL OFL 1.1), embutidas no vídeo exportado.</p>
    </div>
  );
}
