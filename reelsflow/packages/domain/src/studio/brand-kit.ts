/**
 * Creative Productivity V5.0 — kit de identidade visual (por workspace).
 *
 * O kit é um MODELO: aplicar copia o estilo para o projeto (legenda, marca-d'água, fonte/cor dos textos). Editar ou
 * excluir o kit nunca altera projetos que já existem; aplicar em um projeto existente é sempre uma ação explícita,
 * com lista do que muda e desfazer.
 */
import { CAPTION_PRESETS, normalizeCaptionStyle, type CaptionStyle, type StudioCaptions } from "./captions";
import { SAFE_PLATFORMS, fitCaptionToSafeZone, type SafePlatform } from "./safe-zones";
import { STUDIO_FONT_IDS, type StudioFontId } from "./text";
import {
  STUDIO_FORMATS,
  WATERMARK_DEFAULT,
  WATERMARK_POSITIONS,
  setWatermark,
  updateText,
  type StudioConfig,
  type StudioFormat,
  type StudioWatermark,
  type WatermarkPosition,
} from "./timeline";

export const BRAND_KIT_MAX = 20;
export const BRAND_PALETTE_MAX = 8;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX = /^#[0-9a-f]{6}$/i;

export type BrandKit = {
  version: 1;
  /** nome da marca (exibido; pode ser diferente do nome do kit) */
  brandName: string;
  /** imagem da biblioteca do MESMO workspace (o banco confere) */
  logoMediaId: string | null;
  palette: string[];
  fonts: { title: StudioFontId; captions: StudioFontId };
  /** estilo das legendas (a fonte vem de fonts.captions; a altura e a largura vêm da zona segura) */
  caption: CaptionStyle;
  /** cor das palavras importantes (destaque inteligente); null = desligado */
  accent: string | null;
  watermark: { enabled: boolean; position: WatermarkPosition; size: number; opacity: number };
  /** enquadramento padrão para projetos novos (edição em massa) e rede da zona segura */
  format: StudioFormat;
  safePlatform: SafePlatform;
};

export const DEFAULT_BRAND_KIT: BrandKit = {
  version: 1,
  brandName: "",
  logoMediaId: null,
  palette: [],
  fonts: { title: CAPTION_PRESETS.bold.font, captions: CAPTION_PRESETS.bold.font },
  caption: { ...CAPTION_PRESETS.bold, balance: true },
  accent: null,
  watermark: { enabled: false, ...WATERMARK_DEFAULT },
  format: "9:16",
  safePlatform: "instagram_reels",
};

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const pick = <T extends string>(list: readonly T[], v: unknown, d: T): T => (list.includes(v as T) ? (v as T) : d);
const clamp = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const color = (v: unknown) => (typeof v === "string" && HEX.test(v) ? v.toLowerCase() : null);
const cleanName = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Lê um kit salvo (qualquer forma) e devolve um kit válido; campos ruins voltam ao padrão. */
export function normalizeBrandKit(raw: unknown): BrandKit {
  const o = obj(raw);
  const f = obj(o.fonts);
  const w = obj(o.watermark);
  const fonts = { title: pick(STUDIO_FONT_IDS, f.title, DEFAULT_BRAND_KIT.fonts.title), captions: pick(STUDIO_FONT_IDS, f.captions, DEFAULT_BRAND_KIT.fonts.captions) };
  const palette = [...new Set((Array.isArray(o.palette) ? o.palette : []).map(color).filter((c): c is string => !!c))].slice(0, BRAND_PALETTE_MAX);
  const cap = normalizeCaptionStyle({ ...DEFAULT_BRAND_KIT.caption, ...obj(o.caption), font: fonts.captions });
  const accent = color(o.accent);
  return {
    version: 1,
    brandName: cleanName(o.brandName, 80),
    logoMediaId: typeof o.logoMediaId === "string" && UUID_RE.test(o.logoMediaId) ? o.logoMediaId.toLowerCase() : null,
    palette,
    fonts,
    caption: { ...cap, ...(accent ? { emphasis: accent } : { emphasis: undefined }) },
    accent,
    watermark: {
      enabled: w.enabled === true,
      position: pick(WATERMARK_POSITIONS, w.position, WATERMARK_DEFAULT.position),
      size: Math.round(clamp(w.size, 0.06, 0.4, WATERMARK_DEFAULT.size) * 1000) / 1000,
      opacity: Math.round(clamp(w.opacity, 0.1, 1, WATERMARK_DEFAULT.opacity) * 100) / 100,
    },
    format: pick(STUDIO_FORMATS, o.format, DEFAULT_BRAND_KIT.format),
    safePlatform: pick(SAFE_PLATFORMS, o.safePlatform, DEFAULT_BRAND_KIT.safePlatform),
  };
}

