/**
 * Zellon AI Studio — áudio profissional (M2). Regras puras, sem I/O, usadas pela prévia E pelo arquivo final.
 *
 *  - Fade de entrada/saída por clipe (linear, em segundos do clipe).
 *  - Volume geral (master) 0–200%, aplicado à mistura inteira (clipes + música).
 *  - Normalização de loudness dos clipes para um alvo em LUFS (ITU-R BS.1770-4 / EBU R128, integrada com
 *    gating), medida no navegador sobre o arquivo de origem inteiro e guardada no projeto por mídia.
 *    O ganho é limitado para que o pico medido não passe de -1 dBFS (a normalização nunca causa distorção sozinha).
 *    A música não é normalizada: o volume dela continua sendo escolha de quem edita.
 */

/** Alvo padrão: -14 LUFS (referência usual de plataformas de vídeo curto). */
export const DEFAULT_TARGET_LUFS = -14;
export const NORMALIZE_TARGETS = [-16, -14, -12] as const;
/** Teto do ganho de normalização: +12 dB (evita levantar ruído de um áudio quase mudo). */
export const MAX_NORMALIZE_GAIN = 10 ** (12 / 20);
/** Pico máximo depois da normalização: -1 dBFS. */
export const NORMALIZE_PEAK_CEIL = 10 ** (-1 / 20);
/** Fade máximo por lado (s). */
export const MAX_CLIP_FADE_S = 10;

export type SourceLoudness = { lufs: number | null; peak: number };
export type StudioAudio = {
  /** 0–2 (100% = 1). */
  master: number;
  normalize: boolean;
  targetLufs: number;
  /** Medições por mídia (mediaId → loudness integrada e pico de amostra do arquivo inteiro). */
  loudness: Record<string, SourceLoudness>;
  /** V3: faixas silenciadas inteiras (os volumes individuais são preservados para restaurar). */
  muted?: AudioTrack[];
  /** V3: redução da música quando o vídeo tem som (0 = desligada; 0,3–0,85 = fração reduzida). */
  duck?: number;
  /** V3: trechos com som de cada mídia, em segundos da ORIGEM (detecção local por energia). */
  speech?: Record<string, [number, number][]>;
};
export const AUDIO_TRACKS = ["video", "music", "sfx"] as const;
export type AudioTrack = (typeof AUDIO_TRACKS)[number];
export const DUCK_LEVELS = [0, 0.3, 0.5, 0.7, 0.85] as const;
export const DUCK_ATTACK_S = 0.15;
export const DUCK_RELEASE_S = 0.4;
export const MAX_SPEECH_REGIONS = 400;
export const trackMuted = (audio: StudioAudio | undefined, t: AudioTrack) => Boolean(audio?.muted?.includes(t));
export const DEFAULT_AUDIO: StudioAudio = { master: 1, normalize: false, targetLufs: DEFAULT_TARGET_LUFS, loudness: {} };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Fades efetivos de um clipe de duração `dur`: reduzidos proporcionalmente se somarem mais que o clipe. */
export function effectiveFades(fadeInS: number | undefined, fadeOutS: number | undefined, dur: number): { fi: number; fo: number } {
  const fi = clamp(num(fadeInS, 0), 0, MAX_CLIP_FADE_S);
  const fo = clamp(num(fadeOutS, 0), 0, MAX_CLIP_FADE_S);
  const scale = fi + fo > dur && fi + fo > 0 ? dur / (fi + fo) : 1;
  return { fi: fi * scale, fo: fo * scale };
}

/** Envelope do fade (0–1) no instante `localS` do clipe (0 = início do clipe na linha do tempo). */
export function fadeEnvelope(localS: number, dur: number, fadeInS?: number, fadeOutS?: number): number {
  const { fi, fo } = effectiveFades(fadeInS, fadeOutS, dur);
  let g = 1;
  if (fi > 0 && localS < fi) g = Math.min(g, Math.max(0, localS) / fi);
  if (fo > 0 && dur - localS < fo) g = Math.min(g, Math.max(0, dur - localS) / fo);
  return clamp(g, 0, 1);
}

