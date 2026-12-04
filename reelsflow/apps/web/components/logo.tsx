import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * Marca CriaFlow (Clean Premium): monograma em bloco foreground/background com um "C" aberto que conduz a um ponto primário,
 * a ideia que flui até a publicação. O ponto usa a cor de ação; o bloco inverte com o tema.
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn("size-7 shrink-0", className)}>
      <rect width="32" height="32" rx="8" className="fill-foreground" />
      <path d="M21.5 10.2A8 8 0 1 0 21.5 21.8" fill="none" strokeWidth="3.2" strokeLinecap="round" className="stroke-background" />
      <circle cx="23.2" cy="16" r="2.6" className="fill-primary" />
    </svg>
  );
}

export function Logo({ href = "/", className }: { href?: string; className?: string }) {
  return (
    <Link href={href} className={cn("inline-flex items-center gap-2 text-[15px] font-semibold tracking-tight", className)}>
      <LogoMark />
      <span>
        Cria<span className="text-muted-foreground">Flow</span>
      </span>
    </Link>
  );
}
