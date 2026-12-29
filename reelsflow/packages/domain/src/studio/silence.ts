/**
 * V4 2.3 — remoção inteligente de silêncios pelas lacunas entre palavras (tempos reais da transcrição).
 * Nunca corta dentro de uma palavra: cada remoção fica entre o fim de uma palavra e o início da seguinte, com uma
 * margem preservada dos dois lados (pausa natural). Medido na homologação: o provedor devolve palavras contíguas e
 * absorve pausas curtas (< ~0,8 s) nas palavras vizinhas; por isso só pausas maiores são detectáveis por este método.
 */
import { clipSpeed, freezeLength } from "./advanced";
import { clipStarts, removeSourceRange, totalDuration, type StudioConfig } from "./timeline";
import type { TranscriptWord } from "./transcript";

export const SILENCE_MODES = ["suave", "equilibrado", "dinamico", "personalizado"] as const;
export type SilenceMode = (typeof SILENCE_MODES)[number];
export const SILENCE_MODE_LABEL: Record<SilenceMode, string> = { suave: "Suave", equilibrado: "Equilibrado", dinamico: "Dinâmico", personalizado: "Personalizado" };
/** minGapS = menor pausa considerada; keepS = pausa natural preservada de cada lado do corte. */
export const SILENCE_PRESETS: Record<Exclude<SilenceMode, "personalizado">, { minGapS: number; keepS: number }> = {
  suave: { minGapS: 1.5, keepS: 0.35 },
  equilibrado: { minGapS: 1.0, keepS: 0.25 },
  dinamico: { minGapS: 0.6, keepS: 0.15 },
};
export const MIN_REMOVAL_S = 0.2;
export const MAX_REMOVALS = 60;

export type SilenceRemoval = { from: number; to: number };
export type SilencePlan = { removals: SilenceRemoval[]; removedS: number; keptPauses: number };

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function silenceSettings(mode: SilenceMode, custom?: { minGapS?: number; keepS?: number }) {
  if (mode !== "personalizado") return SILENCE_PRESETS[mode];
  return { minGapS: clamp(custom?.minGapS ?? 1, 0.4, 5), keepS: clamp(custom?.keepS ?? 0.25, 0.05, 1) };
}

/**
 * Remoções em segundos da ORIGEM dentro de [inS, outS]. Inclui o silêncio antes da primeira palavra e depois da
 * última (com a mesma margem). Sem palavras reais → plano vazio (nunca estima).
 */
export function planSilenceRemoval(
  words: readonly TranscriptWord[],
  range: { inS: number; outS: number },
  mode: SilenceMode,
  custom?: { minGapS?: number; keepS?: number },
): SilencePlan {
  const { minGapS, keepS } = silenceSettings(mode, custom);
  const ws = words.filter((w) => w.e > range.inS && w.s < range.outS).sort((a, b) => a.s - b.s);
  const out: SilenceRemoval[] = [];
  let kept = 0;
  if (!ws.length) return { removals: [], removedS: 0, keptPauses: 0 };
  const push = (a: number, b: number) => {
    const from = r3(Math.max(range.inS, a));
    const to = r3(Math.min(range.outS, b));
    if (to - from >= MIN_REMOVAL_S && out.length < MAX_REMOVALS) out.push({ from, to });
  };
  // antes da primeira palavra e depois da última
  if (ws[0]!.s - range.inS >= minGapS) push(range.inS, ws[0]!.s - keepS);
  for (let i = 0; i + 1 < ws.length; i++) {
    const gap = ws[i + 1]!.s - ws[i]!.e;
    if (gap >= minGapS) push(ws[i]!.e + keepS, ws[i + 1]!.s - keepS);
    else if (gap > 0.15) kept++;
  }
  const last = ws[ws.length - 1]!;
  if (range.outS - last.e >= minGapS) push(last.e + keepS, range.outS);
  return { removals: out, removedS: r3(out.reduce((a, x) => a + (x.to - x.from), 0)), keptPauses: kept };
}

/**
 * Aplica as remoções no clipe `clipId` (não destrutivo: a mídia não muda; o clipe vira N clipes) e reposiciona tudo o
 * que está em tempo da linha do tempo: textos, efeitos sonoros, sobreposições, marca d'água temporizada e início da
 * música. Legendas estão em tempo da origem e acompanham sozinhas. Uma única chamada = um único "desfazer".
 */
export function applySilenceRemoval(cfg: StudioConfig, clipId: string, removals: readonly SilenceRemoval[], newId: () => string): { cfg: StudioConfig; removedS: number } {
  const i = cfg.clips.findIndex((c) => c.id === clipId);
  if (i < 0 || !removals.length) return { cfg, removedS: 0 };
  const c = cfg.clips[i]!;
  if (freezeLength(c)) return { cfg, removedS: 0 };
  const start = clipStarts(cfg)[i]!;
  const sp = clipSpeed(c);
  const sorted = [...removals].filter((r) => r.to > r.from).sort((a, b) => b.from - a.from);
  let next = cfg;
  const spans: { a: number; b: number }[] = [];
  for (const r of sorted) {
    const before = totalDuration(next);
    // após remoções posteriores, o trecho anterior continua com o id original (removeSourceRange mantém o id à esquerda)
    const applied = removeSourceRange(next, clipId, r.from, r.to, newId());
    if (applied === next) continue;
    const removed = before - totalDuration(applied);
    const a = start + (Math.max(r.from, c.inS) - c.inS) / sp;
    spans.push({ a, b: a + removed });
    next = applied;
  }
  if (!spans.length) return { cfg, removedS: 0 };
  spans.sort((x, y) => x.a - y.a);
  const map = (t: number) => {
    let shift = 0;
    for (const s of spans) {
      if (t >= s.b) shift += s.b - s.a;
      else if (t > s.a) return r3(s.a - shift);
      else break;
    }
    return r3(t - shift);
  };
  const total = totalDuration(next);
  const out: StudioConfig = { ...next };
  if (next.texts) out.texts = next.texts.map((x) => { const s = map(x.startS); const e = Math.max(map(x.endS), Math.min(total, s + 0.3)); return { ...x, startS: s, endS: r3(e) }; });
  if (next.sfx) out.sfx = next.sfx.map((x) => ({ ...x, atS: map(x.atS) }));
  if (next.overlays) out.overlays = next.overlays.map((x) => ({ ...x, startAtS: map(x.startAtS) }));
  if (next.music) out.music = { ...next.music, startAtS: map(next.music.startAtS) };
  if (next.watermark && (next.watermark.startS !== undefined || next.watermark.endS !== undefined)) {
    out.watermark = { ...next.watermark, ...(next.watermark.startS !== undefined ? { startS: map(next.watermark.startS) } : {}), ...(next.watermark.endS !== undefined ? { endS: map(next.watermark.endS) } : {}) };
  }
  return { cfg: out, removedS: r3(spans.reduce((a, s) => a + (s.b - s.a), 0)) };
}
