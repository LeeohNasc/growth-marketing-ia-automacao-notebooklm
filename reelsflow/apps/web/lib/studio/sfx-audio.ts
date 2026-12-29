import { sfxUrl, type SfxId } from "@reelsflow/domain";

/**
 * Efeitos sonoros (Creative Library V2): WAV PCM 16 bits mono 48 kHz gerados pelo repositório. Leitura própria
 * (sem decodificador do navegador): a mesma amostra na prévia e no arquivo final. Cache por efeito na sessão.
 */
const cache = new Map<SfxId, Promise<Float32Array>>();

export function parseWav16Mono(buf: ArrayBuffer): Float32Array {
  const v = new DataView(buf);
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("WAV inválido");
  let o = 12;
  let fmtOk = false;
  while (o + 8 <= v.byteLength) {
    const id = tag(o);
    const size = v.getUint32(o + 4, true);
    if (id === "fmt ") {
      const format = v.getUint16(o + 8, true);
      const ch = v.getUint16(o + 10, true);
      const rate = v.getUint32(o + 12, true);
      const bits = v.getUint16(o + 22, true);
      if (format !== 1 || ch !== 1 || rate !== 48_000 || bits !== 16) throw new Error("WAV fora do formato esperado (PCM 16 bits mono 48 kHz)");
      fmtOk = true;
    } else if (id === "data" && fmtOk) {
      const n = Math.floor(Math.min(size, v.byteLength - o - 8) / 2);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = v.getInt16(o + 8 + i * 2, true) / 32768;
      return out;
    }
    o += 8 + size + (size & 1);
  }
  throw new Error("WAV sem dados");
}

export function loadSfxPcm(id: SfxId, base = ""): Promise<Float32Array> {
  let p = cache.get(id);
  if (!p) {
    p = fetch(base + sfxUrl(id))
      .then((r) => {
        if (!r.ok) throw new Error(`efeito ${id} indisponível (${r.status})`);
        return r.arrayBuffer();
      })
      .then(parseWav16Mono);
    p.catch(() => cache.delete(id));
    cache.set(id, p);
  }
  return p;
}