/** Ganho de normalização de uma mídia (1 quando desligada, sem medição, ou silêncio). */
export function normalizeGain(audio: StudioAudio | undefined, mediaId: string): number {
  if (!audio?.normalize) return 1;
  const m = audio.loudness[mediaId];
  if (!m || m.lufs === null || !Number.isFinite(m.lufs)) return 1;
  let g = 10 ** ((audio.targetLufs - m.lufs) / 20);
  g = Math.min(g, MAX_NORMALIZE_GAIN);
  if (m.peak > 0) g = Math.min(g, NORMALIZE_PEAK_CEIL / m.peak);
  return g;
}

export const masterGain = (audio: StudioAudio | undefined) => clamp(num(audio?.master, 1), 0, 2);

/** Normaliza o bloco de áudio vindo do banco; medições só das mídias ainda usadas (`keepIds`). */
export function normalizeAudio(raw: unknown, keepIds: Iterable<string>): StudioAudio | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Partial<StudioAudio>;
  const keep = new Set(keepIds);
  const loudness: Record<string, SourceLoudness> = {};
  if (r.loudness && typeof r.loudness === "object") {
    for (const [id, v] of Object.entries(r.loudness)) {
      if (!keep.has(id) || !v || typeof v !== "object") continue;
      const lufs = (v as SourceLoudness).lufs;
      loudness[id] = {
        lufs: typeof lufs === "number" && Number.isFinite(lufs) ? r3(clamp(lufs, -70, 10)) : null,
        peak: r3(clamp(num((v as SourceLoudness).peak, 0), 0, 64)),
      };
    }
  }
  const muted = Array.isArray(r.muted) ? AUDIO_TRACKS.filter((t) => r.muted!.includes(t)) : [];
  const duck = (DUCK_LEVELS as readonly number[]).includes(num(r.duck, 0)) ? num(r.duck, 0) : 0;
  const speech: Record<string, [number, number][]> = {};
  if (r.speech && typeof r.speech === "object") {
    for (const [id, v] of Object.entries(r.speech)) {
      if (!keep.has(id) || !Array.isArray(v)) continue;
      speech[id] = normalizeRegions(v);
    }
  }
  const a: StudioAudio = {
    master: r3(clamp(num(r.master, 1), 0, 2)),
    normalize: r.normalize === true,
    targetLufs: (NORMALIZE_TARGETS as readonly number[]).includes(num(r.targetLufs, NaN)) ? r.targetLufs! : DEFAULT_TARGET_LUFS,
    loudness,
    ...(muted.length ? { muted } : {}),
    ...(duck ? { duck } : {}),
    ...(Object.keys(speech).length ? { speech } : {}),
  };
  return isDefaultAudio(a) ? undefined : a;
}
const isDefaultAudio = (a: StudioAudio) => a.master === 1 && !a.normalize && a.targetLufs === DEFAULT_TARGET_LUFS && Object.keys(a.loudness).length === 0 && !a.muted && !a.duck && !a.speech;

/** Lista de trechos [início, fim] ordenada, sem sobreposição, limitada e arredondada. */
export function normalizeRegions(raw: unknown): [number, number][] {
  const out: [number, number][] = [];
  const list = (Array.isArray(raw) ? raw : [])
    .filter((x): x is [number, number] => Array.isArray(x) && x.length === 2 && x.every((v) => typeof v === "number" && Number.isFinite(v)))
    .map(([a, b]) => [Math.max(0, Math.min(a, b)), Math.max(0, Math.max(a, b))] as [number, number])
    .filter(([a, b]) => b - a > 0.001)
    .sort((x, y) => x[0] - y[0]);
  for (const [a, b] of list) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], r3(b));
    else if (out.length < MAX_SPEECH_REGIONS) out.push([r3(a), r3(b)]);
  }
  return out;
}

