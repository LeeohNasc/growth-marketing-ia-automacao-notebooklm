"use client";
import { ALL_FORMATS, AudioSampleSink, BlobSource, Input } from "mediabunny";
import { accumulatePeaks, createPeakEnvelope, MAX_WAVEFORM_SECONDS, type PeakEnvelope, type StudioSourceInfo } from "@reelsflow/domain";

export type WaveformResult =
  | { status: "ready"; envelope: PeakEnvelope }
  | { status: "no-audio" | "too-long" | "unavailable" };

/** Decodifica uma fonte já presente no navegador; mantém só o pequeno envelope de picos. */
export async function decodeWaveform(blob: Blob, info: StudioSourceInfo, signal: AbortSignal): Promise<WaveformResult> {
  if (!info.hasAudio) return { status: "no-audio" };
  if (!Number.isFinite(info.durationS) || info.durationS <= 0) return { status: "unavailable" };
  if (info.durationS > MAX_WAVEFORM_SECONDS) return { status: "too-long" };
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  let disposed = false;
  const dispose = () => { if (!disposed) { disposed = true; input.dispose(); } };
  signal.addEventListener("abort", dispose, { once: true });
  try {
    signal.throwIfAborted();
    const track = await input.getPrimaryAudioTrack();
    if (!track) return { status: "no-audio" };
    if (!(await track.canDecode())) return { status: "unavailable" };
    const envelope = createPeakEnvelope(info.durationS);
    let decoded = false;
    let buffer = new Float32Array(0);
    let lastYield = performance.now();
    for await (const sample of new AudioSampleSink(track).samples(0, info.durationS)) {
      try {
        signal.throwIfAborted();
        if (buffer.length !== sample.numberOfFrames) buffer = new Float32Array(sample.numberOfFrames);
        for (let channel = 0; channel < sample.numberOfChannels; channel++) {
          sample.copyTo(buffer, { planeIndex: channel, format: "f32-planar" });
          accumulatePeaks(envelope, buffer, sample.timestamp, sample.sampleRate);
        }
        decoded = true;
      } finally { sample.close(); }
      if (performance.now() - lastYield > 16) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        lastYield = performance.now();
      }
    }
    return decoded ? { status: "ready", envelope } : { status: "unavailable" };
  } catch (error) {
    if (signal.aborted) throw error;
    return { status: "unavailable" };
  } finally {
    signal.removeEventListener("abort", dispose);
    dispose();
  }
}
