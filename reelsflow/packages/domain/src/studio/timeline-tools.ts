/** Assistência de edição: não altera a configuração, os tempos do render ou os arquivos originais. */
import { MAX_TOTAL_S } from "./timeline";

export const MAX_TIMELINE_MARKERS = 100;

export function normalizeTimelineMarkers(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= MAX_TOTAL_S)
    .map((v) => Math.round(v * 1000) / 1000))].sort((a, b) => a - b).slice(0, MAX_TIMELINE_MARKERS);
}

/** Tolerância em pixels (independente do zoom) com teto em segundos, sem saltos grandes. */
export function snapTimelineTime(value: number, targets: readonly number[], pxPerS: number, enabled = true): number {
  if (!enabled || !Number.isFinite(value) || !Number.isFinite(pxPerS) || pxPerS <= 0) return value;
  let distance = Math.min(0.25, 8 / pxPerS);
  let best = value;
  for (const target of targets) {
    if (!Number.isFinite(target) || target < 0) continue;
    const delta = Math.abs(target - value);
    if (delta <= distance) {
      best = target;
      distance = delta;
    }
  }
  return best;
}

export function adjacentTimelinePoint(t: number, points: readonly number[], direction: -1 | 1): number | null {
  const matches = points.filter((v) => Number.isFinite(v) && (direction === 1 ? v > t + 0.001 : v < t - 0.001));
  return matches.length ? (direction === 1 ? Math.min(...matches) : Math.max(...matches)) : null;
}

/** Busca a posição tanto pelo início quanto pelo fim da camada, sem alterar sua duração. */
export function snapLayerStart(start: number, duration: number, targets: readonly number[], pxPerS: number, enabled: boolean): number {
  const candidates = targets.flatMap((target) => [target, target - duration]);
  return Math.max(0, snapTimelineTime(start, candidates, pxPerS, enabled));
}
