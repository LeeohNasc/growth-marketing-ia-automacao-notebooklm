/**
 * Zellon AI Studio — filtros e correção de cor. Regras puras, sem I/O.
 *
 * A prévia e o arquivo final usam EXATAMENTE estas funções sobre os pixels RGBA (8 bits): uma tabela por canal
 * (exposição → temperatura → brilho → contraste → esmaecimento) seguida da saturação em aritmética inteira.
 * Mesma entrada = mesmos bytes, em qualquer navegador (não depende de `ctx.filter` nem de GPU).
 */

export type ColorPreset = "none" | "clean" | "cinematic" | "fashion" | "vintage" | "bw";
/** Ajustes manuais, cada um em −1…1 (0 = neutro). */
export type ColorAdjust = { exposure: number; brightness: number; contrast: number; saturation: number; temperature: number };
/** Cor de um clipe: preset × intensidade (0…1) + ajustes manuais somados. */
export type ClipColor = { preset: ColorPreset; intensity: number; adjust: ColorAdjust };
/** Parâmetros efetivos (o que a tabela aplica). `fade` (0…0,3) só vem de presets. */
export type ColorParams = ColorAdjust & { fade: number };

export const COLOR_ADJUST_KEYS = ["exposure", "brightness", "contrast", "saturation", "temperature"] as const;
export const NEUTRAL_ADJUST: ColorAdjust = { exposure: 0, brightness: 0, contrast: 0, saturation: 0, temperature: 0 };
export const NEUTRAL_COLOR: ClipColor = { preset: "none", intensity: 1, adjust: NEUTRAL_ADJUST };

const P = (p: Partial<ColorParams>): ColorParams => ({ ...NEUTRAL_ADJUST, fade: 0, ...p });
/** Presets na intensidade máxima (1). */
export const COLOR_PRESETS: Record<ColorPreset, { label: string; params: ColorParams }> = {
  none: { label: "Original", params: P({}) },
  clean: { label: "Clean", params: P({ exposure: 0.06, brightness: 0.02, contrast: 0.1, saturation: 0.1 }) },
  cinematic: { label: "Cinematic", params: P({ contrast: 0.22, saturation: -0.2, temperature: -0.12, fade: 0.04, exposure: -0.04 }) },
  fashion: { label: "Fashion", params: P({ exposure: 0.1, contrast: 0.14, saturation: 0.28, temperature: 0.05 }) },
  vintage: { label: "Vintage", params: P({ contrast: -0.12, saturation: -0.35, temperature: 0.35, fade: 0.12 }) },
  bw: { label: "Black & White", params: P({ saturation: -1, contrast: 0.15 }) },
};
export const COLOR_PRESET_IDS = Object.keys(COLOR_PRESETS) as ColorPreset[];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
/** Arredonda a 3 casas: JSON estável e comparações exatas. */
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Parâmetros efetivos = preset × intensidade + ajustes manuais (cada um limitado à sua faixa). */
export function effectiveColor(c: ClipColor | null | undefined): ColorParams {
  if (!c) return P({});
  const base = COLOR_PRESETS[c.preset]?.params ?? COLOR_PRESETS.none.params;
  const k = clamp(c.intensity, 0, 1);
  const out = P({});
  for (const key of COLOR_ADJUST_KEYS) out[key] = clamp(base[key] * k + c.adjust[key], -1, 1);
  out.fade = clamp(base.fade * k, 0, 0.3);
  return out;
}

export function isNeutralColor(c: ClipColor | null | undefined): boolean {
  const p = effectiveColor(c);
  return p.fade === 0 && COLOR_ADJUST_KEYS.every((k) => Math.abs(p[k]) < 1e-6);
}

