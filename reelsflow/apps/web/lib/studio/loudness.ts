"use client";
import { ALL_FORMATS, BlobSource, Input } from "mediabunny";
import { LoudnessMeter, type SourceLoudness } from "@reelsflow/domain";
import { PcmReader } from "@/lib/split/render";

const RATE = 48_000;
const CHUNK = RATE; // 1 s por vez: memória constante mesmo em arquivos longos

/**
 * Mede a loudness integrada (BS.1770, LUFS) e o pico de amostra do áudio de um arquivo inteiro, no navegador.
 * Usa o mesmo leitor (decodificação + reamostragem a 48 kHz) da exportação, então o valor medido é o do áudio que
 * entra na mistura. Nada é enviado para fora. `null` em `lufs` = silêncio ou arquivo sem áudio.
 */
export async function measureSourceLoudness(blob: Blob, signal?: AbortSignal): Promise<SourceLoudness> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const track = await input.getPrimaryAudioTrack().catch(() => null);
  if (!track || !(await track.canDecode())) return { lufs: null, peak: 0 };
  const dur = await input.computeDuration();
  const reader = new PcmReader(track, 0, dur, false);
  const meter = new LoudnessMeter(RATE);
  const total = Math.round(dur * RATE);
  for (let done = 0; done < total; done += CHUNK) {
    if (signal?.aborted) throw new DOMException("aborted", "AbortError");
    const [l, r] = await reader.read(Math.min(CHUNK, total - done));
    meter.push(l, r);
    // devolve a vez à interface a cada 8 s de áudio decodificados
    if ((done / CHUNK) % 8 === 7) await new Promise((res) => setTimeout(res, 0));
  }
  return meter.result();
}