/**
 * Detecção local de trechos com som (fala) a partir da energia RMS em janelas de `hopS` s (sem IA nem API).
 * Limiar: o maior entre −45 dBFS e o menor entre (ruído de fundo, percentil 20, + 10 dB) e −30 dBFS. Trechos < 0,15 s são descartados,
 * pausas < 0,35 s são unidas. É uma aproximação: ruído alto ou música no próprio vídeo também contam como "som".
 */
export function detectSoundRegions(rms: ArrayLike<number>, hopS: number): [number, number][] {
  const n = rms.length;
  if (!n || !(hopS > 0)) return [];
  const db = Array.from({ length: n }, (_, i) => 20 * Math.log10(Math.max(1e-9, rms[i]!)));
  const sorted = [...db].sort((a, b) => a - b);
  const floor = sorted[Math.floor(n * 0.2)]!;
  // o limite de -30 dBFS garante que fala contínua (sem pausas) ou áudio sempre alto também conte como som
  const thr = Math.max(-45, Math.min(floor + 10, -30));
  const raw: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= n; i++) {
    const on = i < n && db[i]! >= thr;
    if (on && start < 0) start = i;
    if (!on && start >= 0) { raw.push([start * hopS, i * hopS]); start = -1; }
  }
  const merged: [number, number][] = [];
  for (const r of raw) {
    const last = merged[merged.length - 1];
    if (last && r[0] - last[1] < 0.35) last[1] = r[1];
    else merged.push([r[0], r[1]]);
  }
  return normalizeRegions(merged.filter(([a, b]) => b - a >= 0.15));
}

// ---------------------------------------------------------------- medição de loudness (BS.1770-4)

type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number };
/** Coeficientes do filtro K (pré-filtro de prateleira + passa-altas RLB) para uma taxa qualquer (fórmulas do BS.1770). */
export function kWeighting(rate: number): [Biquad, Biquad] {
  // estágio 1: prateleira alta (+4 dB acima de ~1,5 kHz)
  let f0 = 1681.974450955533;
  const G = 3.999843853973347;
  let Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / rate);
  const Vh = 10 ** (G / 20);
  const Vb = Vh ** 0.4996667741545416;
  let a0 = 1 + K / Q + K * K;
  const s1: Biquad = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  // estágio 2: passa-altas (~38 Hz)
  f0 = 38.13547087602444;
  Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / rate);
  a0 = 1 + K / Q + K * K;
  const s2: Biquad = { b0: 1, b1: -2, b2: 1, a1: (2 * (K * K - 1)) / a0, a2: (1 - K / Q + K * K) / a0 };
  return [s1, s2];
}

/**
 * Medidor incremental: recebe blocos estéreo (ou mono repetido) e devolve a loudness integrada (LUFS) com
 * gating absoluto (-70 LUFS) e relativo (-10 LU), blocos de 400 ms com 75% de sobreposição, e o pico de amostra.
 */
export class LoudnessMeter {
  private readonly f: [Biquad, Biquad];
  private readonly st = [new Float64Array(4), new Float64Array(4)]; // por canal: x1,x2 / y1,y2 de cada estágio
  private readonly st2 = [new Float64Array(4), new Float64Array(4)];
  private readonly step: number;
  private acc = 0;
  private n = 0;
  private readonly sub: number[] = []; // energia média (soma dos canais) de cada sub-bloco de 100 ms
  peak = 0;

  constructor(private readonly rate: number) {
    this.f = kWeighting(rate);
    this.step = Math.round(rate / 10);
  }