/** Lê do banco/JSON; valores fora da faixa são limitados. Neutro vira `undefined` (não ocupa espaço no projeto). */
export function normalizeColor(raw: unknown): ClipColor | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Partial<ClipColor>;
  const preset = COLOR_PRESET_IDS.includes(r.preset as ColorPreset) ? (r.preset as ColorPreset) : "none";
  const a = (r.adjust && typeof r.adjust === "object" ? r.adjust : {}) as Partial<ColorAdjust>;
  const adjust = { ...NEUTRAL_ADJUST };
  for (const k of COLOR_ADJUST_KEYS) adjust[k] = r3(clamp(num(a[k], 0), -1, 1));
  const c: ClipColor = { preset, intensity: r3(clamp(num(r.intensity, 1), 0, 1)), adjust };
  return isNeutralColor(c) ? undefined : c;
}

// ---------------------------------------------------------------- tabela de cor

export type ColorLut = { r: Uint8Array; g: Uint8Array; b: Uint8Array; /** saturação em ponto fixo (256 = 1). */ sat: number };

/** Curva de um canal (entrada 0…1 → saída 0…1), na ordem documentada acima. */
function channel(v: number, p: ColorParams, warm: number): number {
  let x = v * 2 ** (p.exposure * 1.5); // exposição: até ±1,5 stop
  x *= warm; // temperatura: ganho do canal
  x += p.brightness * 0.25; // brilho: deslocamento
  const f = p.contrast >= 0 ? 1 + p.contrast * 1.5 : 1 + p.contrast * 0.75; // contraste em torno do cinza médio
  x = (x - 0.5) * f + 0.5;
  x = p.fade + x * (1 - p.fade); // esmaecimento: pretos levantados
  return clamp(x, 0, 1);
}

/** Tabela pronta para aplicar; `null` quando a cor é neutra (nada a fazer). */
export function buildColorLut(c: ClipColor | null | undefined): ColorLut | null {
  if (isNeutralColor(c)) return null;
  const p = effectiveColor(c);
  const t = p.temperature * 0.15;
  const gains = [1 + t, 1 + t * 0.1, 1 - t];
  const [r, g, b] = gains.map((w) => {
    const lut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) lut[i] = Math.round(channel(i / 255, p, w) * 255);
    return lut;
  }) as [Uint8Array, Uint8Array, Uint8Array];
  return { r, g, b, sat: Math.round((1 + p.saturation) * 256) };
}

/**
 * Aplica a tabela em RGBA, no lugar. `x0`/`x1` limitam às colunas [x0, x1) (comparação antes/depois);
 * sem eles, a imagem inteira. Alfa intocado.
 */
export function applyColorLut(rgba: Uint8Array | Uint8ClampedArray, width: number, lut: ColorLut, x0 = 0, x1 = width): void {
  const { r: R, g: G, b: B, sat } = lut;
  const height = Math.floor(rgba.length / 4 / width);
  const a = Math.max(0, Math.min(width, x0));
  const z = Math.max(a, Math.min(width, x1));
  const s = sat;
  const grey = s === 256;
  for (let y = 0; y < height; y++) {
    let i = (y * width + a) * 4;
    const end = (y * width + z) * 4;
    for (; i < end; i += 4) {
      const r = R[rgba[i]!]!;
      const g = G[rgba[i + 1]!]!;
      const b = B[rgba[i + 2]!]!;
      if (grey) {
        rgba[i] = r;
        rgba[i + 1] = g;
        rgba[i + 2] = b;
        continue;
      }
      // Luma BT.709 em ponto fixo (54 + 183 + 19 = 256).
      const yv = (54 * r + 183 * g + 19 * b) >> 8;
      const nr = yv + (((r - yv) * s) >> 8);
      const ng = yv + (((g - yv) * s) >> 8);
      const nb = yv + (((b - yv) * s) >> 8);
      rgba[i] = nr < 0 ? 0 : nr > 255 ? 255 : nr;
      rgba[i + 1] = ng < 0 ? 0 : ng > 255 ? 255 : ng;
      rgba[i + 2] = nb < 0 ? 0 : nb > 255 ? 255 : nb;
    }
  }
}

/** Chave estável da cor (cache de tabelas). */
export const colorKey = (c: ClipColor | null | undefined) => (isNeutralColor(c) ? "" : JSON.stringify(effectiveColor(c)));
