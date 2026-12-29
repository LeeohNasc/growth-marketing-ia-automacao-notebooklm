/**
 * Zellon AI — biblioteca criativa de cor (Creative Library V1.0): 30 filtros em 5 categorias + 15 ajustes de imagem.
 * Regras puras, sem I/O. Compartilhada pelos quatro editores (Editor de vídeo, Auto Clips, Tela Dividida e Card).
 *
 * A prévia e o arquivo final usam EXATAMENTE estas funções sobre os pixels RGBA (8 bits), nesta ordem:
 *   1. tabela por canal: exposição → temperatura/matiz → brilho → contraste → tons (sombras, realces, pretos,
 *      brancos) → esmaecimento;
 *   2. saturação (inteira) e vibração (protege tons já saturados);
 *   3. tonalização dividida por luminância (só filtros: cor nas sombras e nos realces);
 *   4. nitidez (máscara de nitidez 3×3), vinheta e grão (determinístico por pixel e quadro).
 * Mesma entrada = mesmos bytes, em qualquer navegador (não depende de `ctx.filter` nem de GPU). Uma etapa neutra não
 * é executada; projetos salvos antes desta versão (6 filtros, 5 ajustes) geram os mesmos bytes de antes.
 */

export type ColorPreset =
  | "none"
  // Natural
  | "clean" | "natural" | "vivid" | "bright" | "soft" | "crisp"
  // Cinema
  | "cinematic" | "teal_orange" | "blockbuster" | "moody" | "dramatic" | "night"
  // Retrô
  | "vintage" | "film" | "polaroid" | "seventies" | "faded" | "sepia"
  // Estilo
  | "fashion" | "pastel" | "golden" | "cool" | "neon" | "food"
  // Preto e branco
  | "bw" | "noir" | "silver" | "mono_soft" | "mono_warm" | "mono_cool";

/** Os 5 ajustes da primeira versão: sempre presentes no projeto salvo. */
export const LEGACY_ADJUST_KEYS = ["exposure", "brightness", "contrast", "saturation", "temperature"] as const;
/** Os 10 ajustes novos: só gravados quando diferentes de zero (projetos antigos continuam iguais). */
export const EXTRA_ADJUST_KEYS = ["tint", "vibrance", "highlights", "shadows", "whites", "blacks", "fade", "vignette", "grain", "sharpness"] as const;
export const COLOR_ADJUST_KEYS = [...LEGACY_ADJUST_KEYS, ...EXTRA_ADJUST_KEYS] as const;
export type ColorAdjustKey = (typeof COLOR_ADJUST_KEYS)[number];
/** Ajustes manuais. Os 5 primeiros em −1…1; os novos opcionais (ausente = 0). Faixas em `ADJUST_RANGE`. */
export type ColorAdjust = Record<(typeof LEGACY_ADJUST_KEYS)[number], number> & Partial<Record<(typeof EXTRA_ADJUST_KEYS)[number], number>>;
/** Cor de um clipe (ou mídia): filtro × intensidade (0…1) + ajustes manuais somados. */
export type ClipColor = { preset: ColorPreset; intensity: number; adjust: ColorAdjust };

/** Faixa de cada ajuste: vinheta, grão, nitidez e esmaecimento só vão de 0 a 1. */
export const ADJUST_RANGE: Record<ColorAdjustKey, readonly [number, number]> = {
  exposure: [-1, 1], brightness: [-1, 1], contrast: [-1, 1], saturation: [-1, 1], temperature: [-1, 1],
  tint: [-1, 1], vibrance: [-1, 1], highlights: [-1, 1], shadows: [-1, 1], whites: [-1, 1], blacks: [-1, 1],
  fade: [0, 1], vignette: [0, 1], grain: [0, 1], sharpness: [0, 1],
};

