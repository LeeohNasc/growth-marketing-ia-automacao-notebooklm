"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { Layers, Loader2 } from "lucide-react";
import {
  BULK_MAX,
  BULK_SPEEDS,
  CAPTION_PRESET_IDS,
  CAPTION_PRESET_LABEL,
  COLOR_PRESETS,
  COLOR_PRESET_IDS,
  DEFAULT_BULK_PRESET,
  STUDIO_FORMATS,
  TRANSCRIBE_LANGUAGES,
  type BulkPreset,
} from "@reelsflow/domain";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/input";
import { bulkStudioAction, type BulkStudioResult } from "./actions";

const LANG: Record<(typeof TRANSCRIBE_LANGUAGES)[number], string> = { pt: "Português", en: "Inglês", es: "Espanhol" };
const FORMAT_LABEL: Record<(typeof STUDIO_FORMATS)[number], string> = { "9:16": "Vertical 9:16", "1:1": "Quadrado 1:1", "4:5": "Retrato 4:5", "16:9": "Horizontal 16:9" };

/** Edição em massa: mesmo ajuste para vários vídeos → um rascunho do Studio por vídeo (nada é exportado ou publicado). */
export function BulkEdit({ slug, mediaIds, className, onDone, brandKits = [] }: { slug: string; mediaIds: string[]; className?: string; onDone: () => void; brandKits?: { id: string; name: string; format: BulkPreset["format"] }[] }) {
  const [brandId, setBrandId] = useState("");
  const [open, setOpen] = useState(false);
  const [p, setP] = useState<BulkPreset>(DEFAULT_BULK_PRESET);
  const [result, setResult] = useState<BulkStudioResult | null>(null);
  const [pending, start] = useTransition();
  const tooMany = mediaIds.length > BULK_MAX;
  const set = (patch: Partial<BulkPreset>) => setP((x) => ({ ...x, ...patch }));
  return (
    <>
      <Button size="sm" variant="outline" className={className} onClick={() => (setResult(null), setOpen(true))} data-testid="bulk-edit-open">
        <Layers /> Editar em massa
      </Button>
      <Dialog open={open} onOpenChange={(o) => (setOpen(o), !o && result?.ok && onDone())}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Editar {mediaIds.length} vídeo(s) em massa</DialogTitle>
            <DialogDescription>
              Cria um rascunho no Studio para cada vídeo com o mesmo ajuste. Nada é exportado nem publicado; os originais não mudam.
            </DialogDescription>
          </DialogHeader>
          {result?.ok ? (
            <div className="grid gap-2 text-sm" data-testid="bulk-edit-result">
              <p className="font-medium">{result.created.length} rascunho(s) criado(s).</p>
              <ul className="grid max-h-48 gap-1 overflow-y-auto">
                {result.created.map((c) => (
                  <li key={c.id}>
                    <Link className="underline" href={`/w/${slug}/create/studio/${c.id}`}>
                      {c.title}
                    </Link>
                    {c.captions ? " · com legendas" : ""}
                  </li>
                ))}
              </ul>
              {result.created.length > 0 && (
                <Button asChild size="sm" variant="outline" className="justify-self-start">
                  <Link href={`/w/${slug}/create/export?ids=${result.created.map((c) => c.id).join(",")}`} data-testid="bulk-edit-export">
                    Exportar estes rascunhos em lote
                  </Link>
                </Button>
              )}
              {result.skipped.length > 0 && (
                <ul className="grid gap-0.5 text-xs text-muted-foreground">
                  {result.skipped.map((s, i) => (
                    <li key={i}>
                      {s.name}: {s.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <div className="grid gap-3 text-sm">
              {tooMany && <p className="text-destructive">Selecione no máximo {BULK_MAX} vídeos por vez.</p>}
              {brandKits.length > 0 && (
                <label className="grid gap-1 text-xs text-muted-foreground">
                  Kit da marca
                  <NativeSelect
                    value={brandId}
                    onChange={(e) => {
                      setBrandId(e.target.value);
                      const k = brandKits.find((x) => x.id === e.target.value);
                      if (k) set({ format: k.format });
                    }}
                    data-testid="bulk-edit-brand"
                  >
                    <option value="">Nenhum kit</option>
                    {brandKits.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.name}
                      </option>
                    ))}
                  </NativeSelect>
                  {brandId && <span className="text-[11px]">As legendas e a marca-d&apos;água seguem o kit (o estilo abaixo é ignorado).</span>}
                </label>
              )}
              <label className="grid gap-1 text-xs text-muted-foreground">
                Formato
                <NativeSelect value={p.format} onChange={(e) => set({ format: STUDIO_FORMATS.find((f) => f === e.target.value) ?? "9:16" })}>
                  {STUDIO_FORMATS.map((f) => (
                    <option key={f} value={f}>
                      {FORMAT_LABEL[f]}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <label className="grid gap-1 text-xs text-muted-foreground">
                Cor
                <NativeSelect value={p.color} onChange={(e) => set({ color: COLOR_PRESET_IDS.find((c) => c === e.target.value) ?? "none" })}>
                  {COLOR_PRESET_IDS.map((c) => (
                    <option key={c} value={c}>
                      {COLOR_PRESETS[c].label}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <label className="grid gap-1 text-xs text-muted-foreground">
                Velocidade
                <NativeSelect value={String(p.speed)} onChange={(e) => set({ speed: Number(e.target.value) })}>
                  {BULK_SPEEDS.map((s) => (
                    <option key={s} value={s}>
                      {String(s).replace(".", ",")}×
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={p.captions} onChange={(e) => set({ captions: e.target.checked })} />
                Legendas a partir da transcrição salva
              </label>
              {p.captions && (
                <div className="grid grid-cols-2 gap-2">
                  <label className="grid gap-1 text-xs text-muted-foreground">
                    Idioma
                    <NativeSelect value={p.language} onChange={(e) => set({ language: TRANSCRIBE_LANGUAGES.find((l) => l === e.target.value) ?? "pt" })}>
                      {TRANSCRIBE_LANGUAGES.map((l) => (
                        <option key={l} value={l}>
                          {LANG[l]}
                        </option>
                      ))}
                    </NativeSelect>
                  </label>
                  <label className="grid gap-1 text-xs text-muted-foreground">
                    Estilo
                    <NativeSelect value={p.captionPreset} onChange={(e) => set({ captionPreset: CAPTION_PRESET_IDS.find((c) => c === e.target.value) ?? "bold" })}>
                      {CAPTION_PRESET_IDS.map((c) => (
                        <option key={c} value={c}>
                          {CAPTION_PRESET_LABEL[c]}
                        </option>
                      ))}
                    </NativeSelect>
                  </label>
                  <p className="col-span-2 text-[11px] text-muted-foreground">Sem custo de IA: usa a transcrição salva do mesmo arquivo, no idioma escolhido. Vídeos sem ela ficam sem legendas (dá para transcrever depois, no Studio).</p>
                </div>
              )}
              {result && !result.ok && (
                <p className="text-destructive" role="alert">
                  {result.message}
                </p>
              )}
            </div>
          )}
          <DialogFooter>
            {result?.ok ? (
              <Button onClick={() => (setOpen(false), onDone())}>Concluir</Button>
            ) : (
              <Button disabled={pending || tooMany || !mediaIds.length} onClick={() => start(async () => setResult(await bulkStudioAction(slug, mediaIds, p, brandId || null)))} data-testid="bulk-edit-run">
                {pending && <Loader2 className="animate-spin" />} Criar {mediaIds.length} rascunho(s)
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
