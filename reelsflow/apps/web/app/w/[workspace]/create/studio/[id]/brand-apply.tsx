"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Palette, Undo2 } from "lucide-react";
import { applyBrandKit, type BrandApplyOptions, type BrandKit, type StudioCaptions, type StudioConfig } from "@reelsflow/domain";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/input";

export type StudioBrandKit = { id: string; name: string; kit: BrandKit };

/**
 * V5.0: aplicar um kit de identidade visual ao projeto aberto. Ação explícita: mostra o que muda antes, só mexe no
 * que for marcado e permite desfazer a aplicação inteira. O kit é copiado (editar o kit depois não muda o projeto).
 */
export function BrandApply({
  slug,
  kits,
  cfg,
  caps,
  disabled,
  onApply,
}: {
  slug: string;
  kits: StudioBrandKit[];
  cfg: StudioConfig;
  caps: StudioCaptions;
  disabled?: boolean;
  onApply: (next: { cfg: StudioConfig; caps: StudioCaptions }, prev: { cfg: StudioConfig; caps: StudioCaptions }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [kitId, setKitId] = useState(kits[0]?.id ?? "");
  const [opts, setOpts] = useState<BrandApplyOptions>({ captions: true, watermark: true, texts: false });
  const [undoState, setUndoState] = useState<{ cfg: StudioConfig; caps: StudioCaptions; name: string } | null>(null);
  const kit = kits.find((k) => k.id === kitId) ?? kits[0];

  const noLogo = kit && (!kit.kit.logoMediaId || !kit.kit.watermark.enabled);
  const noTexts = !(cfg.texts?.length);
  // só o que está marcado E disponível entra na aplicação
  const eff = { captions: opts.captions, watermark: opts.watermark && !noLogo, texts: opts.texts && !noTexts };
  const preview = useMemo(() => (kit ? applyBrandKit(cfg, caps, kit.kit, eff) : null), [kit, cfg, caps, eff.captions, eff.watermark, eff.texts]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <Button type="button" size="sm" variant="ghost" className="h-8 gap-1 px-2 text-[11px]" onClick={() => setOpen(true)} disabled={disabled} data-testid="studio-brand-open" title="Aplicar um kit de identidade visual">
        <Palette className="size-3.5" aria-hidden /> Kit da marca
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md" data-testid="studio-brand">
          <DialogHeader>
            <DialogTitle>Aplicar kit da marca</DialogTitle>
            <DialogDescription>O estilo é copiado para este projeto. Editar ou excluir o kit depois não muda o projeto.</DialogDescription>
          </DialogHeader>
          {kits.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nenhum kit ainda.{" "}
              <Link className="underline" href={`/w/${slug}/brand`}>
                Criar um kit
              </Link>
            </p>
          ) : (
            <div className="grid gap-3 text-sm">
              <label className="grid gap-1">
                Kit
                <NativeSelect value={kit?.id} onChange={(e) => setKitId(e.target.value)} data-testid="studio-brand-kit">
                  {kits.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.name}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <fieldset className="grid gap-1">
                <legend className="mb-1 text-xs text-muted-foreground">Aplicar em</legend>
                <label className="flex min-h-11 items-center gap-2">
                  <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={opts.captions} onChange={(e) => setOpts({ ...opts, captions: e.target.checked })} data-testid="studio-brand-captions" />
                  Estilo das legendas (fonte, cores, destaque e margens da rede)
                </label>
                <label className="flex min-h-11 items-center gap-2">
                  <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={opts.watermark && !noLogo} disabled={!!noLogo} onChange={(e) => setOpts({ ...opts, watermark: e.target.checked })} data-testid="studio-brand-watermark" />
                  Marca-d&apos;água com o logotipo {noLogo && <span className="text-xs text-muted-foreground">(o kit não tem marca-d&apos;água)</span>}
                </label>
                <label className="flex min-h-11 items-center gap-2">
                  <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={opts.texts && !noTexts} disabled={noTexts} onChange={(e) => setOpts({ ...opts, texts: e.target.checked })} data-testid="studio-brand-texts" />
                  Fonte e cor dos textos existentes {noTexts && <span className="text-xs text-muted-foreground">(sem textos)</span>}
                </label>
              </fieldset>
              <div className="rounded-lg border bg-muted/40 p-2" aria-live="polite" data-testid="studio-brand-changes">
                {preview && preview.changes.length > 0 ? (
                  <>
                    <p className="text-xs font-medium">Vai mudar:</p>
                    <ul className="list-disc pl-5 text-xs">
                      {preview.changes.map((c) => (
                        <li key={c.what}>{c.label}</li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">Nada a mudar: o projeto já está com este estilo nas opções marcadas.</p>
                )}
              </div>
              {undoState && (
                <p className="flex items-center gap-2 text-xs" role="status">
                  Kit “{undoState.name}” aplicado.
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8"
                    onClick={() => {
                      onApply({ cfg: undoState.cfg, caps: undoState.caps }, { cfg, caps });
                      setUndoState(null);
                    }}
                    data-testid="studio-brand-undo"
                  >
                    <Undo2 /> Desfazer aplicação
                  </Button>
                </p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Fechar
            </Button>
            {kit && (
              <Button
                type="button"
                disabled={!preview || preview.changes.length === 0}
                onClick={() => {
                  if (!preview) return;
                  setUndoState({ cfg, caps, name: kit.name });
                  onApply({ cfg: preview.cfg, caps: preview.caps ?? caps }, { cfg, caps });
                }}
                data-testid="studio-brand-apply"
              >
                Aplicar
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