/** Tonalização dividida: cor (−1…1 por canal) somada às sombras e aos realces, na força `amount` (0…1). */
export type SplitTone = { shadow: readonly [number, number, number]; highlight: readonly [number, number, number]; amount: number };
/** Parâmetros efetivos (o que o processamento aplica). `fade` já em 0…0,3; `tone` só vem de filtros. */
export type ColorParams = Record<ColorAdjustKey, number> & { tone: SplitTone | null };

export const NEUTRAL_ADJUST: ColorAdjust = { exposure: 0, brightness: 0, contrast: 0, saturation: 0, temperature: 0 };
export const NEUTRAL_COLOR: ClipColor = { preset: "none", intensity: 1, adjust: NEUTRAL_ADJUST };

const ZERO = Object.fromEntries(COLOR_ADJUST_KEYS.map((k) => [k, 0])) as Record<ColorAdjustKey, number>;
const P = (p: Partial<ColorParams>): ColorParams => ({ ...ZERO, tone: null, ...p });
const tone = (shadow: [number, number, number], highlight: [number, number, number], amount: number): SplitTone => ({ shadow, highlight, amount });

export const FILTER_CATEGORIES = [
  { id: "natural", label: "Natural" },
  { id: "cinema", label: "Cinema" },
  { id: "retro", label: "Retrô" },
  { id: "style", label: "Estilo" },
  { id: "mono", label: "Preto e branco" },
] as const;
export type FilterCategory = (typeof FILTER_CATEGORIES)[number]["id"];

/**
 * Filtros na intensidade máxima (1). Os 6 primeiros (none, clean, cinematic, fashion, vintage, bw) mantêm nomes e
 * valores da primeira versão, para que projetos salvos fiquem idênticos. `fade` aqui já está na escala 0…0,3.
 */
