"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useActionState, useEffect, useMemo, useState, useTransition } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  CheckSquare,
  Clock3,
  Film,
  FolderClosed,
  FolderOpen,
  FolderPlus,
  ImageIcon,
  LayoutGrid,
  List,
  Loader2,
  Music,
  Plus,
  RotateCcw,
  Search,
  Send,
  Trash2,
  Undo2,
  Upload,
  X,
  type LucideIcon,
  Tag,
} from "lucide-react";
import {
  MEDIA_FAILURE_LABELS,
  MEDIA_STATUS_LABELS,
  PLATFORMS,
  PLATFORM_LABELS,
  aspectLabel,
  formatBytes,
  formatDuration,
  normalizeHashtags,
  type Compatibility,
} from "@reelsflow/domain";
import { CaptionField } from "@/components/caption-field";
import { Field, FormMessage, SubmitButton } from "@/components/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { initialActionState } from "@/lib/action-state";
import type { LibraryItem, LibraryTag } from "@/lib/media";
import { playbackErrorMessage } from "@/lib/media/playback-errors";
import { cn } from "@/lib/utils";
import {
  addToCollectionAction,
  createCollectionAction,
  deleteCollectionAction,
  deleteMediaAction,
  getPlaybackAction,
  moveInCollectionAction,
  removeFromCollectionAction,
  restoreMediaAction,
  retryProcessingAction,
  updateMediaAction,
} from "./actions";
import { useConfirm } from "@/components/ui/confirm";
import { BulkEdit } from "./bulk-edit";
import { MediaTags, TagBulk, TagChip, TagManager } from "./tags-ui";
import { formatDate } from "@/lib/format";

type Filters = { q: string; status: string; view: "grid" | "list"; collection: string; trash: boolean; tags: string[]; kind: string };
type Props = {
  slug: string;
  canEdit: boolean;
  items: LibraryItem[];
  total: number;
  page: number;
  pageCount: number;
  sort: string;
  collections: { id: string; name: string }[];
  /** V5.0: tags do workspace */
  tags: LibraryTag[];
  /** V5.0: kits de identidade visual (edição em massa) */
  brandKits?: { id: string; name: string; format: "9:16" | "1:1" | "4:5" | "16:9" }[];
  filters: Filters;
  /** Área de envio (renderizada no servidor), mostrada no topo da coluna principal. */
  uploader?: React.ReactNode;
};

const STATUS_VARIANT = { ready: "success", failed: "outline", uploaded: "secondary", processing: "secondary", uploading: "secondary" } as const;

