"use client";
import { useId, useMemo, useState, useSyncExternalStore } from "react";
import { Check, Film, ImageIcon, Music, Search } from "lucide-react";
import { formatBytes, formatDuration, mediaDisplayNames } from "@reelsflow/domain";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/format";

export type PickerItem = {
  id: string;
  name: string;
  kind: "video" | "image" | "audio";
  durationMs?: number | null;
  sizeBytes?: number | null;
  createdAt?: string | null;
  thumbUrl?: string | null;
  /** Motivo pelo qual o item não pode ser escolhido agora (ex.: "Analisando…"); null/ausente = disponível. */
  unavailable?: string | null;
  /** Observação curta exibida em destaque (ex.: incompatível com uma rede). */
  note?: string | null;
};

const noopSubscribe = () => () => {};
const KIND_LABEL = { video: "Vídeos", image: "Imagens", audio: "Áudios" } as const;
const norm = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/**
 * Seletor de mídia da Biblioteca, compartilhado (Auto Clips, campanhas…): busca, filtro por tipo, miniatura, duração,
 * tamanho, data e nomes repetidos diferenciados. Seleção única ou múltipla (ordenada). Cada item é um botão com
 * aria-pressed; o estado selecionado também é visível (borda, marca e número da ordem).
 */
export function MediaPicker({
  items,
  selected,
  onToggle,
  multiple = false,
  ordered = false,
  label,
  searchPlaceholder = "Buscar por nome…",
  searchLabel,
  emptyText = "Nenhum arquivo na Biblioteca.",
  disabled = false,
  toolbar,
  listClassName,
  testId,
  pageSize,
}: {
  items: PickerItem[];
  selected: string[];
  onToggle: (id: string) => void;
  multiple?: boolean;
  ordered?: boolean;
  label: string;
  searchPlaceholder?: string;
  /** Rótulo acessível da busca (padrão: o placeholder sem reticências). */
  searchLabel?: string;
  emptyText?: string;
  disabled?: boolean;
  /** Ações extras ao lado da busca (ex.: Selecionar exibidos). Recebe os ids filtrados. */
  toolbar?: (shownIds: string[]) => React.ReactNode;
  listClassName?: string;
  testId?: string;
  /** Exibe N itens por vez com "Mostrar mais" (evita listas longas e rolagens internas no celular). */
  pageSize?: number;
}) {
  const sid = useId();
  const [q, setQ] = useState("");
  const kinds = useMemo(() => [...new Set(items.map((i) => i.kind))], [items]);
  const [kind, setKind] = useState<"all" | PickerItem["kind"]>("all");
  const [limit, setLimit] = useState(pageSize ?? Infinity);
  // A data depende do fuso do navegador: só é formatada depois de montar (evita divergência com o HTML do servidor).
  const mounted = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const names = useMemo(() => mediaDisplayNames(items), [items]);
  const shown = useMemo(() => {
    const t = norm(q.trim());
    return items.filter((i) => (kind === "all" || i.kind === kind) && (!t || norm(names.get(i.id) ?? i.name).includes(t)));
  }, [items, q, kind, names]);

  return (
    <div className="grid min-w-0 gap-2" data-testid={testId}>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`${sid}-q`} className="sr-only">
          {searchLabel ?? searchPlaceholder.replace(/…$/, "")}
        </label>
        <div className="relative min-w-[10rem] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            id={`${sid}-q`}
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={searchPlaceholder}
            className="h-9 w-full rounded-md border border-input bg-background pl-8 pr-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        {kinds.length > 1 && (
          <div role="group" aria-label="Filtrar por tipo" className="flex gap-1">
            {(["all", ...kinds] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={cn(
                  "h-8 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  kind === k ? "border-primary bg-primary/10 text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                {k === "all" ? "Todos" : KIND_LABEL[k]}
              </button>
            ))}
          </div>
        )}
        {toolbar?.(shown.map((i) => i.id))}
      </div>
      <p className="sr-only" aria-live="polite">
        {shown.length} {shown.length === 1 ? "arquivo exibido" : "arquivos exibidos"}
        {multiple ? `, ${selected.length} selecionado(s)` : ""}
      </p>
      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">{emptyText}</p>
      ) : (
        <ul className={cn("grid gap-1", listClassName)} aria-label={label}>
          {shown.slice(0, limit).map((it) => {
            const pos = selected.indexOf(it.id);
            const on = pos >= 0;
            const name = names.get(it.id) ?? it.name;
            const meta = [
              it.kind === "image" ? "Imagem" : it.durationMs ? formatDuration(it.durationMs) : it.kind === "audio" ? "Áudio" : null,
              it.sizeBytes ? formatBytes(it.sizeBytes) : null,
              mounted && it.createdAt ? formatDate(it.createdAt) : null,
            ].filter(Boolean);
            const KindIcon = it.kind === "image" ? ImageIcon : it.kind === "audio" ? Music : Film;
            return (
              <li key={it.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => (multiple || !on ? onToggle(it.id) : undefined)}
                  disabled={disabled || Boolean(it.unavailable)}
                  aria-pressed={on}
                  aria-label={`${name}${meta.length ? `, ${meta.join(", ")}` : ""}${it.unavailable ? `, ${it.unavailable}` : ""}${on && ordered ? `, posição ${pos + 1}` : ""}`}
                  className={cn(
                    "flex w-full min-w-0 items-center gap-2.5 rounded-lg border p-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed",
                    on ? "border-primary bg-primary/10" : "border-transparent hover:bg-muted/60",
                    it.unavailable && "opacity-60",
                  )}
                >
                  <span className="relative grid h-11 w-[4.5rem] shrink-0 place-items-center overflow-hidden rounded bg-muted">
                    {it.thumbUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- URL assinada temporária
                      <img src={it.thumbUrl} alt="" loading="lazy" className="size-full object-cover" />
                    ) : (
                      <KindIcon className="size-4 text-muted-foreground" aria-hidden />
                    )}
                  </span>
                  <span className="min-w-0 flex-1" aria-hidden>
                    <span className="block truncate text-sm font-medium" title={name}>
                      {name}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground">{it.unavailable ?? meta.join(" · ")}</span>
                    {it.note && <span className="block truncate text-[11px] text-warning">{it.note}</span>}
                  </span>
                  {on &&
                    (ordered ? (
                      <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
                        {pos + 1}
                      </span>
                    ) : (
                      <Check className="size-4 shrink-0 text-primary" aria-hidden />
                    ))}
                </button>
              </li>
            );
          })}
          {!shown.length && <li className="p-2 text-xs text-muted-foreground">Nenhum arquivo com esse filtro.</li>}
        </ul>
      )}
      {shown.length > limit && (
        <button
          type="button"
          onClick={() => setLimit((n) => n + (pageSize ?? 12))}
          className="h-9 w-full rounded-md text-sm font-medium text-primary hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Mostrar mais ({shown.length - limit} restantes)
        </button>
      )}
    </div>
  );
}