export const COLOR_PRESETS: Record<ColorPreset, { label: string; category: FilterCategory | null; params: ColorParams }> = {
  none: { label: "Original", category: null, params: P({}) },
  // Natural
  clean: { label: "Clean", category: "natural", params: P({ exposure: 0.06, brightness: 0.02, contrast: 0.1, saturation: 0.1 }) },
  natural: { label: "Natural", category: "natural", params: P({ contrast: 0.06, vibrance: 0.25, shadows: 0.15, highlights: -0.15 }) },
  vivid: { label: "Vívido", category: "natural", params: P({ contrast: 0.16, saturation: 0.2, vibrance: 0.35, sharpness: 0.25 }) },
  bright: { label: "Luminoso", category: "natural", params: P({ exposure: 0.16, shadows: 0.3, highlights: -0.2, vibrance: 0.15 }) },
  soft: { label: "Suave", category: "natural", params: P({ contrast: -0.18, highlights: -0.25, shadows: 0.2, saturation: -0.08, fade: 0.04 }) },
  crisp: { label: "Nítido", category: "natural", params: P({ contrast: 0.12, sharpness: 0.55, blacks: -0.15, whites: 0.1, vibrance: 0.1 }) },
  // Cinema
  cinematic: { label: "Cinematic", category: "cinema", params: P({ contrast: 0.22, saturation: -0.2, temperature: -0.12, fade: 0.04, exposure: -0.04 }) },
  teal_orange: { label: "Teal & Orange", category: "cinema", params: P({ contrast: 0.18, saturation: 0.05, tone: tone([-0.6, 0.15, 0.55], [0.6, 0.2, -0.45], 0.35) }) },
  blockbuster: { label: "Blockbuster", category: "cinema", params: P({ contrast: 0.3, blacks: -0.25, vibrance: 0.2, vignette: 0.35, tone: tone([-0.3, 0, 0.4], [0.35, 0.15, -0.2], 0.25) }) },
  moody: { label: "Sombrio", category: "cinema", params: P({ exposure: -0.12, contrast: 0.15, saturation: -0.3, shadows: -0.2, vignette: 0.5, fade: 0.05 }) },
  dramatic: { label: "Dramático", category: "cinema", params: P({ contrast: 0.42, highlights: -0.3, shadows: -0.25, saturation: -0.12, vignette: 0.45, sharpness: 0.3 }) },
  night: { label: "Azul noturno", category: "cinema", params: P({ exposure: -0.1, temperature: -0.45, tint: 0.08, contrast: 0.12, saturation: -0.15, tone: tone([-0.2, 0, 0.5], [0, 0.1, 0.3], 0.25) }) },
  // Retrô
  vintage: { label: "Vintage", category: "retro", params: P({ contrast: -0.12, saturation: -0.35, temperature: 0.35, fade: 0.12 }) },
  film: { label: "Filme 35 mm", category: "retro", params: P({ contrast: 0.1, saturation: -0.12, fade: 0.06, grain: 0.45, tone: tone([0, 0.25, 0.2], [0.3, 0.15, -0.1], 0.2) }) },
  polaroid: { label: "Polaroid", category: "retro", params: P({ exposure: 0.08, contrast: -0.1, temperature: 0.15, tint: 0.1, fade: 0.1, vignette: 0.3, tone: tone([0, 0.3, 0.35], [0.4, 0.25, 0], 0.25) }) },
  seventies: { label: "Anos 70", category: "retro", params: P({ temperature: 0.45, tint: 0.12, saturation: -0.1, contrast: -0.05, fade: 0.08, grain: 0.3 }) },
  faded: { label: "Desbotado", category: "retro", params: P({ contrast: -0.3, saturation: -0.4, fade: 0.2, highlights: -0.15 }) },
  sepia: { label: "Sépia", category: "retro", params: P({ saturation: -1, contrast: 0.05, fade: 0.06, tone: tone([0.45, 0.2, -0.25], [0.5, 0.3, 0], 0.45) }) },
  // Estilo
  fashion: { label: "Fashion", category: "style", params: P({ exposure: 0.1, contrast: 0.14, saturation: 0.28, temperature: 0.05 }) },
  pastel: { label: "Pastel", category: "style", params: P({ exposure: 0.1, contrast: -0.22, saturation: -0.25, fade: 0.1, tint: 0.06, tone: tone([0.2, 0.1, 0.4], [0.3, 0.2, 0.25], 0.2) }) },
  golden: { label: "Golden hour", category: "style", params: P({ temperature: 0.4, exposure: 0.05, highlights: -0.15, vibrance: 0.25, tone: tone([0.2, 0.05, -0.2], [0.55, 0.35, 0], 0.3) }) },
  cool: { label: "Frio", category: "style", params: P({ temperature: -0.35, tint: -0.05, contrast: 0.08, vibrance: 0.1 }) },
  neon: { label: "Neon", category: "style", params: P({ contrast: 0.3, saturation: 0.45, vibrance: 0.3, blacks: -0.2, tint: 0.15, tone: tone([0.35, -0.1, 0.6], [-0.2, 0.4, 0.5], 0.3) }) },
  food: { label: "Gastronomia", category: "style", params: P({ exposure: 0.06, temperature: 0.18, vibrance: 0.4, contrast: 0.1, sharpness: 0.3 }) },
  // Preto e branco
  bw: { label: "Black & White", category: "mono", params: P({ saturation: -1, contrast: 0.15 }) },
  noir: { label: "Noir", category: "mono", params: P({ saturation: -1, contrast: 0.45, blacks: -0.3, vignette: 0.55, grain: 0.25 }) },
  silver: { label: "Prata", category: "mono", params: P({ saturation: -1, contrast: 0.1, highlights: 0.2, whites: 0.2, sharpness: 0.3 }) },
  mono_soft: { label: "P&B suave", category: "mono", params: P({ saturation: -1, contrast: -0.15, fade: 0.08, shadows: 0.2 }) },
  mono_warm: { label: "P&B quente", category: "mono", params: P({ saturation: -1, contrast: 0.12, tone: tone([0.3, 0.12, -0.15], [0.3, 0.2, 0.05], 0.3) }) },
  mono_cool: { label: "P&B frio", category: "mono", params: P({ saturation: -1, contrast: 0.12, tone: tone([-0.15, 0.05, 0.35], [-0.05, 0.05, 0.25], 0.3) }) },
};
export const COLOR_PRESET_IDS = Object.keys(COLOR_PRESETS) as ColorPreset[];
/** Os 30 filtros (sem o "Original"), na ordem das categorias. */
export const FILTER_IDS = COLOR_PRESET_IDS.filter((id) => id !== "none");

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
/** Arredonda a 3 casas: JSON estável e comparações exatas. */
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const adj = (a: ColorAdjust, k: ColorAdjustKey) => (a as Record<string, number | undefined>)[k] ?? 0;

