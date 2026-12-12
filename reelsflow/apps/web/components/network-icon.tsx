import { useId } from "react";
import { FlaskConical } from "lucide-react";
import { SOCIAL_PLATFORM_LABELS, type SocialPlatform } from "@reelsflow/domain";
import { cn } from "@/lib/utils";

/**
 * Glifo da rede social (referências 02–04: ícones coloridos de Instagram, TikTok, YouTube), só para identificar a rede.
 * Desenhos simplificados; o nome da rede vai em `title`/aria-label, nunca só a imagem. Conta simulada = frasco.
 */
export function NetworkIcon({ platform, className, decorative = false }: { platform: string | null | undefined; className?: string; decorative?: boolean }) {
  const label = platform === "mock" ? "Conta simulada" : (SOCIAL_PLATFORM_LABELS[platform as SocialPlatform] ?? platform ?? "Rede");
  const a11y = decorative ? { "aria-hidden": true as const } : { role: "img" as const, "aria-label": label };
  const cls = cn("size-6 shrink-0 text-foreground", className);
  // Id único por instância: com um id fixo, se a primeira cópia estiver oculta (display:none), o gradiente some nas demais.
  const gid = `cf-ig-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  switch (platform) {
    case "instagram":
      return (
        <svg viewBox="0 0 24 24" className={cls} {...a11y}>
          <title>{label}</title>
          <defs>
            <linearGradient id={gid} x1="0" y1="1" x2="1" y2="0">
              <stop offset="0" stopColor="#feda75" />
              <stop offset="0.35" stopColor="#fa7e1e" />
              <stop offset="0.6" stopColor="#d62976" />
              <stop offset="0.85" stopColor="#962fbf" />
              <stop offset="1" stopColor="#4f5bd5" />
            </linearGradient>
          </defs>
          <rect x="2" y="2" width="20" height="20" rx="6" fill={`url(#${gid})`} />
          <rect x="6.5" y="6.5" width="11" height="11" rx="3.5" fill="none" stroke="#fff" strokeWidth="1.8" />
          <circle cx="12" cy="12" r="2.7" fill="none" stroke="#fff" strokeWidth="1.8" />
          <circle cx="16.3" cy="7.7" r="1" fill="#fff" />
        </svg>
      );
    case "tiktok":
      return (
        <svg viewBox="0 0 24 24" className={cls} {...a11y}>
          <title>{label}</title>
          <path d="M14.5 3v11.2a3.3 3.3 0 1 1-3.3-3.3" fill="none" stroke="#25f4ee" strokeWidth="2.4" strokeLinecap="round" transform="translate(-0.8 0.6)" />
          <path d="M14.5 3c.4 2.4 1.9 3.9 4.5 4.2" fill="none" stroke="#25f4ee" strokeWidth="2.4" strokeLinecap="round" transform="translate(-0.8 0.6)" />
          <path d="M14.5 3v11.2a3.3 3.3 0 1 1-3.3-3.3" fill="none" stroke="#fe2c55" strokeWidth="2.4" strokeLinecap="round" transform="translate(0.8 -0.4)" />
          <path d="M14.5 3c.4 2.4 1.9 3.9 4.5 4.2" fill="none" stroke="#fe2c55" strokeWidth="2.4" strokeLinecap="round" transform="translate(0.8 -0.4)" />
          <path d="M14.5 3v11.2a3.3 3.3 0 1 1-3.3-3.3" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M14.5 3c.4 2.4 1.9 3.9 4.5 4.2" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );
    case "youtube":
      return (
        <svg viewBox="0 0 24 24" className={cls} {...a11y}>
          <title>{label}</title>
          <rect x="1.5" y="5" width="21" height="14" rx="4" fill="#ff0033" />
          <path d="M10 9v6l5.2-3z" fill="#fff" />
        </svg>
      );
    case "facebook":
      return (
        <svg viewBox="0 0 24 24" className={cls} {...a11y}>
          <title>{label}</title>
          <circle cx="12" cy="12" r="10" fill="#1877f2" />
          <path d="M13.2 21v-6.6h2.2l.4-2.6h-2.6v-1.6c0-.8.3-1.3 1.4-1.3h1.3V6.6a16 16 0 0 0-2-.1c-2 0-3.3 1.2-3.3 3.4v1.9H8.4v2.6h2.2V21" fill="#fff" />
        </svg>
      );
    case "mock":
      return (
        <span className={cn(cls, "grid place-items-center rounded-md border border-dashed border-warning/60 bg-warning/10 text-warning")} {...a11y} title={label}>
          <FlaskConical className="size-3.5" aria-hidden />
        </span>
      );
    default:
      return null;
  }
}
