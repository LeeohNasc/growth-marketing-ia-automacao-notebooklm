"use client";
import { Search, Star, X } from "lucide-react";
import { useCallback, useState, useSyncExternalStore } from "react";
import { NativeSelect } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * Creative Studio V3 — favoritos e usados recentemente da biblioteca criativa.
 * Guarda só IDs do catálogo público (filtros, efeitos, estilos…) neste aparelho: nenhum dado de cliente,
 * projeto ou workspace é salvo, então não há o que vazar entre contas.
 */
export type LibraryKind = "filter" | "sfx" | "caption" | "caption-anim" | "transition" | "text-anim" | "text-loop" | "font";
const MAX_RECENT = 8;
const key = (k: LibraryKind) => `zellon:lib:${k}`;
type Prefs = { fav: string[]; recent: string[] };
function read(k: LibraryKind): Prefs {
  try {
    const v = JSON.parse(localStorage.getItem(key(k)) ?? "{}") as Partial<Prefs>;
    const ok = (a: unknown) => (Array.isArray(a) ? a.filter((x): x is string => typeof x === "string" && x.length <= 64).slice(0, 64) : []);
    return { fav: ok(v.fav), recent: ok(v.recent).slice(0, MAX_RECENT) };
  } catch {
    return { fav: [], recent: [] };
  }
}

const EMPTY: Prefs = { fav: [], recent: [] };
const cache = new Map<string, { raw: string | null; v: Prefs }>();
const EVT = "zellon:lib-prefs";
function snapshot(k: LibraryKind): Prefs {
  let raw: string | null = null;
  try { raw = localStorage.getItem(key(k)); } catch { /* bloqueado */ }
  const hit = cache.get(k);
  if (hit && hit.raw === raw) return hit.v;
  const v = raw === null ? EMPTY : read(k);
  cache.set(k, { raw, v });
  return v;
}
const subscribe = (cb: () => void) => {
  window.addEventListener("storage", cb);
  window.addEventListener(EVT, cb);
  return () => { window.removeEventListener("storage", cb); window.removeEventListener(EVT, cb); };
};

export function useLibraryPrefs(kind: LibraryKind, valid: readonly string[]) {
  const p = useSyncExternalStore(subscribe, () => snapshot(kind), () => EMPTY);
  const save = useCallback((next: Prefs) => {
    try { localStorage.setItem(key(kind), JSON.stringify(next)); } catch { /* armazenamento cheio ou bloqueado: só não lembra */ }
    window.dispatchEvent(new Event(EVT));
  }, [kind]);
  const set = new Set(valid);
  const fav = p.fav.filter((x) => set.has(x));
  const recent = p.recent.filter((x) => set.has(x));
  return {
    fav,
    recent,
    isFav: (id: string) => fav.includes(id),
    toggleFav: (id: string) => save({ ...p, fav: p.fav.includes(id) ? p.fav.filter((x) => x !== id) : [...p.fav, id] }),
    touch: (id: string) => save({ ...p, recent: [id, ...p.recent.filter((x) => x !== id)].slice(0, MAX_RECENT) }),
  };
}

/** Busca sem acento e sem diferença de maiúsculas. */
export const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export const matches = (q: string, ...texts: string[]) => !q.trim() || texts.some((t) => fold(t).includes(fold(q.trim())));

export function LibrarySearch({ value, onChange, label, placeholder }: { value: string; onChange: (v: string) => void; label: string; placeholder?: string }) {
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} placeholder={placeholder ?? "Buscar"}
        className="h-11 w-full rounded-md border bg-background pl-8 pr-10 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-search-cancel-button]:hidden" />
      {value && (
        <button type="button" onClick={() => onChange("")} aria-label="Limpar busca" className="absolute right-0 top-0 grid size-11 place-items-center text-muted-foreground hover:text-foreground">
          <X className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );
}

