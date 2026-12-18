/** Envelope de pico, não uma simulação: cada bin contém o maior módulo PCM medido. */
export const WAVEFORM_BINS_PER_S = 20;
export const MAX_WAVEFORM_SECONDS = 15 * 60;
export type PeakEnvelope = { durationS: number; peaks: Float32Array };

export function createPeakEnvelope(durationS: number): PeakEnvelope {
  if (!Number.isFinite(durationS) || durationS <= 0 || durationS > MAX_WAVEFORM_SECONDS)
    throw new RangeError("Duração fora do limite da forma de onda");
  return { durationS, peaks: new Float32Array(Math.ceil(durationS * WAVEFORM_BINS_PER_S)) };
}

/** Acumula um canal sem guardar PCM. Todos os canais compartilham os mesmos bins. */
export function accumulatePeaks(envelope: PeakEnvelope, samples: Float32Array, timestamp: number, rate: number): void {
  if (!Number.isFinite(timestamp) || !Number.isFinite(rate) || rate <= 0) return;
  const { peaks, durationS } = envelope;
  const first = Math.max(0, Math.ceil(-timestamp * rate));
  for (let i = first; i < samples.length; i++) {
    const time = timestamp + i / rate;
    if (time >= durationS) break;
    const bin = Math.max(0, Math.floor(time * WAVEFORM_BINS_PER_S + 1e-9));
    const value = Math.abs(samples[i]!);
    if (Number.isFinite(value) && value > peaks[bin]!) peaks[bin] = Math.min(1, value);
  }
}

/** Reamostra o trecho do original para uma prévia limitada; preserva picos, não médias. */
export function waveformBars(envelope: PeakEnvelope, inS: number, outS: number, count: number): Float32Array {
  const n = Math.min(240, Math.max(0, Math.floor(count)));
  const result = new Float32Array(n);
  const start = Math.max(0, Math.min(envelope.durationS, inS));
  const end = Math.max(start, Math.min(envelope.durationS, outS));
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return result;
  for (let i = 0; i < n; i++) {
    const a = Math.floor((start + (end - start) * i / n) * WAVEFORM_BINS_PER_S);
    const b = Math.min(envelope.peaks.length, Math.ceil((start + (end - start) * (i + 1) / n) * WAVEFORM_BINS_PER_S));
    for (let j = a; j < b; j++) result[i] = Math.max(result[i]!, envelope.peaks[j]!);
  }
  return result;
}

/** Sugestões locais por pico real (não confundir silêncio com ausência de áudio). */
export function silentRanges(envelope: PeakEnvelope, from: number, to: number, threshold = .02, minSeconds = .5) {
  const ranges: { from: number; to: number }[] = [];
  let start = -1;
  const first = Math.max(0, Math.ceil(from * WAVEFORM_BINS_PER_S));
  const last = Math.min(envelope.peaks.length, Math.floor(to * WAVEFORM_BINS_PER_S));
  for (let i = first; i <= last; i++) {
    if (i < last && envelope.peaks[i]! <= threshold) { if (start < 0) start = i; continue; }
    if (start >= 0 && (i - start) / WAVEFORM_BINS_PER_S >= minSeconds) ranges.push({from: start / WAVEFORM_BINS_PER_S, to: i / WAVEFORM_BINS_PER_S});
    start = -1;
  }
  return ranges;
}