export function LibraryView(props: Props) {
  const { slug, canEdit, items, collections, filters, tags } = props;
  const tagById = new Map(tags.map((t) => [t.id, t]));
  const activeTags = filters.tags.map((id) => tagById.get(id)).filter((t): t is LibraryTag => !!t);
  const tagHref = (id: string) => href({ tags: (filters.tags.includes(id) ? filters.tags.filter((x) => x !== id) : [...filters.tags, id]).join(",") || null });
  const router = useRouter();
  const sp = useSearchParams();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const ask = useConfirm();
  const opened = items.find((i) => i.id === openId) ?? null;
  const manual = Boolean(filters.collection) && props.sort === "manual";

  const href = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    if (!("page" in patch)) next.delete("page");
    const qs = next.toString();
    return `/w/${slug}/library${qs ? `?${qs}` : ""}`;
  };

  // Atualiza enquanto houver vídeos em análise.
  const processing = items.some((i) => i.status === "uploaded" || i.status === "processing");
  useEffect(() => {
    if (!processing) return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [processing, router]);

  const run = (fn: () => Promise<{ ok: boolean; message?: string; count?: number }>, success: string) =>
    startTransition(async () => {
      const r = await fn();
      setNotice(r.ok ? success.replace("{n}", String(r.count ?? selected.size)) : (r.message ?? "Não foi possível concluir."));
      if (r.ok) setSelected(new Set());
      router.refresh();
    });

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allSelected = items.length > 0 && items.every((i) => selected.has(i.id));
  const sel = [...selected];
  const selFailed = items.filter((i) => selected.has(i.id) && i.status === "failed").length;

  const currentCollection = collections.find((c) => c.id === filters.collection);
  const single = sel.length === 1 ? items.find((i) => i.id === sel[0]) : undefined;
  const filtered = Boolean(filters.q || filters.status || filters.collection || filters.trash || filters.tags.length || filters.kind);
  const darkBtn = "border-white/10 bg-sidebar-card text-white shadow-none hover:bg-sidebar-card-hover hover:text-white";

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[12.5rem_minmax(0,1fr)]">
      {/* Coluna de organização (desktop): situação, coleções e lixeira. No celular, os mesmos filtros ficam na barra. */}
      <nav aria-label="Organização da biblioteca" className="sticky top-20 hidden gap-5 lg:grid">
        <SideGroup label="Situação">
          {STATUS_FILTERS.map((s) => (
            <SideLink key={s.value} href={href({ status: s.value || null })} active={!filters.trash && filters.status === s.value} icon={s.icon}>
              {s.label}
            </SideLink>
          ))}
        </SideGroup>
        <SideGroup label="Coleções">
          <SideLink href={href({ collection: null, sort: null, trash: null })} active={!filters.trash && !filters.collection} icon={LayoutGrid}>
            Todas
          </SideLink>
          {collections.map((c) => (
            <SideLink key={c.id} href={href({ collection: c.id, sort: null, trash: null })} active={!filters.trash && filters.collection === c.id} icon={FolderClosed}>
              {c.name}
            </SideLink>
          ))}
          {canEdit && <NewCollection slug={slug} onDone={(m) => setNotice(m)} variant="link" />}
        </SideGroup>
        <SideGroup label="Tags">
          {tags.length === 0 && <span className="px-2 text-xs text-muted-foreground">Nenhuma tag.</span>}
          {tags.map((t) => (
            <SideLink key={t.id} href={tagHref(t.id)} active={filters.tags.includes(t.id)} icon={Tag}>
              {t.name}
            </SideLink>
          ))}
          {canEdit && <TagManager slug={slug} tags={tags} onDone={(m) => (setNotice(m), router.refresh())} />}
        </SideGroup>
        <SideGroup label="Outros">
          <SideLink href={href({ trash: filters.trash ? null : "1", collection: null, sort: null })} active={filters.trash} icon={Trash2}>
            Lixeira
          </SideLink>
        </SideGroup>
      </nav>

      <div className="grid min-w-0 gap-4">
        {props.uploader}

        {/* Barra de ferramentas */}
        <div className="flex flex-wrap items-center gap-2">
          <form action={`/w/${slug}/library`} className="relative min-w-0 basis-full sm:basis-72 sm:flex-none" role="search">
            {filters.status && <input type="hidden" name="status" value={filters.status} />}
            {filters.collection && <input type="hidden" name="collection" value={filters.collection} />}
            {filters.trash && <input type="hidden" name="trash" value="1" />}
            {filters.view === "list" && <input type="hidden" name="view" value="list" />}
            {filters.tags.length > 0 && <input type="hidden" name="tags" value={filters.tags.join(",")} />}
            {filters.kind && <input type="hidden" name="kind" value={filters.kind} />}
            <Label htmlFor="q" className="sr-only">
              Buscar por nome, legenda ou tag
            </Label>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input id="q" name="q" defaultValue={filters.q} placeholder="Buscar por nome, legenda ou tag" className="h-9 pl-9" data-testid="library-search" />
          </form>
          {/* Filtros compactos abaixo de 1024 px (no desktop estão na coluna à esquerda). */}
          <div className="flex flex-wrap items-center gap-2 lg:hidden">
            <NativeSelect aria-label="Situação" value={filters.status} onChange={(e) => router.push(href({ status: e.target.value }))} className="h-9 w-auto">
              {STATUS_FILTERS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.value ? s.label : "Todas as situações"}
                </option>
              ))}
            </NativeSelect>
            {!filters.trash && (
              <NativeSelect aria-label="Coleção" value={filters.collection} onChange={(e) => router.push(href({ collection: e.target.value, sort: null }))} className="h-9 w-auto max-w-44">
                <option value="">Todas as coleções</option>
                {collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            )}
            <Button asChild variant={filters.trash ? "secondary" : "outline"} size="sm" className="h-9">
              <Link href={href({ trash: filters.trash ? null : "1", collection: null, sort: null })} aria-current={filters.trash || undefined}>
                <Trash2 /> Lixeira
              </Link>
            </Button>
          </div>
          <NativeSelect aria-label="Tipo de arquivo" value={filters.kind} onChange={(e) => router.push(href({ kind: e.target.value }))} className="h-9 w-auto" data-testid="library-kind">
            <option value="">Todos os tipos</option>
            <option value="video">Vídeos</option>
            <option value="image">Imagens</option>
            <option value="audio">Áudios</option>
          </NativeSelect>
          {tags.length > 0 && (
            <NativeSelect aria-label="Filtrar por tag" value="" onChange={(e) => e.target.value && router.push(tagHref(e.target.value))} className="h-9 w-auto max-w-44 lg:hidden" data-testid="library-tag-select">
              <option value="">Filtrar por tag</option>
              {tags.filter((t) => !filters.tags.includes(t.id)).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </NativeSelect>
          )}
          <span className="text-sm text-muted-foreground" aria-live="polite">
            {props.total} {props.total === 1 ? "arquivo" : "arquivos"}
            {currentCollection ? ` em “${currentCollection.name}”` : filters.trash ? " na lixeira" : ""}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Label htmlFor="sort" className="hidden text-sm font-normal text-muted-foreground sm:block">
              Ordenar
            </Label>
            <NativeSelect id="sort" aria-label="Ordenar" value={props.sort} onChange={(e) => router.push(href({ sort: e.target.value }))} className="h-9 w-auto">
              {filters.collection && <option value="manual">Ordem manual</option>}
              <option value="newest">Mais recentes</option>
              <option value="oldest">Mais antigos</option>
              <option value="name">Nome</option>
            </NativeSelect>
            <div className="flex items-center gap-0.5 rounded-lg border bg-card p-0.5 shadow-xs" role="group" aria-label="Visualização">
              <Button asChild size="icon" variant={filters.view === "grid" ? "secondary" : "ghost"} className="size-8">
                <Link href={href({ view: null, page: String(props.page) })} aria-label="Grade" aria-current={filters.view === "grid"}>
                  <LayoutGrid />
                </Link>
              </Button>
              <Button asChild size="icon" variant={filters.view === "list" ? "secondary" : "ghost"} className="size-8">
                <Link href={href({ view: "list", page: String(props.page) })} aria-label="Lista" aria-current={filters.view === "list"}>
                  <List />
                </Link>
              </Button>
            </div>
          </div>
        </div>

        {activeTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5" aria-label="Tags no filtro" data-testid="library-active-tags">
            <span className="text-xs text-muted-foreground">Com todas as tags:</span>
            {activeTags.map((t) => (
              <TagChip key={t.id} tag={t} onRemove={() => router.push(tagHref(t.id))} />
            ))}
            <Button asChild size="sm" variant="ghost" className="h-7 px-2 text-xs">
              <Link href={href({ tags: null })}>Limpar tags</Link>
            </Button>
          </div>
        )}

        {/* Ações secundárias: coleção atual, nova coleção (celular) e seleção da página. */}
        {canEdit && (items.length > 0 || currentCollection) && (
          <div className="flex flex-wrap items-center gap-2">
            {!filters.trash && (
              <div className="lg:hidden">
                <NewCollection slug={slug} onDone={(m) => setNotice(m)} />
              </div>
            )}
            {currentCollection && !filters.trash && <DeleteCollection slug={slug} current={currentCollection} onDone={(m) => setNotice(m)} />}
            {filters.view !== "list" && items.length > 0 && (
              <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSelected(allSelected ? new Set() : new Set(items.map((i) => i.id)))}>
                <CheckSquare /> {allSelected ? "Desmarcar todos" : "Selecionar todos da página"}
              </Button>
            )}
          </div>
        )}

        {(pending || notice) && (
          <p className="rounded-lg border bg-card px-3 py-2 text-sm text-muted-foreground" role="status">
            {pending ? "Processando…" : notice}
          </p>
        )}

        {items.length === 0 ? (
          <EmptyState slug={slug} canEdit={canEdit} filtered={filtered} trash={filters.trash} />
        ) : filters.view === "list" ? (
          <div className="relative overflow-x-auto rounded-xl border bg-card shadow-xs" tabIndex={0} role="region" aria-label="Lista de arquivos">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="bg-muted/50 text-left text-muted-foreground">
                <tr>
                  {canEdit && (
                    <th className="w-10 px-3 py-2">
                      <input type="checkbox" aria-label="Selecionar todos" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(items.map((i) => i.id)))} className="size-5 accent-[var(--primary)]" />
                    </th>
                  )}
                  <th className="px-3 py-2 font-medium">Arquivo</th>
                  <th className="px-3 py-2 font-medium">Tipo</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Duração</th>
                  <th className="px-3 py-2 font-medium">Resolução</th>
                  <th className="px-3 py-2 font-medium">Tamanho</th>
                  <th className="px-3 py-2 font-medium">Enviado em</th>
                  <th className="px-3 py-2 font-medium">Redes</th>
                  {manual && canEdit && <th className="px-3 py-2 font-medium">Ordem</th>}
                </tr>
              </thead>
              <tbody className="divide-y">
                {items.map((item, idx) => (
                  <tr key={item.id} className={cn("hover:bg-accent/40", selected.has(item.id) && "bg-primary/5")}>
                    {canEdit && (
                      <td className="px-3 py-2">
                        <input type="checkbox" aria-label={`Selecionar ${item.name}`} checked={selected.has(item.id)} onChange={() => toggle(item.id)} className="size-5 accent-[var(--primary)]" />
                      </td>
                    )}
                    <td className="px-3 py-2">
                      <button type="button" className="flex items-center gap-3 text-left hover:underline" onClick={() => setOpenId(item.id)}>
                        <Thumb item={item} className="h-12 w-10 shrink-0 rounded" />
                        <span className="grid min-w-0 gap-1">
                          <span className="max-w-64 truncate font-medium">{item.name}</span>
                          {item.tag_ids.length > 0 && (
                            <span className="flex max-w-64 flex-wrap gap-1" data-testid="media-tags-row">
                              {item.tag_ids.slice(0, 3).map((id) => tagById.get(id)).filter((t): t is LibraryTag => !!t).map((t) => (
                                <TagChip key={t.id} tag={t} className="max-w-[8rem]" />
                              ))}
                              {item.tag_ids.length > 3 && <span className="text-[0.6875rem] text-muted-foreground">+{item.tag_ids.length - 3}</span>}
                            </span>
                          )}
                        </span>
                      </button>
                    </td>
                    <td className="px-3 py-2">{KIND[item.kind]?.label ?? "Arquivo"}</td>
                    <td className="px-3 py-2">
                      <Badge variant={STATUS_VARIANT[item.status]}>{MEDIA_STATUS_LABELS[item.status]}</Badge>
                    </td>
                    <td className="px-3 py-2 text-tech">{formatDuration(item.duration_ms)}</td>
                    <td className="px-3 py-2 text-tech">{item.width ? `${item.width}×${item.height}` : "—"}</td>
                    <td className="px-3 py-2 text-tech">{formatBytes(item.size_bytes)}</td>
                    <td className="px-3 py-2" suppressHydrationWarning>{formatDate(item.created_at)}</td>
                    <td className="px-3 py-2">
                      <CompatDots compat={item.compatibility as Compatibility | null} />
                    </td>
                    {manual && canEdit && (
                      <td className="px-3 py-2">
                        <OrderButtons disabled={pending} first={idx === 0 && props.page === 1} last={idx === items.length - 1 && props.page === props.pageCount} onMove={(d) => run(async () => ({ ...(await moveInCollectionAction(slug, filters.collection, item.id, d)), count: 1 }), "Ordem atualizada.")} />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]">
            {items.map((item, idx) => {
              const kind = KIND[item.kind];
              const isSel = selected.has(item.id);
              return (
                <li key={item.id} className={cn("group relative overflow-hidden rounded-xl border bg-card shadow-xs transition-shadow hover:shadow-sm", isSel && "border-primary ring-[3px] ring-primary-soft")}>
                  <button type="button" onClick={() => setOpenId(item.id)} className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                    <span className="sr-only">Abrir </span>
                    <div className="relative aspect-[4/5] bg-muted">
                      <Thumb item={item} className="absolute inset-0 h-full w-full" />
                      {kind && (
                        <span className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded-md bg-black/55 px-1.5 py-0.5 text-[0.6875rem] font-medium text-white">
                          <kind.icon className="size-3" aria-hidden /> {kind.label}
                        </span>
                      )}
                      {item.status !== "ready" && (
                        <Badge variant={STATUS_VARIANT[item.status]} className="absolute bottom-1.5 left-1.5 bg-background/95">
                          {MEDIA_STATUS_LABELS[item.status]}
                        </Badge>
                      )}
                      {item.duration_ms != null && (
                        <span className="absolute bottom-1.5 right-1.5 rounded-md bg-black/60 px-1.5 py-0.5 text-[0.6875rem] text-tech text-white">{formatDuration(item.duration_ms)}</span>
                      )}
                    </div>
                    <div className="grid gap-0.5 px-2.5 py-2">
                      <span className="truncate text-[0.8125rem] font-medium" title={item.name}>
                        {item.name}
                      </span>
                      {item.tag_ids.length > 0 && (
                        <span className="flex min-w-0 flex-wrap gap-1" data-testid="media-tags">
                          {item.tag_ids.slice(0, 2).map((id) => tagById.get(id)).filter((t): t is LibraryTag => !!t).map((t) => (
                            <TagChip key={t.id} tag={t} className="max-w-[7rem]" />
                          ))}
                          {item.tag_ids.length > 2 && <span className="text-[0.6875rem] text-muted-foreground">+{item.tag_ids.length - 2}</span>}
                        </span>
                      )}
                      <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        {formatBytes(item.size_bytes)}
                        <CompatDots compat={item.compatibility as Compatibility | null} />
                      </span>
                    </div>
                  </button>
                  {canEdit && (
                    <input
                      type="checkbox"
                      aria-label={`Selecionar ${item.name}`}
                      checked={isSel}
                      onChange={() => toggle(item.id)}
                      className={cn(
                        "absolute right-1.5 top-1.5 size-5 cursor-pointer accent-[var(--primary)] transition-opacity",
                        selected.size ? "opacity-100" : "opacity-100 sm:opacity-0 sm:focus:opacity-100 sm:group-hover:opacity-100",
                      )}
                    />
                  )}
                  {manual && canEdit && (
                    <div className="absolute right-1.5 top-9">
                      <OrderButtons vertical disabled={pending} first={idx === 0 && props.page === 1} last={idx === items.length - 1 && props.page === props.pageCount} onMove={(d) => run(async () => ({ ...(await moveInCollectionAction(slug, filters.collection, item.id, d)), count: 1 }), "Ordem atualizada.")} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {props.pageCount > 1 && (
          <nav className="flex items-center justify-center gap-2" aria-label="Paginação">
            <Button asChild variant="outline" size="sm" className={cn(props.page <= 1 && "pointer-events-none opacity-50")}>
              <Link href={href({ page: String(props.page - 1) })} aria-disabled={props.page <= 1}>
                Anterior
              </Link>
            </Button>
            <span className="text-sm text-muted-foreground">
              Página {props.page} de {props.pageCount}
            </span>
            <Button asChild variant="outline" size="sm" className={cn(props.page >= props.pageCount && "pointer-events-none opacity-50")}>
              <Link href={href({ page: String(props.page + 1) })} aria-disabled={props.page >= props.pageCount}>
                Próxima
              </Link>
            </Button>
          </nav>
        )}

        {/* Barra de seleção flutuante (protótipo): ações em massa sobre os itens marcados. */}
        {canEdit && selected.size > 0 && (
          <div role="toolbar" aria-label="Ações para os itens selecionados" className="sticky bottom-4 z-20 mx-auto flex w-fit max-w-full flex-wrap items-center gap-2 rounded-2xl bg-sidebar px-3 py-2 text-white shadow-lg sm:pl-4">
            <span className="px-1 text-sm font-semibold">
              {selected.size} {selected.size === 1 ? "selecionado" : "selecionados"}
            </span>
            {filters.trash ? (
              <Button size="sm" variant="outline" className={darkBtn} disabled={pending} onClick={() => run(() => restoreMediaAction(slug, sel), "{n} arquivo(s) restaurado(s).")}>
                <Undo2 /> Restaurar
              </Button>
            ) : (
              <>
                {collections.length > 0 && (
                  <NativeSelect
                    aria-label="Adicionar à coleção"
                    className="h-8 w-auto border-white/10 bg-sidebar-card text-sm text-white"
                    value=""
                    disabled={pending}
                    onChange={(e) => e.target.value && run(() => addToCollectionAction(slug, e.target.value, sel), "{n} arquivo(s) adicionado(s) à coleção.")}
                  >
                    <option value="">Adicionar à coleção…</option>
                    {collections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </NativeSelect>
                )}
                {filters.collection && (
                  <Button size="sm" variant="outline" className={darkBtn} disabled={pending} onClick={() => run(async () => ({ ...(await removeFromCollectionAction(slug, filters.collection, sel)), count: sel.length }), "{n} arquivo(s) removido(s) da coleção.")}>
                    Remover da coleção
                  </Button>
                )}
                <TagBulk slug={slug} tags={tags} mediaIds={sel} className={darkBtn} onDone={(m, ok) => { setNotice(m); if (ok) setSelected(new Set()); router.refresh(); }} />
                {sel.length > 0 && items.some((i) => selected.has(i.id) && i.kind === "video") && (
                  <BulkEdit slug={slug} brandKits={props.brandKits} className={darkBtn} mediaIds={items.filter((i) => selected.has(i.id) && i.kind === "video").map((i) => i.id)} onDone={() => (setSelected(new Set()), router.refresh())} />
                )}
                {selFailed > 0 && (
                  <Button size="sm" variant="outline" className={darkBtn} disabled={pending} onClick={() => run(() => retryProcessingAction(slug, sel), "{n} arquivo(s) enviado(s) para nova análise.")}>
                    <RotateCcw /> Reprocessar
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  className={cn(darkBtn, "text-red-300 hover:text-red-200")}
                  disabled={pending}
                  onClick={async () => {
                    if (await ask({ title: `Mover ${selected.size} arquivo(s) para a lixeira?`, description: "Eles serão apagados definitivamente em 30 dias.", confirmLabel: "Mover para a lixeira", destructive: true })) {
                      run(() => deleteMediaAction(slug, sel), "{n} arquivo(s) movido(s) para a lixeira.");
                    }
                  }}
                >
                  <Trash2 /> Excluir
                </Button>
                {single && publishable(single) && (
                  <Button asChild size="sm">
                    <Link href={`/w/${slug}/create/quick?media=${single.id}`}>
                      <Send /> Publicar
                    </Link>
                  </Button>
                )}
              </>
            )}
            <Button size="icon" variant="ghost" className="size-8 text-white hover:bg-sidebar-card-hover hover:text-white" onClick={() => setSelected(new Set())} aria-label="Limpar seleção">
              <X />
            </Button>
          </div>
        )}
      </div>

      <Sheet open={Boolean(opened)} onOpenChange={(o) => !o && setOpenId(null)}>
        {opened && (
          <SheetContent side="right" aria-describedby={undefined}>
            <MediaDetail
              key={opened.id}
              slug={slug}
              item={opened}
              canEdit={canEdit}
              collections={collections}
              tags={tags}
              onAction={(fn, msg) => {
                setOpenId(null);
                run(fn, msg);
              }}
            />
          </SheetContent>
        )}
      </Sheet>
    </div>
  );
}

const STATUS_FILTERS = [
  { value: "", label: "Todos", icon: LayoutGrid },
  { value: "ready", label: "Prontos", icon: CheckCircle2 },
  { value: "processing", label: "Em análise", icon: Clock3 },
  { value: "failed", label: "Com falha", icon: AlertTriangle },
] as const;

const KIND: Record<string, { label: string; icon: LucideIcon } | undefined> = {
  video: { label: "Vídeo", icon: Film },
  image: { label: "Imagem", icon: ImageIcon },
  audio: { label: "Áudio", icon: Music },
};

/** Só vídeos e imagens prontos podem ir para a Publicação rápida (mesmo critério da tela de criação). */
const publishable = (i: LibraryItem) => i.status === "ready" && !i.deleted_at && (i.kind === "video" || i.kind === "image");

function SideGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <p className="px-2.5 pb-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

function SideLink({ href, active, icon: Icon, children }: { href: string; active: boolean; icon: LucideIcon; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex min-w-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active ? "bg-primary-soft text-primary-on-tint" : "text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      <span className="truncate">{children}</span>
    </Link>
  );
}

function Thumb({ item, className }: { item: LibraryItem; className?: string }) {
  if (item.thumbUrl) {
    // eslint-disable-next-line @next/next/no-img-element -- URL assinada temporária; otimização de imagem não se aplica
    return <img src={item.thumbUrl} alt="" loading="lazy" className={cn("object-cover", className)} />;
  }
  const analysing = item.status === "processing" || item.status === "uploaded";
  return (
    <span className={cn("grid place-items-center", item.kind === "audio" && !analysing ? "bg-primary-soft text-primary-on-tint" : "bg-muted text-muted-foreground", className)}>
      {analysing ? (
        <Loader2 className="size-5 animate-spin" aria-hidden />
      ) : item.kind === "audio" ? (
        <Music className="size-7" aria-label="Áudio" />
      ) : item.kind === "image" ? (
        <ImageIcon className="size-6" aria-hidden />
      ) : (
        <Film className="size-6" aria-hidden />
      )}
    </span>
  );
}

const DOT = { ok: "bg-success", warning: "bg-warning", error: "bg-destructive" } as const;

function CompatDots({ compat }: { compat: Compatibility | null }) {
  if (!compat?.platforms) return null;
  const summary = PLATFORMS.map((p) => `${PLATFORM_LABELS[p]}: ${compat.platforms[p]?.status === "ok" ? "compatível" : compat.platforms[p]?.status === "warning" ? "com avisos" : "incompatível"}`).join("; ");
  return (
    <span className="flex items-center gap-1" role="img" aria-label={summary} title={summary}>
      {PLATFORMS.map((p) => (
        <span key={p} className={cn("size-2 rounded-full", DOT[compat.platforms[p]?.status ?? "warning"])} />
      ))}
    </span>
  );
}

function OrderButtons({ onMove, first, last, disabled, vertical }: { onMove: (d: -1 | 1) => void; first: boolean; last: boolean; disabled: boolean; vertical?: boolean }) {
  return (
    <div className={cn("flex gap-1", vertical && "flex-col")}>
      <Button size="icon" variant="secondary" className="size-7" disabled={disabled || first} onClick={() => onMove(-1)} aria-label="Mover para cima">
        <ArrowUp />
      </Button>
      <Button size="icon" variant="secondary" className="size-7" disabled={disabled || last} onClick={() => onMove(1)} aria-label="Mover para baixo">
        <ArrowDown />
      </Button>
    </div>
  );
}

function EmptyState({ slug, canEdit, filtered, trash }: { slug: string; canEdit: boolean; filtered: boolean; trash: boolean }) {
  const title = trash ? "A lixeira está vazia" : filtered ? "Nenhum arquivo encontrado" : "Sua biblioteca está vazia";
  const text = trash
    ? "Arquivos excluídos ficam aqui por 30 dias e podem ser restaurados."
    : filtered
      ? "Ajuste a busca ou os filtros."
      : "Envie vídeos ou imagens para começar. Cada arquivo é analisado automaticamente após o envio.";
  return (
    <div className="grid place-items-center gap-3 rounded-xl border border-dashed bg-card px-6 py-16 text-center">
      <span className="grid size-12 place-items-center rounded-xl bg-primary-soft text-primary-on-tint">
        {trash ? <Trash2 className="size-6" aria-hidden /> : <FolderOpen className="size-6" aria-hidden />}
      </span>
      <p className="font-medium">{title}</p>
      <p className="max-w-sm text-sm text-muted-foreground">{text}</p>
      {trash || filtered ? (
        <Button asChild variant="outline">
          <Link href={`/w/${slug}/library`}>{trash ? "Voltar para a biblioteca" : "Limpar filtros"}</Link>
        </Button>
      ) : (
        canEdit && (
          <Button asChild>
            <Link href={`/w/${slug}/library?enviar=1#enviar`}>
              <Upload /> Enviar arquivos
            </Link>
          </Button>
        )
      )}
    </div>
  );
}

/** Criar coleção: botão (celular/barra) ou link na coluna de organização (desktop). */
function NewCollection({ slug, onDone, variant = "button" }: { slug: string; onDone: (msg: string) => void; variant?: "button" | "link" }) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [pending, start] = useTransition();
  if (!creating) {
    return variant === "link" ? (
      <button
        type="button"
        onClick={() => setCreating(true)}
        className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm font-medium text-primary-on-tint transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Plus className="size-4" aria-hidden /> Nova coleção
      </button>
    ) : (
      <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
        <FolderPlus /> Nova coleção
      </Button>
    );
  }
  return (
    <form
      className={cn("flex gap-2", variant === "link" ? "flex-col px-1 pt-1" : "flex-wrap items-center")}
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await createCollectionAction(slug, name);
          onDone(r.ok ? `Coleção “${name.trim()}” criada.` : (r.message ?? "Erro."));
          if (r.ok) {
            setCreating(false);
            setName("");
            router.refresh();
          }
        });
      }}
    >
      <Label htmlFor={`new-collection-${variant}`} className="sr-only">
        Nome da coleção
      </Label>
      <Input id={`new-collection-${variant}`} autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome da coleção" className={cn("h-9", variant === "button" && "w-56")} maxLength={80} />
      <div className="flex gap-1">
        <Button size="sm" type="submit" disabled={pending || !name.trim()}>
          Criar
        </Button>
        <Button size="sm" type="button" variant="ghost" onClick={() => setCreating(false)}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}

function DeleteCollection({ slug, current, onDone }: { slug: string; current: { id: string; name: string }; onDone: (msg: string) => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const ask = useConfirm();
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={pending}
      onClick={async () => {
        if (!(await ask({ title: `Excluir a coleção “${current.name}”?`, description: "Os arquivos continuam na biblioteca.", confirmLabel: "Excluir coleção", destructive: true }))) return;
        start(async () => {
          await deleteCollectionAction(slug, current.id);
          onDone("Coleção excluída.");
          router.push(`/w/${slug}/library`);
        });
      }}
    >
      <Trash2 /> Excluir coleção
    </Button>
  );
}

function MediaDetail({
  slug,
  item,
  canEdit,
  collections,
  tags,
  onAction,
}: {
  slug: string;
  item: LibraryItem;
  canEdit: boolean;
  collections: { id: string; name: string }[];
  tags: LibraryTag[];
  onAction: (fn: () => Promise<{ ok: boolean; message?: string; count?: number }>, msg: string) => void;
}) {
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const ask = useConfirm();
  const [loadingVideo, setLoadingVideo] = useState(false);
  const [state, action] = useActionState(updateMediaAction, initialActionState);
  const compat = item.compatibility as Compatibility | null;
  const inCollections = useMemo(() => collections.filter((c) => item.collectionIds.includes(c.id)), [collections, item.collectionIds]);

  const [playError, setPlayError] = useState<string | null>(null);
  const play = async () => {
    setLoadingVideo(true);
    setPlayError(null);
    const { url, reason } = await getPlaybackAction(slug, item.id);
    setVideoUrl(url);
    if (!url) setPlayError(playbackErrorMessage(reason, item.kind === "image" ? "image" : "video"));
    setLoadingVideo(false);
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="border-b px-5 py-4 pr-12">
        <SheetTitle className="truncate text-lg font-semibold">{item.name}</SheetTitle>
        <p className="truncate text-xs text-muted-foreground">{item.original_filename}</p>
      </div>
      <div className="grid gap-6 p-5">
        <div className="grid place-items-center overflow-hidden rounded-lg bg-black">
          {videoUrl ? (
            item.kind === "image" ? (
              // eslint-disable-next-line @next/next/no-img-element -- URL assinada temporária
              <img src={videoUrl} alt={item.name} className="max-h-[60vh] w-full object-contain" />
            ) : item.kind === "audio" ? (
              <audio src={videoUrl} controls autoPlay className="w-full p-4" aria-label={`Reprodução de ${item.name}`} />
            ) : (
              <video src={videoUrl} controls autoPlay playsInline className="max-h-[60vh] w-full" aria-label={`Reprodução de ${item.name}`} />
            )
          ) : (
            <button type="button" onClick={play} disabled={item.deleted_at !== null} className="relative block aspect-[9/16] max-h-[60vh] w-full disabled:cursor-not-allowed" aria-label={item.kind === "image" ? "Ver imagem" : "Reproduzir"}>
              <Thumb item={item} className="absolute inset-0 h-full w-full" />
              <span className="absolute inset-0 grid place-items-center bg-black/30 text-sm font-medium text-white">
                {loadingVideo ? <Loader2 className="size-6 animate-spin" /> : item.deleted_at ? "Na lixeira" : item.kind === "image" ? "Ver em tamanho real" : "▶ Reproduzir"}
              </span>
            </button>
          )}
        </div>

        <MediaTags slug={slug} mediaId={item.id} tagIds={item.tag_ids} tags={tags} canEdit={canEdit && item.deleted_at === null} />

        {playError && (
          <p role="alert" data-testid="playback-error" className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
            {playError}
          </p>
        )}

        {item.status === "failed" && (
          <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {MEDIA_FAILURE_LABELS[item.failure_reason ?? ""] ?? "Falha no processamento."}
          </p>
        )}

        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          <Meta k="Status" v={MEDIA_STATUS_LABELS[item.status]} />
          <Meta k="Duração" v={formatDuration(item.duration_ms)} />
          <Meta k="Resolução" v={item.width ? `${item.width}×${item.height}` : "—"} />
          <Meta k="Proporção" v={aspectLabel(item.width, item.height)} />
          <Meta k="Tamanho" v={formatBytes(item.size_bytes)} />
          <Meta k="Quadros/s" v={item.fps ? String(item.fps).replace(".", ",") : "—"} />
          <Meta k="Codec" v={[item.video_codec, item.audio_codec].filter(Boolean).join(" / ").toUpperCase() || "—"} />
          <Meta k="Enviado em" v={new Date(item.created_at).toLocaleString("pt-BR")} />
        </dl>

        <section className="grid gap-2">
          <h3 className="text-sm font-medium">Compatibilidade</h3>
          {compat?.platforms ? (
            <>
              <ul className="grid gap-2">
                {PLATFORMS.map((p) => {
                  const c = compat.platforms[p];
                  return (
                    <li key={p} className="rounded-md border px-3 py-2 text-sm">
                      <div className="flex items-center gap-2">
                        <span className={cn("size-2 rounded-full", DOT[c?.status ?? "warning"])} aria-hidden />
                        <span className="flex-1">{PLATFORM_LABELS[p]}</span>
                        <span className="text-xs text-muted-foreground">{c?.status === "ok" ? "Compatível" : c?.status === "warning" ? "Com avisos" : "Incompatível"}</span>
                      </div>
                      {c?.issues.length ? (
                        <ul className="mt-1 list-disc pl-6 text-xs text-muted-foreground">
                          {c.issues.map((i) => (
                            <li key={i.code}>{i.message}</li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              <p className="text-xs text-muted-foreground">Regras preliminares; serão confirmadas com a documentação de cada rede ao conectar as contas.</p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Disponível após a análise do arquivo.</p>
          )}
        </section>

        {canEdit && !item.deleted_at ? (
          <form action={action} className="grid gap-3" noValidate>
            <h3 className="text-sm font-medium">Conteúdo padrão</h3>
            <FormMessage state={state} />
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="id" value={item.id} />
            <Field label="Nome" name="name" defaultValue={state.values?.name ?? item.name} error={state.fieldErrors?.name} />
            <CaptionField
              caption={state.values?.caption ?? item.default_caption ?? ""}
              hashtags={state.values?.hashtags !== undefined ? normalizeHashtags(state.values.hashtags) : item.default_hashtags}
              error={state.fieldErrors?.caption}
            />
            <SubmitButton className="justify-self-start" pendingText="Salvando…">
              Salvar
            </SubmitButton>
          </form>
        ) : null}

        <section className="grid gap-2 text-sm">
          <h3 className="font-medium">Coleções</h3>
          {inCollections.length ? (
            <div className="flex flex-wrap gap-1">
              {inCollections.map((c) => (
                <Badge key={c.id} variant="secondary">
                  {c.name}
                </Badge>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground">Nenhuma.</p>
          )}
        </section>

        <section className="grid gap-1 text-sm">
          <h3 className="font-medium">Histórico de publicações</h3>
          <p className="text-muted-foreground">
            Publicações agendadas e realizadas ficam no{" "}
            <Link href={`/w/${slug}/history`} className="underline underline-offset-4">
              histórico
            </Link>
            .
          </p>
        </section>

        {canEdit && (
          <div className="flex flex-wrap gap-2 border-t pt-4">
            {publishable(item) && (
              <Button asChild>
                <Link href={`/w/${slug}/create/quick?media=${item.id}`}>
                  <Send /> Publicar
                </Link>
              </Button>
            )}
            {item.deleted_at ? (
              <Button variant="outline" onClick={() => onAction(() => restoreMediaAction(slug, [item.id]), "Arquivo restaurado.")}>
                <Undo2 /> Restaurar
              </Button>
            ) : (
              <>
                {item.status === "failed" && item.failure_reason !== "size_mismatch" && (
                  <Button variant="outline" onClick={() => onAction(() => retryProcessingAction(slug, [item.id]), "Arquivo enviado para nova análise.")}>
                    <RotateCcw /> Reprocessar
                  </Button>
                )}
                <Button
                  variant="destructive"
                  onClick={async () => {
                    if (await ask({ title: "Mover este arquivo para a lixeira?", description: "Ele será apagado definitivamente em 30 dias.", confirmLabel: "Mover para a lixeira", destructive: true })) {
                      onAction(() => deleteMediaAction(slug, [item.id]), "Arquivo movido para a lixeira.");
                    }
                  }}
                >
                  <Trash2 /> Excluir
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Meta({ k, v }: { k: string; v: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{k}</dt>
      <dd className="truncate">{v}</dd>
    </div>
  );
}
