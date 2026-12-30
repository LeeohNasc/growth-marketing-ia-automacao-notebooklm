"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Pencil, Plus, Tag, Trash2, X } from "lucide-react";
import { TAG_COLORS, TAG_NAME_MAX, foldText } from "@reelsflow/domain";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, NativeSelect } from "@/components/ui/input";
import { useConfirm } from "@/components/ui/confirm";
import type { LibraryTag } from "@/lib/media";
import { cn } from "@/lib/utils";
import { createTagAction, deleteTagAction, renameTagAction, setTagsAction } from "./tag-actions";

/** Pastilha de tag (cor da tag como marcador; o texto fica na cor de texto padrão, legível nos dois temas). */
export function TagChip({ tag, onRemove, className, removeLabel }: { tag: LibraryTag; onRemove?: () => void; className?: string; removeLabel?: string }) {
  return (
    <span className={cn("inline-flex max-w-full items-center gap-1 rounded-full border bg-card px-2 py-0.5 text-[0.6875rem] text-foreground", className)}>
      <span className="size-2 shrink-0 rounded-full" style={{ background: tag.color ?? "var(--muted-foreground)" }} aria-hidden />
      <span className="truncate">{tag.name}</span>
      {onRemove && (
        <button type="button" onClick={onRemove} className="-mr-1 grid size-4 place-items-center rounded-full hover:bg-accent" aria-label={removeLabel ?? `Remover filtro ${tag.name}`}>
          <X className="size-3" aria-hidden />
        </button>
      )}
    </span>
  );
}

