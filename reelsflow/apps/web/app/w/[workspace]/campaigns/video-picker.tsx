"use client";
import { useMemo, useState } from "react";
import { PLATFORMS, PLATFORM_LABELS, type Compatibility } from "@reelsflow/domain";
import { MediaPicker, type PickerItem } from "@/components/media/media-picker";

export type PickerVideo = {
  id: string;
  name: string;
  duration_ms: number | null;
  size_bytes?: number | null;
  compatibility: unknown;
  thumbUrl: string | null;
  created_at: string;
};

/** Seleção de vídeos prontos (envia `media[]` na ordem de seleção) — usa o seletor de mídia compartilhado. */
export function VideoPicker({ videos, error, exclude = [], initialSelected = [] }: { videos: PickerVideo[]; error?: string; exclude?: string[]; initialSelected?: string[] }) {
  // Pré-seleção (ex.: "Agendar" a partir de um Card Editorial pronto); só ids existentes na lista.
  const [selected, setSelected] = useState<string[]>(() => initialSelected.filter((id) => videos.some((v) => v.id === id)));
  const items = useMemo<PickerItem[]>(
    () =>
      videos
        .filter((v) => !exclude.includes(v.id))
        .map((v) => {
          const compat = v.compatibility as Compatibility | null;
          const blocked = PLATFORMS.filter((p) => compat?.platforms?.[p]?.status === "error").map((p) => PLATFORM_LABELS[p]);
          return {
            id: v.id,
            name: v.name,
            kind: "video",
            durationMs: v.duration_ms,
            sizeBytes: v.size_bytes ?? null,
            createdAt: v.created_at,
            thumbUrl: v.thumbUrl,
            note: blocked.length ? `Incompatível: ${blocked.join(", ")}` : null,
          };
        }),
    [videos, exclude],
  );
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <div className="grid gap-2">
      {selected.map((id) => (
        <input key={id} type="hidden" name="media" value={id} />
      ))}
      <MediaPicker
        items={items}
        selected={selected}
        onToggle={toggle}
        multiple
        ordered
        label="Vídeos prontos"
        searchPlaceholder="Buscar vídeos prontos…"
        emptyText="Nenhum vídeo pronto disponível. Envie vídeos e aguarde a análise."
        listClassName="rounded-lg border p-1.5 sm:max-h-[26rem] sm:grid-cols-2 sm:overflow-y-auto xl:grid-cols-3"
        pageSize={12}
        toolbar={(shown) => {
          const allShown = shown.length > 0 && shown.every((id) => selected.includes(id));
          return (
            <button
              type="button"
              className="h-8 rounded-md px-2 text-sm text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => setSelected(allShown ? selected.filter((id) => !shown.includes(id)) : [...new Set([...selected, ...shown])])}
            >
              {allShown ? "Desmarcar resultados" : `Selecionar resultados (${shown.length})`}
            </button>
          );
        }}
      />
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {selected.length} selecionado(s) · a ordem de seleção é usada na “ordem personalizada”
      </p>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
