"use client";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy, ImageOff, Palette, Plus, Save, Trash2, X } from "lucide-react";
import {
  BRAND_KIT_MAX,
  BRAND_PALETTE_MAX,
  CAPTION_PRESETS,
  CAPTION_PRESET_IDS,
  CAPTION_PRESET_LABEL,
  DEFAULT_BRAND_KIT,
  SAFE_PLATFORMS,
  SAFE_PLATFORM_LABEL,
  SAFE_ZONES,
  STUDIO_FONTS,
  STUDIO_FORMATS,
  STUDIO_FORMAT_LABEL,
  WATERMARK_POSITIONS,
  brandCaptionStyle,
  normalizeBrandKit,
  type BrandKit,
  type CaptionPreset,
} from "@reelsflow/domain";
import { FontPicker } from "@/components/creative/font-picker";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Input, NativeSelect } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { loadFont } from "@/lib/creative/fonts";
import { cn } from "@/lib/utils";
import { deleteBrandKitAction, duplicateBrandKitAction, saveBrandKitAction } from "./actions";

export type BrandKitItem = { id: string; name: string; kit: BrandKit; updatedAt: string };
export type BrandLogo = { id: string; name: string; url: string | null };

const POS_LABEL = { tl: "Superior esquerdo", tr: "Superior direito", bl: "Inferior esquerdo", br: "Inferior direito" } as const;

/** Prévia aproximada (CSS) de um quadro 9:16 com a zona segura, a legenda e o logotipo do kit. */
export function BrandPreview({ kit, logo, className }: { kit: BrandKit; logo?: BrandLogo | null; className?: string }) {
  const st = brandCaptionStyle(kit);
  const z = SAFE_ZONES[kit.safePlatform];
  const [readyFont, setReadyFont] = useState<string | null>(null);
  const fontReady = readyFont === st.font;
  useEffect(() => {
    void loadFont(st.font).then(() => setReadyFont(st.font), () => undefined);
  }, [st.font]);
  const words = ["Sua", "marca", "em", "100%", "destaque"];
  const family = fontReady ? `"${STUDIO_FONTS[st.font].family}", system-ui` : "system-ui";
  const pos = kit.watermark.position;
  return (
    <div className={cn("relative aspect-[9/16] w-full overflow-hidden rounded-lg bg-gradient-to-b from-slate-600 via-slate-800 to-slate-950", className)} aria-label="Prévia do kit" role="img" data-testid="brand-preview">
      {/* zona segura da rede (tracejado = área livre da interface do app) */}
      <div className="absolute border border-dashed border-white/35" style={{ top: `${z.top * 100}%`, bottom: `${z.bottom * 100}%`, left: `${z.left * 100}%`, right: `${z.right * 100}%` }} aria-hidden />
      {kit.watermark.enabled && kit.logoMediaId && (
        <div
          className="absolute grid place-items-center overflow-hidden rounded bg-white/20"
          style={{ width: `${kit.watermark.size * 100}%`, aspectRatio: "1", opacity: kit.watermark.opacity, [pos[0] === "t" ? "top" : "bottom"]: "4%", [pos[1] === "l" ? "left" : "right"]: "4%" }}
          aria-hidden
        >
          {logo?.url ? (
            // eslint-disable-next-line @next/next/no-img-element -- URL assinada temporária
            <img src={logo.url} alt="" className="h-full w-full object-contain" />
          ) : <span className="text-[8px] text-white">logo</span>}
        </div>
      )}
      <div className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2 text-center leading-tight" style={{ top: `${st.y * 100}%`, width: `${st.maxWidth * 100}%` }}>
        <span
          className={cn("inline px-1", st.box && "rounded")}
          style={{
            fontFamily: family,
            fontWeight: st.weight,
            fontSize: "clamp(10px, 7cqw, 22px)",
            color: st.color,
            textTransform: st.uppercase ? "uppercase" : undefined,
            textShadow: st.stroke ? `0 0 2px ${st.strokeColor ?? "#000"}, 0 0 2px ${st.strokeColor ?? "#000"}` : undefined,
            background: st.box ? `${st.boxColor ?? "#000000"}${Math.round((st.boxOpacity ?? 0.6) * 255).toString(16).padStart(2, "0")}` : undefined,
            boxDecorationBreak: "clone",
          }}
        >
          {words.map((w, i) => (
            <span key={i} style={{ color: i === 3 && st.emphasis ? st.emphasis : i === 1 && st.wordHighlight ? st.highlight : undefined }}>
              {w}{" "}
            </span>
          ))}
        </span>
      </div>
      {kit.brandName && <span className="absolute bottom-2 left-2 max-w-[60%] truncate text-[10px] text-white/80">{kit.brandName}</span>}
    </div>
  );
}

