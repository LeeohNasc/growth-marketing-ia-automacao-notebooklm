"use client";
import { StreamTarget, type StreamTargetChunk } from "mediabunny";

/**
 * Saída do MP4 em pedaços. Substitui o `BufferTarget` (um ArrayBuffer único que cresce dobrando e depois é copiado
 * de novo para o Blob): os pedaços vão direto para o Blob, sem buffer contíguo nem cópia final.
 * Se o muxer reescrever uma posição anterior (remendo), monta com UMA cópia aplicando as escritas na ordem — correto
 * em qualquer caso.
 */
export function blobTarget(chunkSize = 4 * 1024 * 1024) {
  const parts: { pos: number; data: Uint8Array<ArrayBuffer> }[] = [];
  const target = new StreamTarget(
    new WritableStream<StreamTargetChunk>({
      write(c) {
        parts.push({ pos: c.position, data: c.data });
      },
    }),
    { chunked: true, chunkSize },
  );
  const toBlob = (type = "video/mp4"): Blob => {
    let end = 0;
    let sequential = true;
    for (const p of parts) {
      if (p.pos !== end) sequential = false;
      end = Math.max(end, p.pos + p.data.byteLength);
    }
    if (sequential) return new Blob(parts.map((p) => p.data), { type });
    const all = new Uint8Array(end);
    for (const p of parts) all.set(p.data, p.pos);
    return new Blob([all], { type });
  };
  const release = () => (parts.length = 0);
  return { target, toBlob, release };
}
