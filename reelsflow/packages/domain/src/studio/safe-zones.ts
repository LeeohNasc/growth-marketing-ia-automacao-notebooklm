/**
 * V4 2.4 — margens de segurança (9:16). Frações do quadro que a interface de cada app PODE cobrir (nome, legenda do
 * post, botões laterais, barra superior). Valores conservadores estimados a partir da interface pública dos apps;
 * NÃO são especificações oficiais e mudam com versões do app: a conferência em aparelho real é obrigatória.
 * Só servem para o guia (desenhado por cima da prévia, nunca no vídeo exportado) e para alertas.
 */
import type { CaptionStyle } from "./captions";
import { WATERMARK_MARGIN, type StudioConfig } from "./timeline";

export const SAFE_PLATFORMS = ["instagram_reels", "facebook_reels", "tiktok", "youtube_shorts"] as const;
export type SafePlatform = (typeof SAFE_PLATFORMS)[number];
export type SafeInsets = { top: number; bottom: number; left: number; right: number };
export const SAFE_PLATFORM_LABEL: Record<SafePlatform, string> = {
  instagram_reels: "Instagram Reels",
  facebook_reels: "Facebook Reels",
  tiktok: "TikTok",
  youtube_shorts: "YouTube Shorts",
};
export const SAFE_ZONES: Record<SafePlatform, SafeInsets> = {
  instagram_reels: { top: 0.12, bottom: 0.22, left: 0.05, right: 0.13 },
  facebook_reels: { top: 0.12, bottom: 0.25, left: 0.05, right: 0.13 },
  tiktok: { top: 0.1, bottom: 0.25, left: 0.05, right: 0.15 },
  youtube_shorts: { top: 0.1, bottom: 0.22, left: 0.05, right: 0.15 },
};

export type Box = { x: number; y: number; w: number; h: number };
export type SafeIssue = { kind: "text" | "caption" | "overlay" | "watermark"; id: string; label: string; sides: ("top" | "bottom" | "left" | "right")[] };

/** Lados da área insegura que a caixa (frações do quadro) invade. Tolerância de 0,5% para arredondamentos. */
export function boxIntrusion(b: Box, z: SafeInsets): SafeIssue["sides"] {
  const tol = 0.005;
  const out: SafeIssue["sides"] = [];
  if (b.y < z.top - tol) out.push("top");
  if (b.y + b.h > 1 - z.bottom + tol) out.push("bottom");
  if (b.x < z.left - tol) out.push("left");
  if (b.x + b.w > 1 - z.right + tol) out.push("right");
  return out;
}

/** Caixa aproximada do bloco de legenda (2 linhas no máximo considerado). W/H = proporção do quadro. */
export function captionBox(style: Pick<CaptionStyle, "size" | "y" | "maxWidth">, W: number, H: number, lines = 2): Box {
  const fontPx = style.size * Math.min(W, H);
  const h = (fontPx * 1.2 * lines + fontPx * 0.3) / H;
  return { x: (1 - style.maxWidth) / 2, y: style.y - h / 2, w: style.maxWidth, h };
}

/**
 * Alertas para textos, legenda, sobreposições (PiP) e marca d'água em regiões potencialmente cobertas.
 * Caixas aproximadas (sem medir a fonte): servem para avisar, não para garantir.
 */
export function safeZoneIssues(cfg: StudioConfig, caption: Pick<CaptionStyle, "size" | "y" | "maxWidth"> | null, platform: SafePlatform, W = 1080, H = 1920): SafeIssue[] {
  if ((cfg.format ?? "9:16") !== "9:16") return [];
  const z = SAFE_ZONES[platform];
  const out: SafeIssue[] = [];
  const minSide = Math.min(W, H);
  for (const t of cfg.texts ?? []) {
    const fontPx = t.size * minSide;
    const longest = Math.max(1, ...t.text.split("\n").map((l) => l.length));
    const w = Math.min(t.maxWidth, (longest * fontPx * 0.55) / W);
    const lines = Math.max(t.text.split("\n").length, Math.ceil((longest * fontPx * 0.55) / W / Math.max(0.05, t.maxWidth)));
    const h = (lines * fontPx * 1.2) / H;
    const x = t.align === "left" ? t.x : t.align === "right" ? t.x - w : t.x - w / 2;
    const sides = boxIntrusion({ x, y: t.y - h / 2, w, h }, z);
    if (sides.length) out.push({ kind: "text", id: t.id, label: `Texto “${t.text.slice(0, 30)}”`, sides });
  }
  if (caption) {
    const sides = boxIntrusion(captionBox(caption, W, H), z);
    if (sides.length) out.push({ kind: "caption", id: "captions", label: "Legenda", sides });
  }
  for (const o of cfg.overlays ?? []) {
    if (o.layout !== "pip") continue;
    const w = o.size;
    const h = (o.size * W * (9 / 16)) / H;
    const sides = boxIntrusion({ x: o.x - w / 2, y: o.y - h / 2, w, h }, z);
    if (sides.length) out.push({ kind: "overlay", id: o.id, label: "Sobreposição (imagem sobre imagem)", sides });
  }
  const wm = cfg.watermark;
  if (wm) {
    const w = wm.size;
    const h = (wm.size * W) / H; // aproximação quadrada
    const m = WATERMARK_MARGIN * minSide;
    const box = wm.free && wm.x !== undefined && wm.y !== undefined
      ? { x: wm.x - w / 2, y: wm.y - h / 2, w, h }
      : { x: wm.position.endsWith("l") ? m / W : 1 - w - m / W, y: wm.position.startsWith("t") ? m / H : 1 - h - m / H, w, h };
    const sides = boxIntrusion(box, z);
    if (sides.length) out.push({ kind: "watermark", id: "watermark", label: "Marca d'água", sides });
  }
  return out;
}

export const SAFE_SIDE_LABEL: Record<SafeIssue["sides"][number], string> = { top: "topo", bottom: "base", left: "lado esquerdo", right: "lado direito" };

/**
 * V4.1: legenda ajustada à área segura da rede — largura máxima ≤ largura segura centrada e altura (y) dentro de
 * [topo, 1 − base]. Mantém o resto do estilo. Se já couber, devolve o mesmo objeto (nada a desfazer).
 */
export function fitCaptionToSafeZone<T extends Pick<CaptionStyle, "size" | "y" | "maxWidth">>(style: T, platform: SafePlatform, W = 1080, H = 1920): T {
  const z = SAFE_ZONES[platform];
  const maxW = Math.round((1 - 2 * Math.max(z.left, z.right)) * 1000) / 1000;
  const maxWidth = Math.min(style.maxWidth, maxW);
  const box = captionBox({ ...style, maxWidth }, W, H);
  const half = box.h / 2;
  const lo = z.top + half;
  const hi = 1 - z.bottom - half;
  const y = lo > hi ? (z.top + 1 - z.bottom) / 2 : Math.min(hi, Math.max(lo, style.y));
  const r = (v: number) => Math.round(v * 1000) / 1000;
  if (r(y) === style.y && maxWidth === style.maxWidth) return style;
  return { ...style, maxWidth, y: r(y) };
}
