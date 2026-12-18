/** Ajustes adicionais de vídeo: campos ausentes preservam o comportamento anterior. */
export type ClipTransform = { zoom: number; offsetX: number; offsetY: number; rotation: number; opacity: number };
export type ClipKeyframe = ClipTransform & { sourceS: number };
export type ClipTransition = { kind: "black" | "white"; seconds: number };
export type ClipAdvanced = { speed?: number; freezeS?: number; freezeFrameS?: number; rotation?: number; opacity?: number; transition?: ClipTransition; keyframes?: ClipKeyframe[] };
const finite = (v: unknown, fallback: number) => typeof v === "number" && Number.isFinite(v) ? v : fallback;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const round = (v: number) => Math.round(v * 1000) / 1000;
export const clipSpeed = (c: ClipAdvanced) => round(clamp(finite(c.speed, 1), .25, 4));
export const freezeLength = (c: ClipAdvanced) => c.freezeS && Number.isFinite(c.freezeS) ? round(clamp(c.freezeS, .2, 30)) : 0;
export function baseTransform(raw: Partial<ClipTransform>): ClipTransform {
  return { zoom: clamp(finite(raw.zoom, 1), 1, 3), offsetX: clamp(finite(raw.offsetX, 0), -1, 1), offsetY: clamp(finite(raw.offsetY, 0), -1, 1), rotation: clamp(finite(raw.rotation, 0), -180, 180), opacity: clamp(finite(raw.opacity, 1), 0, 1) };
}
export function normalizeAdvanced(raw: ClipAdvanced & { sourceDurationS?: number }): ClipAdvanced {
  const speed = clipSpeed(raw), freezeS = freezeLength(raw), {rotation,opacity} = baseTransform(raw);
  const transition = raw.transition && ["black", "white"].includes(raw.transition.kind) ? { kind: raw.transition.kind, seconds: round(clamp(finite(raw.transition.seconds, .6), .1, 2)) } : undefined;
  const frames = new Map<number, ClipKeyframe>();
  for (const k of (Array.isArray(raw.keyframes) ? raw.keyframes.slice(0, 100) : [])) {
    if (!k || typeof k !== "object" || !Number.isFinite(k.sourceS)) continue;
    const sourceS = round(clamp(k.sourceS, 0, finite(raw.sourceDurationS, 900)));
    frames.set(sourceS, { ...baseTransform(k), sourceS });
  }
  const keyframes = [...frames.values()].sort((a, b) => a.sourceS - b.sourceS).slice(0, 30);
  return { ...(speed !== 1 ? { speed } : {}), ...(freezeS ? { freezeS, ...(typeof raw.freezeFrameS === "number" && Number.isFinite(raw.freezeFrameS) ? { freezeFrameS: round(clamp(raw.freezeFrameS, 0, Math.max(0, finite(raw.sourceDurationS, 900) - .001))) } : {}) } : {}), ...(rotation !== 0 ? { rotation } : {}), ...(opacity !== 1 ? { opacity } : {}), ...(transition ? { transition } : {}), ...(keyframes.length ? { keyframes } : {}) };
}
export function transformAt(c: ClipAdvanced & Partial<ClipTransform>, sourceS: number): ClipTransform {
  const keys = c.keyframes ?? [], base = baseTransform(c);
  if (!keys.length) return base;
  const next = keys.findIndex(k => k.sourceS >= sourceS);
  if (next === 0) return baseTransform(keys[0]!);
  if (next < 0) return baseTransform(keys[keys.length - 1]!);
  const a = keys[next - 1]!, b = keys[next]!, p = (sourceS - a.sourceS) / (b.sourceS - a.sourceS);
  return baseTransform(Object.fromEntries((Object.keys(base) as (keyof ClipTransform)[]).map(k => [k, a[k] + (b[k] - a[k]) * p])));
}
export function sourceAt(c: ClipAdvanced & { inS: number; outS: number }, localS: number) {
  return freezeLength(c) ? (c.freezeFrameS ?? c.inS) : Math.max(c.inS, Math.min(c.outS - .001, c.inS + Math.max(0, localS) * clipSpeed(c)));
}
type TimedClip = ClipAdvanced & { inS: number; outS: number };
/** Passagem por preto/branco em torno do corte, sem sobrepor áudio nem alterar a duração. */
export function transitionAt(clips: readonly TimedClip[], index: number, local: number, duration: (c: TimedClip) => number) {
  const c = clips[index]; if (!c) return null;
  const len = duration(c), prev = clips[index - 1], next = clips[index + 1], incoming = prev?.transition, outgoing = next && c.transition;
  const a = incoming && prev ? Math.min(incoming.seconds / 2, duration(prev) / 2, len / 2) : 0;
  const b = outgoing && next ? Math.min(outgoing.seconds / 2, duration(next) / 2, len / 2) : 0;
  if (incoming && a && local < a) return { color: incoming.kind, alpha: clamp(1 - local / a, 0, 1) };
  if (outgoing && b && len - local < b) return { color: outgoing.kind, alpha: clamp(1 - (len - local) / b, 0, 1) };
  return null;
}