function ColorField({ label, value, onChange, disabled, testId }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean; testId?: string }) {
  return (
    <label className="flex min-h-11 items-center justify-between gap-2 text-sm">
      {label}
      <input type="color" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className="h-9 w-12 cursor-pointer rounded border bg-transparent" aria-label={label} data-testid={testId} />
    </label>
  );
}

export function BrandKits({ slug, canEdit, kits, logos }: { slug: string; canEdit: boolean; kits: BrandKitItem[]; logos: BrandLogo[] }) {
  const router = useRouter();
  const ask = useConfirm();
  const [selId, setSelId] = useState<string | null>(kits[0]?.id ?? null);
  const current = kits.find((k) => k.id === selId) ?? null;
  const [draft, setDraft] = useState<{ id: string | null; name: string; kit: BrandKit }>(() => (current ? { id: current.id, name: current.name, kit: current.kit } : { id: null, name: "", kit: DEFAULT_BRAND_KIT }));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const logoById = useMemo(() => new Map(logos.map((l) => [l.id, l])), [logos]);
  const dirty = !current ? draft.name.trim() !== "" || JSON.stringify(draft.kit) !== JSON.stringify(DEFAULT_BRAND_KIT) : draft.name !== current.name || JSON.stringify(draft.kit) !== JSON.stringify(current.kit);

  const pick = (k: BrandKitItem | null) => {
    setSelId(k?.id ?? null);
    setDraft(k ? { id: k.id, name: k.name, kit: k.kit } : { id: null, name: "", kit: DEFAULT_BRAND_KIT });
    setMsg(null);
  };
  // o nome da marca é digitado livre (espaços); o resto é normalizado a cada mudança e tudo de novo ao salvar
  const set = (patch: Partial<BrandKit>) => setDraft((d) => ({ ...d, kit: { ...normalizeBrandKit({ ...d.kit, ...patch }), brandName: patch.brandName ?? d.kit.brandName } }));
  const setCap = (patch: Partial<BrandKit["caption"]>) => set({ caption: { ...draft.kit.caption, ...patch } });
  const k = draft.kit;
  const ro = !canEdit;
  const run = (fn: () => Promise<{ ok: boolean; message?: string; id?: string; name?: string }>, ok: string, after?: (id?: string, name?: string) => void) =>
    start(async () => {
      const r = await fn();
      setMsg({ ok: r.ok, text: r.ok ? ok : (r.message ?? "Não foi possível concluir.") });
      if (r.ok) {
        after?.(r.id, r.name);
        router.refresh();
      }
    });

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[16rem_minmax(0,1fr)]">
      <nav aria-label="Kits" className="grid gap-2">
        <ul className="grid gap-1" data-testid="brand-list">
          {kits.map((it) => (
            <li key={it.id}>
              <button
                type="button"
                onClick={() => pick(it)}
                aria-current={it.id === selId || undefined}
                className={cn("flex min-h-11 w-full items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-sm hover:bg-accent/40", it.id === selId && "border-primary bg-primary/5")}
              >
                <span className="flex shrink-0 -space-x-1" aria-hidden>
                  {(it.kit.palette.length ? it.kit.palette : [it.kit.caption.color, it.kit.caption.highlight]).slice(0, 4).map((c, i) => (
                    <span key={i} className="size-4 rounded-full border border-background" style={{ background: c }} />
                  ))}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium">{it.name}</span>
              </button>
            </li>
          ))}
          {kits.length === 0 && <li className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">Nenhum kit ainda. Crie o primeiro com o logotipo, as cores e as fontes da marca.</li>}
        </ul>
        {canEdit && (
          <Button type="button" variant="outline" onClick={() => pick(null)} disabled={kits.length >= BRAND_KIT_MAX} data-testid="brand-new">
            <Plus /> Novo kit
          </Button>
        )}
        {kits.length >= BRAND_KIT_MAX && <p className="text-xs text-muted-foreground">Limite de {BRAND_KIT_MAX} kits.</p>}
      </nav>

      <section aria-label={draft.id ? `Editar ${draft.name}` : "Novo kit"} className="grid gap-5 rounded-xl border bg-card p-4 md:grid-cols-[minmax(0,1fr)_14rem]">
        <div className="grid content-start gap-5">
          <fieldset className="grid gap-3" disabled={ro}>
            <legend className="mb-1 text-sm font-semibold">Marca</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1">
                <Label htmlFor="kit-name">Nome do kit</Label>
                <Input id="kit-name" value={draft.name} maxLength={80} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} placeholder="Ex.: Principal, Black Friday" data-testid="brand-kit-name" />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="brand-name">Nome da marca</Label>
                <Input id="brand-name" value={k.brandName} maxLength={80} onChange={(e) => setDraft((d) => ({ ...d, kit: { ...d.kit, brandName: e.target.value.slice(0, 80) } }))} placeholder="Como aparece para o público" />
              </div>
            </div>
            <div className="grid gap-1">
              <span className="text-sm font-medium">Logotipo (imagem da biblioteca)</span>
              {logos.length === 0 ? (
                <p className="text-xs text-muted-foreground">Envie o logotipo em JPG para a Biblioteca para escolhê-lo aqui.</p>
              ) : (
                <div className="flex gap-2 overflow-x-auto pb-1" role="radiogroup" aria-label="Logotipo" data-testid="brand-logos">
                  <button type="button" role="radio" aria-checked={!k.logoMediaId} onClick={() => set({ logoMediaId: null })} className={cn("grid size-14 shrink-0 place-items-center rounded-lg border text-[10px] text-muted-foreground", !k.logoMediaId && "ring-2 ring-primary")}>
                    <ImageOff className="size-4" aria-hidden />
                    Nenhum
                  </button>
                  {logos.map((l) => (
                    <button key={l.id} type="button" role="radio" aria-checked={k.logoMediaId === l.id} aria-label={l.name} title={l.name} onClick={() => set({ logoMediaId: l.id })} className={cn("size-14 shrink-0 overflow-hidden rounded-lg border bg-muted", k.logoMediaId === l.id && "ring-2 ring-primary")}>
                      {l.url ? (
                        // eslint-disable-next-line @next/next/no-img-element -- URL assinada temporária
                        <img src={l.url} alt="" className="h-full w-full object-contain" />
                      ) : <span className="text-[10px]">{l.name.slice(0, 10)}</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="grid gap-1">
              <span className="text-sm font-medium">Paleta de cores</span>
              <div className="flex flex-wrap items-center gap-2" data-testid="brand-palette">
                {k.palette.map((c, i) => (
                  <span key={i} className="flex items-center gap-0.5 rounded-lg border p-0.5">
                    <input type="color" value={c} aria-label={`Cor ${i + 1} da paleta`} onChange={(e) => set({ palette: k.palette.map((x, j) => (j === i ? e.target.value : x)) })} className="h-9 w-10 cursor-pointer rounded bg-transparent" />
                    <Button type="button" size="icon" variant="ghost" className="size-9" aria-label={`Remover cor ${i + 1}`} onClick={() => set({ palette: k.palette.filter((_, j) => j !== i) })}>
                      <X />
                    </Button>
                  </span>
                ))}
                {k.palette.length < BRAND_PALETTE_MAX && (
                  <Button type="button" size="sm" variant="outline" className="h-11" onClick={() => set({ palette: [...k.palette, k.palette.length ? "#ffffff" : k.caption.highlight] })} data-testid="brand-add-color">
                    <Palette /> Adicionar cor
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">A 1ª cor é usada nos textos quando você aplica o kit a um projeto com essa opção marcada.</p>
            </div>
          </fieldset>

          <fieldset className="grid gap-3" disabled={ro}>
            <legend className="mb-1 text-sm font-semibold">Fontes e legendas</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1 text-sm">
                Fonte dos títulos (textos)
                <FontPicker value={k.fonts.title} onChange={(id) => set({ fonts: { ...k.fonts, title: id } })} disabled={ro} label="Fonte dos títulos" />
              </div>
              <div className="grid gap-1 text-sm">
                Fonte das legendas
                <FontPicker value={k.fonts.captions} onChange={(id) => set({ fonts: { ...k.fonts, captions: id }, caption: { ...k.caption, font: id } })} disabled={ro} label="Fonte das legendas" />
              </div>
            </div>
            <label className="grid gap-1 text-sm">
              Estilo de legenda
              <NativeSelect
                value={k.caption.preset}
                onChange={(e) => {
                  const p = (CAPTION_PRESET_IDS as readonly string[]).includes(e.target.value) ? (e.target.value as CaptionPreset) : "bold";
                  set({ caption: { ...CAPTION_PRESETS[p], balance: k.caption.balance, font: k.fonts.captions } });
                }}
                data-testid="brand-caption-preset"
              >
                {CAPTION_PRESET_IDS.map((p) => (
                  <option key={p} value={p}>
                    {CAPTION_PRESET_LABEL[p]}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <div className="grid gap-x-4 sm:grid-cols-2">
              <ColorField label="Cor do texto" value={k.caption.color} onChange={(v) => setCap({ color: v })} disabled={ro} testId="brand-caption-color" />
              <ColorField label="Cor da palavra falada" value={k.caption.highlight} onChange={(v) => setCap({ highlight: v })} disabled={ro} />
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={k.caption.uppercase} onChange={(e) => setCap({ uppercase: e.target.checked })} /> Letras maiúsculas
              </label>
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={k.caption.stroke} onChange={(e) => setCap({ stroke: e.target.checked })} /> Contorno
              </label>
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={k.caption.box} onChange={(e) => setCap({ box: e.target.checked })} /> Fundo atrás do texto
              </label>
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={!!k.caption.balance} onChange={(e) => setCap({ balance: e.target.checked || undefined })} /> Equilibrar as linhas
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={!!k.accent} onChange={(e) => set({ accent: e.target.checked ? (k.palette[1] ?? "#ffd400") : null })} data-testid="brand-accent" /> Destacar palavras importantes
              </label>
              {k.accent && <ColorField label="Cor de destaque" value={k.accent} onChange={(v) => set({ accent: v })} disabled={ro} />}
            </div>
          </fieldset>

          <fieldset className="grid gap-3" disabled={ro}>
            <legend className="mb-1 text-sm font-semibold">Marca-d&apos;água e enquadramento</legend>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={k.watermark.enabled} disabled={!k.logoMediaId} onChange={(e) => set({ watermark: { ...k.watermark, enabled: e.target.checked } })} data-testid="brand-watermark" />
              Usar o logotipo como marca-d&apos;água {!k.logoMediaId && <span className="text-xs text-muted-foreground">(escolha um logotipo)</span>}
            </label>
            {k.watermark.enabled && (
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="grid gap-1 text-sm">
                  Posição
                  <NativeSelect value={k.watermark.position} onChange={(e) => set({ watermark: { ...k.watermark, position: WATERMARK_POSITIONS.find((p) => p === e.target.value) ?? "br" } })}>
                    {WATERMARK_POSITIONS.map((p) => (
                      <option key={p} value={p}>
                        {POS_LABEL[p]}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
                <label className="grid gap-1 text-sm">
                  Tamanho ({Math.round(k.watermark.size * 100)}%)
                  <input type="range" min={6} max={40} value={Math.round(k.watermark.size * 100)} onChange={(e) => set({ watermark: { ...k.watermark, size: Number(e.target.value) / 100 } })} className="h-11" />
                </label>
                <label className="grid gap-1 text-sm">
                  Opacidade ({Math.round(k.watermark.opacity * 100)}%)
                  <input type="range" min={10} max={100} value={Math.round(k.watermark.opacity * 100)} onChange={(e) => set({ watermark: { ...k.watermark, opacity: Number(e.target.value) / 100 } })} className="h-11" />
                </label>
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-sm">
                Formato padrão (edição em massa)
                <NativeSelect value={k.format} onChange={(e) => set({ format: STUDIO_FORMATS.find((f) => f === e.target.value) ?? "9:16" })}>
                  {STUDIO_FORMATS.map((f) => (
                    <option key={f} value={f}>
                      {STUDIO_FORMAT_LABEL[f]}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <label className="grid gap-1 text-sm">
                Margens de segurança da rede
                <NativeSelect value={k.safePlatform} onChange={(e) => set({ safePlatform: SAFE_PLATFORMS.find((p) => p === e.target.value) ?? "instagram_reels" })} data-testid="brand-safe-platform">
                  {SAFE_PLATFORMS.map((p) => (
                    <option key={p} value={p}>
                      {SAFE_PLATFORM_LABEL[p]}
                    </option>
                  ))}
                </NativeSelect>
              </label>
            </div>
            <p className="text-xs text-muted-foreground">A legenda do kit é ajustada para caber na área livre da rede escolhida. Nos Cortes automáticos vale a rede de destino de cada corte.</p>
          </fieldset>

          {msg && (
            <p role={msg.ok ? "status" : "alert"} className={cn("text-sm", msg.ok ? "text-muted-foreground" : "text-destructive")} data-testid="brand-message">
              {msg.text}
            </p>
          )}
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={pending || !draft.name.trim() || (!dirty && !!draft.id)} onClick={() => run(() => saveBrandKitAction(slug, { id: draft.id, name: draft.name, config: draft.kit }), "Kit salvo.", (id) => {
                    if (!id) return;
                    setSelId(id);
                    setDraft((d) => ({ ...d, id }));
                  })} data-testid="brand-save">
                <Save /> {draft.id ? "Salvar alterações" : "Criar kit"}
              </Button>
              {draft.id && (
                <>
                  <Button type="button" variant="outline" disabled={pending || kits.length >= BRAND_KIT_MAX} onClick={() => run(() => duplicateBrandKitAction(slug, draft.id!), "Kit duplicado.", (id, name) => {
                    // abre a cópia (mesmo estilo, nome com "(cópia)")
                    if (!id) return;
                    setSelId(id);
                    setDraft((d) => ({ id, name: name ?? d.name, kit: current?.kit ?? d.kit }));
                  })} data-testid="brand-duplicate">
                    <Copy /> Duplicar
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="text-destructive"
                    disabled={pending}
                    onClick={async () => {
                      if (await ask({ title: `Excluir o kit “${draft.name}”?`, description: "Projetos que já usaram este kit não mudam: o estilo foi copiado para eles.", confirmLabel: "Excluir kit", destructive: true }))
                        run(() => deleteBrandKitAction(slug, draft.id!), "Kit excluído.", () => pick(kits.find((x) => x.id !== draft.id) ?? null));
                    }}
                    data-testid="brand-delete"
                  >
                    <Trash2 /> Excluir
                  </Button>
                </>
              )}
            </div>
          )}
          {!canEdit && <p className="text-sm text-muted-foreground">Você pode ver os kits; criar e editar exige o papel de editor.</p>}
        </div>
        <div className="grid content-start gap-2">
          <BrandPreview kit={k} logo={k.logoMediaId ? logoById.get(k.logoMediaId) : null} className="mx-auto max-w-56 [container-type:inline-size]" />
          <p className="text-center text-[11px] text-muted-foreground">Prévia aproximada. O tracejado mostra a área livre da interface de {SAFE_PLATFORM_LABEL[k.safePlatform]}.</p>
        </div>
      </section>
    </div>
  );
}
