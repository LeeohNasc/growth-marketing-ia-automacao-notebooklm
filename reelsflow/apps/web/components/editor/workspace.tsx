"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowLeft, Check, ChevronRight, Loader2, Pencil, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

/*
 * Peças compartilhadas pelos editores imersivos do Studio (Editor de Vídeo, Tela Dividida, Auto Clips, Card Editorial).
 * Só apresentação: nenhuma delas grava dados nem dispara ações por conta própria — recebem o que o editor já faz.
 */

/** Tamanho de painel ajustável (px), lembrado só neste navegador (preferência de visualização, não dado do projeto). */
export function usePanelSize(key: string, { min, max, initial }: { min: number; max: number; initial: number }) {
  const [size, setSize] = useState(initial);
  useEffect(() => {
    // Lido após a hidratação: o servidor não conhece o armazenamento do navegador.
    const raf = requestAnimationFrame(() => {
      try {
        const v = Number(localStorage.getItem(key));
        if (v >= min && v <= max) setSize(v);
      } catch {
        /* armazenamento indisponível: fica o tamanho padrão */
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [key, min, max]);
  const set = (v: number) => {
    const n = Math.round(Math.min(max, Math.max(min, v)));
    setSize(n);
    try {
      localStorage.setItem(key, String(n));
    } catch {
      /* sem persistência */
    }
  };
  return [size, set, { min, max, initial }] as const;
}

/**
 * Maior caixa com a proporção `ratio` (largura/altura) que cabe no elemento medido — para a prévia ocupar todo o palco
 * sem distorcer, em qualquer janela. Retorna null antes da primeira medição (o CSS de fallback vale até lá).
 */
export function useFitBox(ref: React.RefObject<HTMLElement | null>, ratio: number) {
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e!.contentRect;
      if (width < 1 || height < 1) return setBox(null);
      const w = Math.min(width, height * ratio);
      const next = { w: Math.floor(w), h: Math.floor(w / ratio) };
      setBox((b) => (b && b.w === next.w && b.h === next.h ? b : next));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, ratio]);
  return box;
}

/**
 * Alça de redimensionamento acessível (role="separator"): arrastar com mouse/toque, setas do teclado (±20 px),
 * Home/End (mínimo/máximo) e duplo clique (volta ao padrão).
 * - `axis="x"`: alça vertical entre colunas; `grow="right"` quando arrastar para a direita aumenta o painel.
 * - `axis="y"`: alça horizontal; `grow="up"` quando arrastar para cima aumenta o painel (ex.: linha do tempo).
 */
export function ResizeHandle({
  label,
  value,
  min,
  max,
  initial,
  onChange,
  axis = "x",
  grow = axis === "x" ? "right" : "up",
  className,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  initial: number;
  onChange: (v: number) => void;
  axis?: "x" | "y";
  grow?: "right" | "left" | "up" | "down";
  className?: string;
}) {
  const from = useRef<{ p: number; v: number } | null>(null);
  const sign = grow === "right" || grow === "down" ? 1 : -1;
  const pos = (e: React.PointerEvent) => (axis === "x" ? e.clientX : e.clientY);
  // Teclas na direção visual: em alça vertical ←/→; em horizontal ↑/↓.
  const keyDelta = (k: string) => {
    if (axis === "x") return k === "ArrowRight" ? 20 * sign : k === "ArrowLeft" ? -20 * sign : 0;
    return k === "ArrowDown" ? 20 * sign : k === "ArrowUp" ? -20 * sign : 0;
  };
  return (
    <div
      role="separator"
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      tabIndex={0}
      title="Arraste para redimensionar (duplo clique restaura)"
      className={cn(
        "group z-20 touch-none focus-visible:outline-none",
        axis === "x" ? "w-3 cursor-col-resize" : "h-3 cursor-row-resize",
        className,
      )}
      onPointerDown={(e) => {
        from.current = { p: pos(e), v: value };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => from.current && onChange(from.current.v + (pos(e) - from.current.p) * sign)}
      onPointerUp={() => (from.current = null)}
      onPointerCancel={() => (from.current = null)}
      onDoubleClick={() => onChange(initial)}
      onKeyDown={(e) => {
        const d = keyDelta(e.key);
        if (e.key === "Home") onChange(min);
        else if (e.key === "End") onChange(max);
        else if (d) onChange(value + d);
        else return;
        e.preventDefault();
      }}
    >
      <span
        aria-hidden
        className={cn(
          "block bg-transparent transition-colors group-hover:bg-primary/60 group-focus-visible:bg-primary",
          axis === "x" ? "mx-auto h-full w-px" : "my-auto h-px w-full",
        )}
      />
    </div>
  );
}

/** Seção plana do painel de propriedades (sem cartão aninhado): título curto e separador inferior. */
export function PanelSection({
  title,
  action,
  className,
  children,
  ...rest
}: { title?: React.ReactNode; action?: React.ReactNode; className?: string; children: React.ReactNode } & Omit<React.HTMLAttributes<HTMLElement>, "title">) {
  return (
    <section className={cn("grid gap-3 border-b py-4 last:border-b-0", className)} {...rest}>
      {(title || action) && (
        <div className="flex min-h-8 items-center justify-between gap-2">
          {title && <h2 className="text-sm font-semibold">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** Estado do salvamento automático, compacto (ícone + texto curto), anunciado a leitores de tela. */
export function SaveStatus({ state, className }: { state: "saved" | "pending" | "error"; className?: string }) {
  return (
    <span
      role="status"
      aria-live="polite"
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs",
        state === "error" ? "text-destructive" : "text-muted-foreground",
        className,
      )}
    >
      {state === "pending" ? (
        <Loader2 className="size-3.5 animate-spin" aria-hidden />
      ) : state === "error" ? (
        <AlertCircle className="size-3.5" aria-hidden />
      ) : (
        <Check className="size-3.5" aria-hidden />
      )}
      <span data-label>{state === "pending" ? "Salvando…" : state === "error" ? "Não salvo — verifique a conexão" : "Salvo"}</span>
    </span>
  );
}

/** Nome editável na própria barra superior (campo real; o salvamento é do editor). */
export function TitleInput({
  id,
  label,
  value,
  placeholder,
  disabled,
  maxLength = 120,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  disabled?: boolean;
  maxLength?: number;
  onChange: (v: string) => void;
}) {
  return (
    <div className="relative min-w-0 flex-1 md:max-w-[18rem]">
      <input
        id={id}
        aria-label={label}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className="h-8 w-full truncate rounded-md border border-input/60 bg-transparent pl-2 pr-7 text-sm font-medium transition-colors placeholder:text-muted-foreground hover:border-input focus-visible:border-input focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:border-transparent"
      />
      {!disabled && <Pencil className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />}
    </div>
  );
}

/**
 * Barra superior dos editores: voltar, trilha "Studio › ferramenta" (o h1), nome editável, estado e ações.
 * A trilha some visualmente abaixo de 1280 px (continua para leitores de tela) para caber em 1024/1366 px.
 */
export function EditorHeader({
  backHref,
  backLabel = "Voltar para Studio",
  tool,
  icon,
  title,
  status,
  actions,
  className,
}: {
  backHref: string;
  backLabel?: string;
  tool: string;
  icon?: React.ReactNode;
  title?: React.ReactNode;
  status?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("flex h-12 shrink-0 items-center gap-1.5 border-b px-2 md:gap-2 md:px-3", className)}>
      <Link
        href={backHref}
        aria-label={backLabel}
        title={backLabel}
        className="grid size-8 shrink-0 place-items-center rounded-lg border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowLeft className="size-4" aria-hidden />
      </Link>
      <div className={cn("flex shrink-0 items-center gap-1.5", title && "max-lg:sr-only")}>
        <span className="flex items-center gap-1 text-sm text-muted-foreground max-xl:sr-only">
          Studio <Sparkles className="size-3.5 text-sidebar-sparkle" aria-hidden />
        </span>
        <ChevronRight className="size-3.5 text-muted-foreground max-xl:hidden" aria-hidden />
        {icon && <span className="text-muted-foreground [&_svg]:size-4" aria-hidden>{icon}</span>}
        <h1 className="whitespace-nowrap text-sm font-semibold">{tool}</h1>
      </div>
      {title && <span aria-hidden className="mx-1 hidden h-5 w-px shrink-0 bg-border lg:block" />}
      {title}
      {status}
      {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
      {/* Lugar do botão do Zellon Assistant nos editores em tela cheia: o botão se posiciona aqui (assistant-widget),
          em vez de flutuar sobre painéis e linha do tempo. */}
      <span data-assistant-slot aria-hidden className={cn("size-9 shrink-0", !actions && "ml-auto")} />
    </header>
  );
}
