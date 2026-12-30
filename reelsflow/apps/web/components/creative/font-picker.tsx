"use client";
/**
 * Creative Library — seletor das 15 fontes, compartilhado pelos editores. Cada opção é desenhada na própria fonte com
 * acentos do português, para o usuário ver o resultado antes de escolher. As fontes só são baixadas quando a lista é
 * aberta (uma vez por sessão do navegador), para economizar tráfego.
 */
import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { FONT_CATEGORIES, STUDIO_FONTS, STUDIO_FONT_IDS, type StudioFontId } from "@reelsflow/domain";
import { loadFont } from "@/lib/creative/fonts";
import { cn } from "@/lib/utils";

export const FONT_SAMPLE = "Ação já! Ótimo é você";

export function FontPicker({ value, onChange, disabled, label = "Fonte", allowed }: { value: StudioFontId; onChange: (id: StudioFontId) => void; disabled?: boolean; label?: string; allowed?: readonly StudioFontId[] }) {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState<Partial<Record<StudioFontId, boolean>>>({});
  const root = useRef<HTMLDivElement>(null);
  const ids = allowed ?? STUDIO_FONT_IDS;

  useEffect(() => {
    void loadFont(value).then(() => setReady((r) => ({ ...r, [value]: true })), () => undefined);
  }, [value]);
  useEffect(() => {
    if (!open) return;
    for (const id of ids) void loadFont(id, 400).then(() => setReady((r) => ({ ...r, [id]: true })), () => undefined);
    const close = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open, ids]);

  const family = (id: StudioFontId) => (ready[id] ? `"${STUDIO_FONTS[id].family}", system-ui` : "system-ui");

  return (
    <div ref={root} className="relative" data-font-picker>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        className="flex h-9 w-full items-center justify-between gap-2 rounded-md border bg-background px-2.5 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      >
        <span className="truncate" style={{ fontFamily: family(value) }}>
          {STUDIO_FONTS[value].label}
        </span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {open && (
        <div role="listbox" aria-label={label} tabIndex={-1} className="absolute left-0 right-0 z-50 mt-1 max-h-80 overflow-y-auto rounded-lg border bg-popover p-1 shadow-lg" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
          {FONT_CATEGORIES.map((c) => {
            const fonts = ids.filter((id) => STUDIO_FONTS[id].category === c.id);
            if (!fonts.length) return null;
            return (
              <div key={c.id} role="group" aria-label={c.label}>
                <p className="px-2 pb-0.5 pt-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{c.label}</p>
                {fonts.map((id) => (
                  <button
                    key={id}
                    type="button"
                    role="option"
                    aria-selected={id === value}
                    data-font={id}
                    onClick={() => {
                      onChange(id);
                      setOpen(false);
                    }}
                    className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none", id === value && "bg-primary/10")}
                  >
                    <span className="grid min-w-0 flex-1">
                      <span className="truncate text-[15px] leading-tight" style={{ fontFamily: family(id) }}>
                        {FONT_SAMPLE}
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        {STUDIO_FONTS[id].label}
                        {STUDIO_FONTS[id].weights.length > 1 ? ` · ${STUDIO_FONTS[id].weights.length} pesos` : ""}
                      </span>
                    </span>
                    {id === value && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