/** Parâmetros efetivos = filtro × intensidade + ajustes manuais (cada um limitado à sua faixa). */
export function effectiveColor(c: ClipColor | null | undefined): ColorParams {
  if (!c) return P({});
  const base = COLOR_PRESETS[c.preset]?.params ?? COLOR_PRESETS.none.params;
  const k = clamp(c.intensity, 0, 1);
  const out = P({});
  for (const key of COLOR_ADJUST_KEYS) {
    if (key === "fade") continue;
    const [lo, hi] = ADJUST_RANGE[key];
    out[key] = clamp(base[key] * k + adj(c.adjust, key), lo, hi);
  }
  // esmaecimento: filtro (já em 0…0,3) + ajuste manual (0…1 → 0…0,3)
  out.fade = clamp(base.fade * k + adj(c.adjust, "fade") * 0.3, 0, 0.3);
  out.tone = base.tone && k > 0 ? { ...base.tone, amount: base.tone.amount * k } : null;
  return out;
}

export function isNeutralColor(c: ClipColor | null | undefined): boolean {
  const p = effectiveColor(c);
  return p.fade === 0 && !p.tone && COLOR_ADJUST_KEYS.every((k) => Math.abs(p[k]) < 1e-6);
}

/** Lê do banco/JSON; valores fora da faixa são limitados. Neutro vira `undefined` (não ocupa espaço no projeto). */
export function normalizeColor(raw: unknown): ClipColor | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Partial<ClipColor>;
  const preset = COLOR_PRESET_IDS.includes(r.preset as ColorPreset) ? (r.preset as ColorPreset) : "none";
  const a = (r.adjust && typeof r.adjust === "object" ? r.adjust : {}) as Record<string, unknown>;
  const adjust: ColorAdjust = { ...NEUTRAL_ADJUST };
  for (const k of COLOR_ADJUST_KEYS) {
    const [lo, hi] = ADJUST_RANGE[k];
    const v = r3(clamp(num(a[k], 0), lo, hi));
    if ((LEGACY_ADJUST_KEYS as readonly string[]).includes(k) || v !== 0) (adjust as Record<string, number>)[k] = v;
  }
  const c: ClipColor = { preset, intensity: r3(clamp(num(r.intensity, 1), 0, 1)), adjust };
  return isNeutralColor(c) ? undefined : c;
}

/** Volta só os ajustes manuais ao neutro, mantendo o filtro e a intensidade. */
export function resetAdjust(c: ClipColor | null | undefined): ClipColor | undefined {
  return normalizeColor(c ? { ...c, adjust: NEUTRAL_ADJUST } : null);
}

// ---------------------------------------------------------------- processamento

export type ColorLut = {
  r: Uint8Array;
  g: Uint8Array;
  b: Uint8Array;
  /** saturação em ponto fixo (256 = 1). */
  sat: number;
  /** vibração em ponto fixo (−256…256); 0 = sem etapa. */
  vib?: number;
  /** tonalização dividida: deslocamento por canal indexado pela luminância (0…255). */
  split?: { r: Int16Array; g: Int16Array; b: Int16Array };
  /** nitidez em ponto fixo (0…256). */
  sharp?: number;
  /** vinheta 0…1 (máscara calculada por tamanho de quadro e guardada aqui). */
  vignette?: number;
  /** grão: amplitude em níveis (0…28). */
  grain?: number;
  vmask?: { w: number; h: number; m: Uint16Array };
};

