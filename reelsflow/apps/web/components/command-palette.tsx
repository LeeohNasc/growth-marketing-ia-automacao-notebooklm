"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { ArrowRight, CornerDownLeft, Moon, Search, Sun, UserRound } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { NAV_ITEMS } from "@/lib/nav";
import { cn } from "@/lib/utils";

type Cmd = { id: string; label: string; hint: string; group: string; keywords: string; run: () => void; icon?: React.ReactNode };

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Paleta de comandos (Ctrl/⌘ + K): ir para qualquer tela existente e alternar o tema. Só leva a rotas reais;
 * não executa ações destrutivas nem publica nada. Padrão de combobox com lista (ARIA 1.2).
 */
export function CommandPalette({ slug }: { slug: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const router = useRouter();
  const { setTheme } = useTheme();
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("cf:command-palette", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("cf:command-palette", onOpen);
    };
  }, []);

  const commands = useMemo<Cmd[]>(() => {
    const go = (path: string) => () => router.push(`/w/${slug}/${path}`);
    const nav: Cmd[] = NAV_ITEMS.flatMap((item) =>
      item.sections.map((s, i) => ({
        id: `nav:${s.path}`,
        label: i === 0 || item.sections.length === 1 ? item.label : `${item.label} › ${s.label}`,
        hint: i === 0 ? item.description : s.label,
        group: "Ir para",
        keywords: norm(`${item.label} ${s.label} ${item.description}`),
        run: go(s.path),
        icon: <item.icon className="size-4" aria-hidden />,
      })),
    );
    return [
      { id: "new", label: "Criar publicação", hint: "Publicação rápida", group: "Ações", keywords: "criar nova publicar post video agendar", run: go("create/quick"), icon: <ArrowRight className="size-4" aria-hidden /> },
      ...nav,
      { id: "me", label: "Minha conta", hint: "Perfil, segurança, privacidade", group: "Ações", keywords: "conta perfil senha privacidade exportar", run: () => router.push("/account"), icon: <UserRound className="size-4" aria-hidden /> },
      { id: "light", label: "Tema claro", hint: "Preferência deste navegador", group: "Preferências", keywords: "tema claro light", run: () => setTheme("light"), icon: <Sun className="size-4" aria-hidden /> },
      { id: "dark", label: "Tema escuro", hint: "Preferência deste navegador", group: "Preferências", keywords: "tema escuro dark", run: () => setTheme("dark"), icon: <Moon className="size-4" aria-hidden /> },
    ];
  }, [router, setTheme, slug]);

  const results = useMemo(() => {
    const t = norm(q.trim());
    if (!t) return commands;
    return commands.filter((c) => t.split(/\s+/).every((w) => norm(c.label).includes(w) || c.keywords.includes(w)));
  }, [commands, q]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = (c: Cmd | undefined) => {
    if (!c) return;
    setOpen(false);
    setQ("");
    c.run();
  };

  let lastGroup = "";
  return (
    <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) setQ(""); }}>
      <DialogContent hideClose className="top-[18vh] max-w-xl translate-y-0 gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">Paleta de comandos</DialogTitle>
        <DialogDescription className="sr-only">Digite para filtrar. Use as setas para escolher e Enter para abrir.</DialogDescription>
        <div className="flex items-center gap-2 border-b px-4">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <input
            autoFocus
            role="combobox"
            aria-expanded
            aria-controls="cmd-list"
            aria-autocomplete="list"
            aria-activedescendant={results[active] ? `cmd-${results[active]!.id}` : undefined}
            aria-label="Buscar tela ou ação"
            placeholder="Buscar tela ou ação…"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
              else if (e.key === "Enter") { e.preventDefault(); choose(results[active]); }
            }}
            className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <kbd className="rounded border bg-muted px-1.5 py-0.5 font-sans text-[11px] text-muted-foreground">Esc</kbd>
        </div>
        <ul id="cmd-list" role="listbox" ref={listRef} aria-label="Resultados" className="scrollbar-rf max-h-[min(60vh,26rem)] overflow-y-auto p-2">
          {results.length === 0 && <li className="px-3 py-8 text-center text-sm text-muted-foreground">Nada encontrado para “{q}”.</li>}
          {results.map((c, i) => {
            const header = c.group !== lastGroup ? ((lastGroup = c.group), c.group) : null;
            return (
              <li key={c.id} role="presentation">
                {header && <p role="presentation" className="text-eyebrow px-3 pb-1 pt-3 text-muted-foreground first:pt-1">{header}</p>}
                <div
                  id={`cmd-${c.id}`}
                  role="option"
                  aria-selected={i === active}
                  data-index={i}
                  onMouseMove={() => setActive(i)}
                  onClick={() => choose(c)}
                  className={cn("flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm", i === active ? "bg-accent text-foreground" : "text-foreground/90")}
                >
                  <span className={cn("grid size-7 shrink-0 place-items-center rounded-md border bg-card", i === active ? "text-primary" : "text-muted-foreground")}>{c.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{c.label}</span>
                    <span className="block truncate text-xs text-muted-foreground">{c.hint}</span>
                  </span>
                  {i === active && <CornerDownLeft className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
                </div>
              </li>
            );
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

/** Botão do cabeçalho que abre a paleta (também abre com Ctrl/⌘ + K). */
export function CommandPaletteTrigger() {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event("cf:command-palette"))}
      className="flex h-8 items-center gap-2 rounded-md border bg-card px-2.5 text-sm text-muted-foreground shadow-xs transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Search className="size-3.5" aria-hidden />
      <span className="hidden md:inline">Buscar</span>
      <kbd className="hidden rounded border bg-muted px-1 font-sans text-[11px] md:inline">Ctrl K</kbd>
      <span className="sr-only md:hidden">Abrir busca de telas e ações</span>
    </button>
  );
}
