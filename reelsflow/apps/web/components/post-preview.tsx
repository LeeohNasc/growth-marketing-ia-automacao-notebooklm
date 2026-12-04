"use client";
import { useState } from "react";
import { Bookmark, Film, Heart, MessageCircle, Send, Share2, ThumbsUp } from "lucide-react";
import { SOCIAL_PLATFORM_LABELS, type SocialPlatform } from "@reelsflow/domain";
import { cn } from "@/lib/utils";

export type PreviewAccount = {
  name: string;
  username: string | null;
  platform: string;
  avatarUrl: string | null;
};

/** Formato em que o vídeo vertical aparece em cada rede. */
const FORMAT: Record<string, string> = { instagram: "Instagram · Reels", facebook: "Facebook · Reels", tiktok: "TikTok", youtube: "YouTube · Shorts", mock: "Conta simulada (teste)" };

/** Limite aproximado do texto visível antes do "mais" em cada app. */
const FOLD: Record<string, number> = {
  instagram: 125,
  facebook: 160,
  tiktok: 100,
  youtube: 100,
  mock: 125,
};

/**
 * Prévia APROXIMADA de como a publicação aparece na rede: avatar, nome e @ lado a lado, legenda acima da mídia
 * e área de vídeo 9:16 de tamanho fixo (não "pula" ao trocar de vídeo). Ícones de interação são decorativos.
 */
export function PostPreview({
  account,
  caption,
  thumbUrl,
  durationMs,
  className,
}: {
  account: PreviewAccount | null;
  caption: string;
  thumbUrl: string | null;
  durationMs?: number | null;
  className?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const platform = account?.platform ?? "instagram";
  const fold = FOLD[platform] ?? 125;
  const long = caption.length > fold;
  const shown = long && !expanded ? caption.slice(0, fold).trimEnd() + "…" : caption;
  const networkLabel = SOCIAL_PLATFORM_LABELS[platform as SocialPlatform] ?? platform;
  const vertical = platform === "tiktok" || platform === "youtube";

  return (
    <figure className={cn("grid gap-2", className)} aria-label={`Prévia aproximada no ${networkLabel}`}>
      <p className="text-xs font-medium text-muted-foreground">{FORMAT[platform] ?? networkLabel}</p>
      <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        {/* Cabeçalho do post: avatar + nome + @ lado a lado */}
        <div className="flex items-center gap-2.5 px-3 py-2.5">
          {account?.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- avatar externo da rede, sem otimização
            <img src={account.avatarUrl} alt="" width={32} height={32} referrerPolicy="no-referrer" className="size-8 shrink-0 rounded-full border object-cover" />
          ) : (
            <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/12 text-xs font-semibold text-primary-on-tint">
              {(account?.name ?? "?").slice(0, 1).toUpperCase()}
            </span>
          )}
          <p className="flex min-w-0 items-baseline gap-1.5 text-sm">
            <span className="min-w-0 max-w-[65%] shrink-0 truncate font-semibold">{account?.name ?? "Conta"}</span>
            {account?.username && <span className="min-w-0 truncate text-muted-foreground">@{account.username}</span>}
          </p>
        </div>

        {/* Legenda acima da mídia */}
        <div className="px-3 pb-2.5 text-sm">
          {caption ? (
            <p className="whitespace-pre-wrap break-words">
              {shown}
              {long && (
                <button type="button" onClick={() => setExpanded((v) => !v)} className="ml-1 font-medium text-muted-foreground hover:text-foreground">
                  {expanded ? "menos" : "mais"}
                </button>
              )}
            </p>
          ) : (
            <p className="text-muted-foreground italic">Sem legenda</p>
          )}
        </div>

        {/* Área de mídia estável 9:16 */}
        <div className="relative aspect-[9/16] w-full bg-neutral-950">
          {thumbUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- URL assinada temporária do Storage
            <img src={thumbUrl} alt="" className="absolute inset-0 size-full object-cover" />
          ) : (
            <div className="absolute inset-0 grid place-items-center text-neutral-500">
              <Film className="size-8" aria-hidden />
            </div>
          )}
          {durationMs ? <span className="absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-xs font-medium tabular-nums text-white">{Math.round(durationMs / 1000)} s</span> : null}
          {vertical && (
            <div aria-hidden className="absolute bottom-4 right-2 grid gap-4 text-white drop-shadow">
              {platform === "youtube" ? <ThumbsUp className="size-6" /> : <Heart className="size-6" />}
              <MessageCircle className="size-6" />
              <Share2 className="size-6" />
            </div>
          )}
        </div>

        {!vertical && (
          <div aria-hidden className="flex items-center gap-4 px-3 py-2.5 text-foreground/80">
            {platform === "facebook" ? <ThumbsUp className="size-5" /> : <Heart className="size-5" />}
            <MessageCircle className="size-5" />
            <Send className="size-5" />
            <Bookmark className="ml-auto size-5" />
          </div>
        )}
      </div>
      <figcaption className="text-xs text-muted-foreground">Prévia aproximada. A aparência real varia conforme o app, o dispositivo e o corte aplicado pela rede.</figcaption>
    </figure>
  );
}