/** Curva de um canal (entrada 0…1 → saída 0…1), na ordem documentada acima. */
function channel(v: number, p: ColorParams, gain: number): number {
  let x = v * 2 ** (p.exposure * 1.5); // exposição: até ±1,5 stop
  x *= gain; // temperatura e matiz: ganho do canal
  x += p.brightness * 0.25; // brilho: deslocamento
  const f = p.contrast >= 0 ? 1 + p.contrast * 1.5 : 1 + p.contrast * 0.75; // contraste em torno do cinza médio
  x = (x - 0.5) * f + 0.5;
  if (p.shadows || p.highlights || p.blacks || p.whites) {
    const t = clamp(x, 0, 1);
    x += p.shadows * (1 - t) * (1 - t) * t * 1.0; // sombras: pico em ~1/3, preto puro intocado
    x += p.highlights * t * t * (1 - t) * 1.0; // realces: pico em ~2/3, branco puro intocado
    x += p.blacks * 0.15 * (1 - t) ** 3; // pretos: ponto preto
    x += p.whites * 0.15 * t ** 3; // brancos: ponto branco
  }
  x = p.fade + x * (1 - p.fade); // esmaecimento: pretos levantados
  return clamp(x, 0, 1);
}

/** Processamento pronto para aplicar; `null` quando a cor é neutra (nada a fazer). */
export function buildColorLut(c: ClipColor | null | undefined): ColorLut | null {
  if (isNeutralColor(c)) return null;
  const p = effectiveColor(c);
  const t = p.temperature * 0.15;
  const m = p.tint * 0.06; // matiz: + = magenta, − = verde
  const gains = [1 + t + m, 1 + t * 0.1 - 2 * m, 1 - t + m];
  const [r, g, b] = gains.map((w) => {
    const lut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) lut[i] = Math.round(channel(i / 255, p, w) * 255);
    return lut;
  }) as [Uint8Array, Uint8Array, Uint8Array];
  const out: ColorLut = { r, g, b, sat: Math.round((1 + p.saturation) * 256) };
  if (p.vibrance) out.vib = Math.round(p.vibrance * 256);
  if (p.tone && p.tone.amount > 0) {
    const T = p.tone;
    const mk = (ch: 0 | 1 | 2) => {
      const a = new Int16Array(256);
      for (let i = 0; i < 256; i++) {
        const y = i / 255;
        a[i] = Math.round((T.shadow[ch] * (1 - y) * (1 - y) + T.highlight[ch] * y * y) * T.amount * 90);
      }
      return a;
    };
    out.split = { r: mk(0), g: mk(1), b: mk(2) };
  }
  if (p.sharpness > 0) out.sharp = Math.round(p.sharpness * 256);
  if (p.vignette > 0) out.vignette = p.vignette;
  if (p.grain > 0) out.grain = Math.round(p.grain * 28);
  return out;
}

export type ApplyColorOptions = {
  /** Linhas [y0, y1) a processar (Tela Dividida, slots do card); padrão: todas. */
  y0?: number;
  y1?: number;
  /** Índice do quadro (30 fps) para o grão; o mesmo instante gera o mesmo grão na prévia e no arquivo. */
  frame?: number;
  /** Área de referência da vinheta (padrão: largura inteira × linhas processadas, também na comparação antes/depois). */
  rect?: { x: number; y: number; w: number; h: number };
};

