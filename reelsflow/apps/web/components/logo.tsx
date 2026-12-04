import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * Marca CriaFlow: monograma com um "C" aberto que conduz a um ponto, a ideia que flui até a publicação.
 * Cores da referência visual: bloco roxo primário, "C" branco, ponto lavanda. Mesmo desenho do monograma anterior
 * (o símbolo das referências, um triângulo, não foi adotado sem autorização explícita de troca de marca).
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn("size-7 shrink-0", className)}>
      <rect width="32" height="32" rx="8" className="fill-primary" />
      <path d="M21.5 10.2A8 8 0 1 0 21.5 21.8" fill="none" strokeWidth="3.2" strokeLinecap="round" stroke="#ffffff" />
      <circle cx="23.2" cy="16" r="2.6" fill="#c4b5fd" />
    </svg>
  );
}

export function Logo({ href = "/", className, markClassName }: { href?: string; className?: string; markClassName?: string }) {
  return (
    <Link href={href} className={cn("inline-flex items-center gap-2.5 text-[15px] font-bold tracking-tight", className)}>
      <LogoMark className={markClassName} />
      <span>CriaFlow</span>
    </Link>
  );
}