/** Remove campos vazios do JSON salvo (o banco guarda só o necessário). */
export function serializeBrandKit(kit: BrandKit): Record<string, unknown> {
  const k = normalizeBrandKit(kit);
  const { emphasis: _e, ...caption } = k.caption;
  return { ...k, caption };
}

/** Nome do kit para "Duplicar": "X (cópia)", "X (cópia 2)"… sem repetir nomes existentes. */
export function duplicateKitName(name: string, existing: readonly string[]): string {
  const base = cleanName(name, 68) || "Kit";
  const taken = new Set(existing.map((n) => n.trim().toLowerCase()));
  for (let i = 1; i < 100; i++) {
    const n = i === 1 ? `${base} (cópia)` : `${base} (cópia ${i})`;
    if (!taken.has(n.toLowerCase())) return n;
  }
  return `${base} (cópia ${Date.now().toString(36)})`;
}

/** Estilo de legenda do kit, ajustado à zona segura da rede (do kit ou a indicada). */
export function brandCaptionStyle(kit: BrandKit, opts: { platform?: SafePlatform | null; y?: number } = {}): CaptionStyle {
  const style = normalizeCaptionStyle({ ...kit.caption, font: kit.fonts.captions, ...(opts.y !== undefined ? { y: opts.y } : {}) });
  const withAccent: CaptionStyle = { ...style, ...(kit.accent ? { emphasis: kit.accent } : {}), balance: kit.caption.balance };
  if (!kit.accent) delete withAccent.emphasis;
  if (!withAccent.balance) delete withAccent.balance;
  const platform = opts.platform === null ? null : (opts.platform ?? kit.safePlatform);
  return platform ? fitCaptionToSafeZone(withAccent, platform) : withAccent;
}

/** Marca-d'água do kit (precisa de logotipo e de estar ligada). */
export function brandWatermark(kit: BrandKit): StudioWatermark | null {
  if (!kit.watermark.enabled || !kit.logoMediaId) return null;
  return { mediaId: kit.logoMediaId, position: kit.watermark.position, size: kit.watermark.size, opacity: kit.watermark.opacity };
}

export type BrandApplyOptions = { captions: boolean; watermark: boolean; texts: boolean };
export type BrandApplyChange = { what: "captions" | "watermark" | "texts"; label: string };

/**
 * Aplica o kit a um projeto (cópia): nada muda além do que foi marcado. Devolve também a lista do que mudou, para a
 * confirmação na tela. Textos: só fonte (títulos) e cor (1ª cor da paleta), sem mexer em posição, tempo ou conteúdo.
 */
export function applyBrandKit(
  cfg: StudioConfig,
  caps: StudioCaptions | null,
  kit: BrandKit,
  opts: BrandApplyOptions,
): { cfg: StudioConfig; caps: StudioCaptions | null; changes: BrandApplyChange[] } {
  const changes: BrandApplyChange[] = [];
  let nextCfg = cfg;
  let nextCaps = caps;
  if (opts.captions && caps) {
    nextCaps = { ...caps, style: brandCaptionStyle(kit, { y: caps.style.y }) };
    if (JSON.stringify(nextCaps.style) !== JSON.stringify(caps.style)) changes.push({ what: "captions", label: "Estilo das legendas" });
  }
  if (opts.watermark) {
    const wm = brandWatermark(kit);
    if (wm) {
      const before = JSON.stringify(cfg.watermark ?? null);
      nextCfg = setWatermark(nextCfg, wm);
      if (JSON.stringify(nextCfg.watermark ?? null) !== before) changes.push({ what: "watermark", label: "Marca-d'água (logotipo)" });
    }
  }
  if (opts.texts && (cfg.texts?.length ?? 0) > 0) {
    const colorFirst = kit.palette[0];
    let n = 0;
    for (const t of nextCfg.texts ?? []) {
      const patch: Partial<typeof t> = {};
      if (t.font !== kit.fonts.title) patch.font = kit.fonts.title;
      if (colorFirst && t.color !== colorFirst) patch.color = colorFirst;
      if (Object.keys(patch).length) {
        nextCfg = updateText(nextCfg, t.id, patch);
        n++;
      }
    }
    if (n) changes.push({ what: "texts", label: `${n} texto(s): fonte${colorFirst ? " e cor" : ""}` });
  }
  return { cfg: nextCfg, caps: nextCaps, changes };
}