/** Máscara da vinheta (256 = intocado), elipse proporcional à área, calculada uma vez por tamanho. */
function vignetteMask(lut: ColorLut, w: number, h: number): Uint16Array {
  if (lut.vmask && lut.vmask.w === w && lut.vmask.h === h) return lut.vmask.m;
  const m = new Uint16Array(w * h);
  const k = lut.vignette! * 0.75;
  for (let y = 0; y < h; y++) {
    const dy = (y + 0.5) / h - 0.5;
    for (let x = 0; x < w; x++) {
      const dx = (x + 0.5) / w - 0.5;
      const d = Math.sqrt(dx * dx + dy * dy) / Math.SQRT1_2; // 0 no centro, 1 no canto
      const s = clamp((d - 0.35) / 0.65, 0, 1);
      m[y * w + x] = Math.round((1 - k * s * s * (3 - 2 * s)) * 256);
    }
  }
  lut.vmask = { w, h, m };
  return m;
}

/** Nitidez (máscara de nitidez com os 4 vizinhos), no lugar, só na região pedida. */
function sharpen(rgba: Uint8Array | Uint8ClampedArray, width: number, x0: number, x1: number, y0: number, y1: number, amount: number) {
  const rowLen = (x1 - x0) * 4;
  if (rowLen <= 0 || y1 - y0 < 3 || x1 - x0 < 3) return;
  // três linhas originais em buffers reaproveitados (sem alocar por linha: menos coleta de lixo em celulares)
  const bufs = [new Uint8Array(rowLen), new Uint8Array(rowLen), new Uint8Array(rowLen)] as const;
  const load = (buf: Uint8Array, y: number) => {
    const s0 = (y * width + x0) * 4;
    buf.set(rgba.subarray(s0, s0 + rowLen));
  };
  load(bufs[0], y0);
  load(bufs[1], y0 + 1);
  let k = 0;
  const last = rowLen - 4;
  for (let y = y0 + 1; y < y1 - 1; y++) {
    const prev = bufs[k % 3]!;
    const cur = bufs[(k + 1) % 3]!;
    const next = bufs[(k + 2) % 3]!;
    load(next, y + 1);
    const base = (y * width + x0) * 4;
    for (let i = 4; i < last; i += 4) {
      let c = cur[i]!;
      let v = c + (((4 * c - cur[i - 4]! - cur[i + 4]! - prev[i]! - next[i]!) * amount) >> 9);
      rgba[base + i] = v < 0 ? 0 : v > 255 ? 255 : v;
      c = cur[i + 1]!;
      v = c + (((4 * c - cur[i - 3]! - cur[i + 5]! - prev[i + 1]! - next[i + 1]!) * amount) >> 9);
      rgba[base + i + 1] = v < 0 ? 0 : v > 255 ? 255 : v;
      c = cur[i + 2]!;
      v = c + (((4 * c - cur[i - 2]! - cur[i + 6]! - prev[i + 2]! - next[i + 2]!) * amount) >> 9);
      rgba[base + i + 2] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
    k++;
  }
}

/**
 * Aplica o processamento em RGBA, no lugar. `x0`/`x1` limitam às colunas [x0, x1) (comparação antes/depois);
 * `opts.y0`/`opts.y1` às linhas. Sem eles, a imagem inteira. Alfa intocado.
 */
export function applyColorLut(rgba: Uint8Array | Uint8ClampedArray, width: number, lut: ColorLut, x0 = 0, x1 = width, opts: ApplyColorOptions = {}): void {
  const { r: R, g: G, b: B, sat } = lut;
  const height = Math.floor(rgba.length / 4 / width);
  const a = Math.max(0, Math.min(width, x0));
  const z = Math.max(a, Math.min(width, x1));
  const ya = Math.max(0, Math.min(height, opts.y0 ?? 0));
  const yz = Math.max(ya, Math.min(height, opts.y1 ?? height));
  const s = sat;
  const grey = s === 256;
  const vib = lut.vib ?? 0;
  const sp = lut.split;
  for (let y = ya; y < yz; y++) {
    let i = (y * width + a) * 4;
    const end = (y * width + z) * 4;
    for (; i < end; i += 4) {
      let r = R[rgba[i]!]!;
      let g = G[rgba[i + 1]!]!;
      let b = B[rgba[i + 2]!]!;
      if (grey && !vib && !sp) {
        rgba[i] = r;
        rgba[i + 1] = g;
        rgba[i + 2] = b;
        continue;
      }
      // Luma BT.709 em ponto fixo (54 + 183 + 19 = 256).
      let yv = (54 * r + 183 * g + 19 * b) >> 8;
      if (!grey) {
        r = yv + (((r - yv) * s) >> 8);
        g = yv + (((g - yv) * s) >> 8);
        b = yv + (((b - yv) * s) >> 8);
      }
      if (vib) {
        const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
        const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
        const chroma = mx - mn > 255 ? 255 : mx - mn;
        const f = 256 + ((vib * (255 - chroma)) >> 8);
        r = yv + (((r - yv) * f) >> 8);
        g = yv + (((g - yv) * f) >> 8);
        b = yv + (((b - yv) * f) >> 8);
      }
      if (sp) {
        yv = yv < 0 ? 0 : yv > 255 ? 255 : yv;
        r += sp.r[yv]!;
        g += sp.g[yv]!;
        b += sp.b[yv]!;
      }
      rgba[i] = r < 0 ? 0 : r > 255 ? 255 : r;
      rgba[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
      rgba[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
    }
  }
  if (lut.sharp) sharpen(rgba, width, a, z, ya, yz, lut.sharp);
  if (lut.vignette || lut.grain) {
    const rect = opts.rect ?? { x: 0, y: ya, w: width, h: yz - ya };
    const vw = Math.max(1, Math.round(rect.w));
    const vh = Math.max(1, Math.round(rect.h));
    const mask = lut.vignette ? vignetteMask(lut, vw, vh) : null;
    const amp = lut.grain ?? 0;
    const fr = Math.imul((opts.frame ?? 0) | 0, 0x27d4eb2d);
    // grão em células proporcionais ao quadro (≈ 1/360 da largura): sobrevive à compressão H.264 e tem o
    // mesmo tamanho relativo na prévia e no arquivo final; ruído de 1 px some no codificador.
    const cell = Math.max(1, Math.round(vw / 360));
    const rx = Math.round(rect.x);
    const ry = Math.round(rect.y);
    for (let y = ya; y < yz; y++) {
      const my = Math.min(vh - 1, Math.max(0, y - Math.round(rect.y)));
      for (let x = a; x < z; x++) {
        const i = (y * width + x) * 4;
        let r = rgba[i]!;
        let g = rgba[i + 1]!;
        let b = rgba[i + 2]!;
        if (mask) {
          const mv = mask[my * vw + Math.min(vw - 1, Math.max(0, x - Math.round(rect.x)))]!;
          r = (r * mv) >> 8;
          g = (g * mv) >> 8;
          b = (b * mv) >> 8;
        }
        if (amp) {
          // ruído de luminância determinístico (mesmo pixel + mesmo quadro = mesmo valor)
          const gx = ((x - rx) / cell) | 0;
          const gy = ((y - ry) / cell) | 0;
          let h = (Math.imul(gx, 0x165667b1) ^ Math.imul(gy, 0x27d4eb2f) ^ fr) | 0;
          h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
          h ^= h >>> 13;
          const n = ((h & 255) - 128) * amp;
          const d = n >> 7;
          r += d;
          g += d;
          b += d;
        }
        rgba[i] = r < 0 ? 0 : r > 255 ? 255 : r;
        rgba[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
        rgba[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
      }
    }
  }
}

/** O grão depende do índice do quadro (informar `frame` na prévia e no arquivo). */
export const colorUsesFrame = (lut: ColorLut | null) => Boolean(lut?.grain);

/** Chave estável da cor (cache de tabelas). */
export const colorKey = (c: ClipColor | null | undefined) => (isNeutralColor(c) ? "" : JSON.stringify(effectiveColor(c)));
