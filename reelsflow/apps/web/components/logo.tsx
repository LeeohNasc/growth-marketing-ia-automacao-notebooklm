import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * Marca Zellon AI. Arquivos recortados da logo oficial (public/brand):
 * - zellon-symbol.png: símbolo "Z" colorido, fundo transparente;
 * - zellon-word-mask.png / zellon-ai-mask.png: letras oficiais usadas como máscara, para "Zellon" seguir a cor do texto
 *   (escuro no tema claro, branco na barra lateral) e "AI" seguir a cor primária.
 * Pendência: trocar pelos arquivos vetoriais (SVG) oficiais quando estiverem disponíveis.
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- arquivo estático pequeno; next/image não traz ganho aqui
    <img src="/brand/zellon-symbol.png" alt="" aria-hidden width={334} height={256} className={cn("h-7 w-auto shrink-0 object-contain", className)} />
  );
}

const mask = (file: string) => ({
  WebkitMaskImage: `url(/brand/${file})`, maskImage: `url(/brand/${file})`,
  WebkitMaskSize: "100% 100%", maskSize: "100% 100%", WebkitMaskRepeat: "no-repeat", maskRepeat: "no-repeat",
});

export function Wordmark({ className }: { className?: string }) {
  return (
    <span role="img" aria-label="Zellon AI" className={cn("relative inline-block h-[0.82em] aspect-[607/120]", className)}>
      <span aria-hidden className="absolute inset-0 bg-current" style={mask("zellon-word-mask.png")} />
      <span aria-hidden className="absolute inset-0 bg-primary" style={mask("zellon-ai-mask.png")} />
    </span>
  );
}

export function Logo({ href = "/", className, markClassName }: { href?: string; className?: string; markClassName?: string }) {
  return (
    <Link href={href} className={cn("inline-flex items-center gap-2.5 text-[15px] font-bold tracking-tight", className)}>
      <LogoMark className={markClassName} />
      <Wordmark />
    </Link>
  );
}
