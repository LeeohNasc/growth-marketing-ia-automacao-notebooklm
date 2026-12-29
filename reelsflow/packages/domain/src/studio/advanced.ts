/** Ajustes adicionais de vídeo: campos ausentes preservam o comportamento anterior. */
export type ClipTransform = { zoom: number; offsetX: number; offsetY: number; rotation: number; opacity: number };
export type ClipKeyframe = ClipTransform & { sourceS: number };
/**
 * Transições (Creative Library V2). "black"/"white" são as originais: passagem por preto/branco em torno do corte
 * (rótulos "Escurecer"/"Clarear"). As demais são "de imagem": o último quadro do clipe que sai fica congelado e a
 * transição acontece no começo do clipe que entra — sem sobrepor áudio e sem alterar a duração do vídeo.
 */
export const TRANSITION_KINDS = ["black", "white", "dissolve", "fade", "slide_l", "slide_r", "slide_u", "slide_d", "zoom_in", "zoom_out", "blur", "wipe_h", "wipe_v", "flash", "cinematic"] as const;
export type TransitionKind = (typeof TRANSITION_KINDS)[number];
export const TRANSITION_LABEL: Record<TransitionKind, string> = {
  black: "Escurecer", white: "Clarear", dissolve: "Dissolver", fade: "Fade", slide_l: "Deslizar para a esquerda",
  slide_r: "Deslizar para a direita", slide_u: "Deslizar para cima", slide_d: "Deslizar para baixo", zoom_in: "Zoom de entrada",
  zoom_out: "Zoom de saída", blur: "Desfoque", wipe_h: "Revelação horizontal", wipe_v: "Revelação vertical", flash: "Flash suave",
  cinematic: "Movimento cinematográfico",
};
export const isImageTransition = (k: TransitionKind) => k !== "black" && k !== "white";
export type ClipTransition = { kind: TransitionKind; seconds: number };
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
  const transition = raw.transition && (TRANSITION_KINDS as readonly string[]).includes(raw.transition.kind) ? { kind: raw.transition.kind, seconds: round(clamp(finite(raw.transition.seconds, .6), .1, 2)) } : undefined;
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
  const len = duration(c), prev = clips[index - 1], next = clips[index + 1];
  // só as originais (preto/branco) passam por aqui; as de imagem usam imageTransitionAt
  const legacy = (t: ClipTransition | undefined) => (t && !isImageTransition(t.kind) ? t : undefined);
  const incoming = legacy(prev?.transition), outgoing = next && legacy(c.transition);
  const a = incoming && prev ? Math.min(incoming.seconds / 2, duration(prev) / 2, len / 2) : 0;
  const b = outgoing && next ? Math.min(outgoing.seconds / 2, duration(next) / 2, len / 2) : 0;
  if (incoming && a && local < a) return { color: incoming.kind, alpha: clamp(1 - local / a, 0, 1) };
  if (outgoing && b && len - local < b) return { color: outgoing.kind, alpha: clamp(1 - (len - local) / b, 0, 1) };
  return null;
}

/**
 * Transição de imagem no instante `local` do clipe `index`: ativa nos primeiros T s do clipe que entra, quando o
 * clipe anterior tem uma transição de imagem. p vai de 0 (só o quadro congelado) a 1 (só o clipe novo).
 * T = min(duração escolhida, metade do clipe que entra).
 */
export function imageTransitionAt(clips: readonly TimedClip[], index: number, local: number, duration: (c: TimedClip) => number): { kind: TransitionKind; p: number } | null {
  const c = clips[index], prev = clips[index - 1];
  const tr = prev?.transition;
  if (!c || !tr || !isImageTransition(tr.kind)) return null;
  const T = Math.min(tr.seconds, duration(c) / 2);
  if (!(T > 0) || local >= T) return null;
  return { kind: tr.kind, p: Math.round(clamp(local / T, 0, 1) * 1e4) / 1e4 };
}

/**
 * Regra das transições de imagem (V3): o corte fica onde está. A transição acontece nos primeiros T s do clipe que
 * entra e, durante ela, o clipe que sai CONTINUA EM MOVIMENTO usando o material do arquivo original que vem depois
 * do ponto de corte ("sobra"). Nada se desloca na linha do tempo: duração total, áudio e legendas não mudam (o
 * áudio do clipe que sai termina no corte, como sempre). Se o original não tiver sobra suficiente, o último
 * quadro disponível fica parado pelo tempo que faltar — `transitionHandle` informa isso à interface.
 *
 * Tempo (s da origem) do clipe que sai no instante `local` do clipe `index` (null se não há clipe anterior).
 */
export function outgoingSourceS(clips: readonly (TimedClip & { sourceDurationS?: number })[], index: number, local: number, duration: (c: TimedClip) => number, fps: number): number | null {
  const prev = clips[index - 1];
  if (!prev) return null;
  if (freezeLength(prev)) return sourceAt(prev, 0);
  const last = Math.max(prev.inS, (prev.sourceDurationS ?? prev.outS) - 1 / fps);
  const atCut = sourceAt(prev, Math.max(0, duration(prev) - 1 / fps));
  return Math.min(last, Math.max(atCut, prev.outS + Math.max(0, local) * clipSpeed(prev)));
}

/** Sobra do original depois do corte (s da linha do tempo) e quanto da transição ficaria parado por falta dela. */
export function transitionHandle(prev: TimedClip & { sourceDurationS?: number }, transitionS: number): { availableS: number; frozenS: number } {
  if (freezeLength(prev)) return { availableS: 0, frozenS: transitionS };
  const availableS = Math.max(0, ((prev.sourceDurationS ?? prev.outS) - prev.outS) / clipSpeed(prev));
  return { availableS: round(availableS), frozenS: round(Math.max(0, transitionS - availableS)) };
}

/** Tempo (s da origem) do último quadro exibido do clipe anterior a `index` (quadro de reserva da prévia). */
export function heldSourceS(clips: readonly TimedClip[], index: number, duration: (c: TimedClip) => number, fps: number): number | null {
  const prev = clips[index - 1];
  if (!prev) return null;
  return sourceAt(prev, Math.max(0, duration(prev) - 1 / fps));
}