/** Gerenciar tags: criar, renomear e excluir (editor). Excluir não apaga arquivos. */
export function TagManager({ slug, tags, onDone }: { slug: string; tags: LibraryTag[]; onDone: (msg: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>(TAG_COLORS[0]);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ask = useConfirm();
  const run = (fn: () => Promise<{ ok: boolean; message?: string }>, ok: string, after?: () => void) =>
    start(async () => {
      const r = await fn();
      setError(r.ok ? null : (r.message ?? "Não foi possível concluir."));
      if (r.ok) {
        after?.();
        onDone(ok);
      }
    });
  return (
    <>
      <Button type="button" size="sm" variant="ghost" className="h-8 justify-start px-2 text-xs" onClick={() => setOpen(true)} data-testid="tags-manage">
        <Tag /> Gerenciar tags
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md" data-testid="tags-manager">
          <DialogHeader>
            <DialogTitle>Tags da biblioteca</DialogTitle>
            <DialogDescription>Organize os arquivos por assunto, cliente ou campanha. Excluir uma tag não apaga os arquivos.</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => createTagAction(slug, name, color), `Tag “${name.trim()}” criada.`, () => setName(""));
            }}
          >
            <div className="flex gap-2">
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={TAG_NAME_MAX} placeholder="Nova tag (ex.: Promoção)" aria-label="Nome da nova tag" className="h-9" data-testid="tags-new-name" />
              <Button type="submit" size="sm" className="h-9" disabled={pending || !name.trim()} data-testid="tags-create">
                <Plus /> Criar
              </Button>
            </div>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Cor da tag">
              {TAG_COLORS.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={`Cor ${c}`} onClick={() => setColor(c)} className={cn("grid size-7 place-items-center rounded-full border-2", color === c ? "border-foreground" : "border-transparent")}>
                  <span className="size-4 rounded-full" style={{ background: c }} />
                </button>
              ))}
            </div>
          </form>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          <ul className="grid max-h-72 gap-1 overflow-y-auto" aria-label="Tags existentes">
            {tags.length === 0 && <li className="text-sm text-muted-foreground">Nenhuma tag ainda.</li>}
            {tags.map((t) => (
              <li key={t.id} className="flex min-h-11 items-center gap-2 rounded-md px-1 hover:bg-accent/40">
                {editing?.id === t.id ? (
                  <form
                    className="flex flex-1 gap-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      run(() => renameTagAction(slug, t.id, editing.name), "Tag renomeada.", () => setEditing(null));
                    }}
                  >
                    <Input autoFocus value={editing.name} maxLength={TAG_NAME_MAX} onChange={(e) => setEditing({ id: t.id, name: e.target.value })} aria-label={`Novo nome para ${t.name}`} className="h-8" />
                    <Button type="submit" size="icon" variant="ghost" className="size-8" aria-label="Salvar nome" disabled={pending}>
                      <Check />
                    </Button>
                    <Button type="button" size="icon" variant="ghost" className="size-8" aria-label="Cancelar" onClick={() => setEditing(null)}>
                      <X />
                    </Button>
                  </form>
                ) : (
                  <>
                    <TagChip tag={t} className="mr-auto" />
                    <Button type="button" size="icon" variant="ghost" className="size-9" aria-label={`Renomear ${t.name}`} onClick={() => setEditing({ id: t.id, name: t.name })}>
                      <Pencil />
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="size-9"
                      aria-label={`Excluir ${t.name}`}
                      disabled={pending}
                      onClick={async () => {
                        if (await ask({ title: `Excluir a tag “${t.name}”?`, description: "Os arquivos continuam na biblioteca; só deixam de ter esta tag.", confirmLabel: "Excluir tag", destructive: true }))
                          run(() => deleteTagAction(slug, t.id), "Tag excluída.");
                      }}
                    >
                      <Trash2 />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Aplicar ou remover tags dos itens selecionados (barra de seleção). */
export function TagBulk({ slug, tags, mediaIds, className, onDone }: { slug: string; tags: LibraryTag[]; mediaIds: string[]; className?: string; onDone: (msg: string, ok: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [pending, start] = useTransition();
  const shown = filter.trim() ? tags.filter((t) => foldText(t.name).includes(foldText(filter.trim()))) : tags;
  const apply = (mode: "add" | "remove") =>
    start(async () => {
      const r = await setTagsAction(slug, mode, [...picked], mediaIds);
      onDone(r.ok ? (mode === "add" ? `Tags aplicadas a ${mediaIds.length} arquivo(s).` : `Tags removidas de ${mediaIds.length} arquivo(s).`) : (r.message ?? "Não foi possível concluir."), r.ok);
      if (r.ok) {
        setOpen(false);
        setPicked(new Set());
      }
    });
  return (
    <>
      <Button size="sm" variant="outline" className={className} onClick={() => setOpen(true)} disabled={tags.length === 0} title={tags.length === 0 ? "Crie tags em “Gerenciar tags”" : undefined} data-testid="tags-bulk-open">
        <Tag /> Tags
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-sm" data-testid="tags-bulk">
          <DialogHeader>
            <DialogTitle>Tags de {mediaIds.length} arquivo(s)</DialogTitle>
            <DialogDescription>Marque as tags e escolha aplicar ou remover. Os arquivos não são alterados de outra forma.</DialogDescription>
          </DialogHeader>
          {tags.length > 8 && <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filtrar tags" aria-label="Filtrar tags" className="h-9" />}
          <ul className="grid max-h-64 gap-0.5 overflow-y-auto">
            {shown.map((t) => (
              <li key={t.id}>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-1 hover:bg-accent/40">
                  <input
                    type="checkbox"
                    className="size-5 accent-[var(--primary)]"
                    checked={picked.has(t.id)}
                    onChange={() =>
                      setPicked((s) => {
                        const n = new Set(s);
                        if (n.has(t.id)) n.delete(t.id);
                        else n.add(t.id);
                        return n;
                      })
                    }
                  />
                  <TagChip tag={t} />
                </label>
              </li>
            ))}
          </ul>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={pending || picked.size === 0} onClick={() => apply("remove")} data-testid="tags-bulk-remove">
              Remover
            </Button>
            <Button type="button" disabled={pending || picked.size === 0} onClick={() => apply("add")} data-testid="tags-bulk-add">
              Aplicar
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** V5.1: tags de um arquivo no painel de detalhes (editor adiciona e remove; leitor só vê). */
export function MediaTags({ slug, mediaId, tagIds, tags, canEdit }: { slug: string; mediaId: string; tagIds: string[]; tags: LibraryTag[]; canEdit: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const byId = new Map(tags.map((t) => [t.id, t]));
  const mine = tagIds.map((id) => byId.get(id)).filter((t): t is LibraryTag => !!t);
  const others = tags.filter((t) => !tagIds.includes(t.id));
  const change = (mode: "add" | "remove", id: string) =>
    start(async () => {
      const r = await setTagsAction(slug, mode, [id], [mediaId]);
      setMsg(r.ok ? null : (r.message ?? "Não foi possível alterar as tags."));
      if (r.ok) router.refresh();
    });
  if (!mine.length && (!canEdit || !tags.length)) return null;
  return (
    <div className="grid gap-2" data-testid="media-detail-tags">
      <span className="text-sm font-medium">Tags</span>
      <div className="flex flex-wrap items-center gap-1.5">
        {mine.map((t) => (
          <TagChip key={t.id} tag={t} removeLabel={`Remover a tag ${t.name}`} onRemove={canEdit && !pending ? () => change("remove", t.id) : undefined} />
        ))}
        {!mine.length && <span className="text-xs text-muted-foreground">Sem tags.</span>}
      </div>
      {canEdit && others.length > 0 && (
        <NativeSelect
          aria-label="Adicionar tag"
          value=""
          disabled={pending}
          onChange={(e) => e.target.value && change("add", e.target.value)}
          className="h-9 max-w-56"
          data-testid="media-detail-tag-add"
        >
          <option value="">+ Adicionar tag</option>
          {others.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </NativeSelect>
      )}
      {msg && (
        <p role="alert" className="text-xs text-destructive">
          {msg}
        </p>
      )}
    </div>
  );
}