export function FavButton({ on, label, onToggle, className }: { on: boolean; label: string; onToggle: () => void; className?: string }) {
  return (
    <button type="button" aria-pressed={on} aria-label={on ? `Remover ${label} dos favoritos` : `Favoritar ${label}`} title={on ? "Favorito" : "Favoritar"} onClick={onToggle}
      className={cn("grid size-11 shrink-0 place-items-center rounded-md hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", on ? "text-amber-400" : "text-muted-foreground", className)}>
      <Star className={cn("size-4", on && "fill-current")} aria-hidden />
    </button>
  );
}

/**
 * V3.1 — o mesmo seletor nativo de sempre (leve, acessível e familiar no celular), com favoritos e recentes no topo
 * da lista e uma busca opcional para listas longas. Não muda o valor salvo nem a ordem do catálogo: só a apresentação.
 * `neutral` (ex.: "Corte direto", "Nenhuma") nunca vira favorito/recente e fica sempre no começo.
 */
export function LibrarySelect({ kind, options, value, onChange, label, neutral = [], disabled, testId, searchMin = 9 }: {
  kind: LibraryKind;
  options: readonly { id: string; label: string }[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  neutral?: readonly string[];
  disabled?: boolean;
  testId?: string;
  searchMin?: number;
}) {
  const ids = options.map((o) => o.id).filter((id) => !neutral.includes(id));
  const prefs = useLibraryPrefs(kind, ids);
  const [q, setQ] = useState("");
  const [searching, setSearching] = useState(false);
  const byId = new Map(options.map((o) => [o.id, o]));
  const shown = (id: string) => id === value || matches(q, byId.get(id)?.label ?? "", id);
  const fav = prefs.fav.filter(shown);
  const recent = prefs.recent.filter((id) => !prefs.fav.includes(id) && shown(id));
  const rest = ids.filter((id) => !prefs.fav.includes(id) && !recent.includes(id) && shown(id));
  const opt = (id: string) => <option key={id} value={id}>{byId.get(id)!.label}</option>;
  const name = byId.get(value)?.label ?? value;
  const canFav = !neutral.includes(value) && byId.has(value);
  return (
    <div className="grid gap-1.5" data-library-select={kind}>
      <div className="flex items-center gap-1">
        <NativeSelect aria-label={label} data-testid={testId} value={value} disabled={disabled} className="min-w-0 flex-1"
          onChange={(e) => { const id = e.target.value; if (!neutral.includes(id)) prefs.touch(id); onChange(id); }}>
          {neutral.filter((id) => byId.has(id)).map(opt)}
          {fav.length > 0 && <optgroup label="★ Favoritos">{fav.map(opt)}</optgroup>}
          {recent.length > 0 && <optgroup label="Recentes">{recent.map(opt)}</optgroup>}
          {fav.length + recent.length > 0 ? rest.length > 0 && <optgroup label="Todos">{rest.map(opt)}</optgroup> : rest.map(opt)}
        </NativeSelect>
        {canFav && <FavButton on={prefs.isFav(value)} label={name} onToggle={() => prefs.toggleFav(value)} />}
        {ids.length >= searchMin && (
          <button type="button" aria-label={searching ? "Fechar a busca de opções" : "Buscar opções da lista"} aria-expanded={searching} title="Buscar"
            onClick={() => { setSearching(!searching); setQ(""); }}
            className={cn("grid size-11 shrink-0 place-items-center rounded-md hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", searching ? "text-foreground" : "text-muted-foreground")}>
            <Search className="size-4" aria-hidden />
          </button>
        )}
      </div>
      {searching && (
        <>
          <LibrarySearch value={q} onChange={setQ} label="Buscar opções" placeholder="Digite parte do nome" />
          <p className="text-[11px] text-muted-foreground" aria-live="polite">{ids.filter((id) => matches(q, byId.get(id)!.label, id)).length} resultado(s) na lista acima</p>
        </>
      )}
    </div>
  );
}