  private filt(x: number, ch: number): number {
    const [a, b] = this.f;
    const s = this.st[ch]!;
    const y1 = a.b0 * x + a.b1 * s[0]! + a.b2 * s[1]! - a.a1 * s[2]! - a.a2 * s[3]!;
    s[1] = s[0]!;
    s[0] = x;
    s[3] = s[2]!;
    s[2] = y1;
    const t = this.st2[ch]!;
    const y2 = b.b0 * y1 + b.b1 * t[0]! + b.b2 * t[1]! - b.a1 * t[2]! - b.a2 * t[3]!;
    t[1] = t[0]!;
    t[0] = y1;
    t[3] = t[2]!;
    t[2] = y2;
    return y2;
  }

  push(left: Float32Array, right: Float32Array = left): void {
    const len = Math.min(left.length, right.length);
    for (let i = 0; i < len; i++) {
      const l = left[i]!;
      const r = right[i]!;
      const al = Math.abs(l);
      const ar = Math.abs(r);
      if (al > this.peak) this.peak = al;
      if (ar > this.peak) this.peak = ar;
      const yl = this.filt(l, 0);
      const yr = this.filt(r, 1);
      this.acc += yl * yl + yr * yr;
      if (++this.n === this.step) {
        this.sub.push(this.acc / this.step);
        this.acc = 0;
        this.n = 0;
      }
    }
  }

  /** null = silêncio (nenhum bloco acima de -70 LUFS) ou áudio curto demais (< 400 ms). */
  result(): SourceLoudness {
    const blocks: number[] = [];
    for (let i = 0; i + 4 <= this.sub.length; i++) blocks.push((this.sub[i]! + this.sub[i + 1]! + this.sub[i + 2]! + this.sub[i + 3]!) / 4);
    const L = (z: number) => -0.691 + 10 * Math.log10(z);
    const abs = blocks.filter((z) => z > 0 && L(z) > -70);
    if (abs.length === 0) return { lufs: null, peak: this.peak };
    const relGate = L(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
    const rel = abs.filter((z) => L(z) > relGate);
    return { lufs: L(rel.reduce((a, b) => a + b, 0) / rel.length), peak: this.peak };
  }
}

/** Teto do limitador da mixagem final (−1 dBFS). */
export const LIMITER_CEILING = 10 ** (-1 / 20);
/** Tempo de liberação do limitador (s): volta ao ganho 1 sem "bombear". */
export const LIMITER_RELEASE_S = 0.15;

/**
 * Limitador de pico estéreo (canais ligados) para a soma clipe + música + 2ª trilha.
 * - Sem atraso (sem lookahead): o ganho cai no próprio sample que passaria do teto → nenhum deslocamento de tempo,
 *   a sincronia com o vídeo fica intacta.
 * - Abaixo do teto o sinal passa inalterado (ganho exatamente 1): volume e qualidade preservados.
 * - Liberação exponencial suave; uma trava final garante |x| ≤ teto mesmo com arredondamento.
 * Estado mantido entre blocos (chame `process` em sequência).
 */
export class PeakLimiter {
  private g = 1;
  private readonly rel: number;
  reductionMaxDb = 0;
  constructor(rate: number, readonly ceiling = LIMITER_CEILING, releaseS = LIMITER_RELEASE_S) {
    this.rel = 1 - Math.exp(-1 / (releaseS * rate));
  }
  process(l: Float32Array, r: Float32Array): void {
    const c = this.ceiling;
    for (let i = 0; i < l.length; i++) {
      const peak = Math.max(Math.abs(l[i]!), Math.abs(r[i]!));
      const target = peak > c ? c / peak : 1;
      this.g = target < this.g ? target : this.g + (target - this.g) * this.rel;
      if (this.g < 1) {
        l[i] = Math.max(-c, Math.min(c, l[i]! * this.g));
        r[i] = Math.max(-c, Math.min(c, r[i]! * this.g));
        const db = -20 * Math.log10(this.g);
        if (db > this.reductionMaxDb) this.reductionMaxDb = db;
      }
    }
  }
}
