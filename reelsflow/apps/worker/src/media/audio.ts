import { ProbeError } from "@reelsflow/domain";
import { probeM4a, type ByteReader } from "./mp4";

/**
 * Análise de arquivos SÓ DE ÁUDIO (MP3 e M4A), sem ffmpeg — mesmo motivo do leitor de MP4:
 * o worker de produção roda como Edge Function. Confere que o conteúdo é mesmo do tipo declarado
 * e lê a duração. Arquivo que não confere → ProbeError (falha permanente, a mídia vira "failed").
 */
export type AudioProbe = { durationMs: number; audioCodec: string; bitrate: number | null; container: "mp3" | "m4a" };

const BITRATES: Record<string, number[]> = {
  // [versão MPEG][camada] → kbit/s por índice 1..14
  "1-3": [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  "2-3": [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const RATES: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

type Frame = { offset: number; version: 1 | 2; sampleRate: number; bitrate: number; samples: number; mono: boolean; length: number };

function parseHeader(b: Uint8Array, o: number): Frame | null {
  if (b[o] !== 0xff || (b[o + 1]! & 0xe0) !== 0xe0) return null;
  const ver = (b[o + 1]! >> 3) & 3; // 3 = MPEG-1, 2 = MPEG-2, 0 = MPEG-2.5
  const layer = (b[o + 1]! >> 1) & 3; // 1 = Layer III
  if (ver === 1 || layer !== 1) return null;
  const bi = b[o + 2]! >> 4;
  const si = (b[o + 2]! >> 2) & 3;
  if (bi === 0 || bi === 15 || si === 3) return null;
  const version = ver === 3 ? 1 : 2;
  const bitrate = BITRATES[`${version}-3`]![bi - 1]! * 1000;
  const sampleRate = RATES[ver]![si]!;
  const pad = (b[o + 2]! >> 1) & 1;
  const samples = version === 1 ? 1152 : 576;
  const length = Math.floor(((samples / 8) * bitrate) / sampleRate) + pad;
  return { offset: o, version, sampleRate, bitrate, samples, mono: (b[o + 3]! >> 6) === 3, length };
}

export async function probeMp3(reader: ByteReader): Promise<AudioProbe> {
  if (reader.size < 128) throw new ProbeError("invalid_output");
  let start = 0;
  const id3 = await reader.read(0, 10);
  if (id3[0] === 0x49 && id3[1] === 0x44 && id3[2] === 0x33) {
    // ID3v2: tamanho "syncsafe" (7 bits por byte)
    start = 10 + ((id3[6]! << 21) | (id3[7]! << 14) | (id3[8]! << 7) | id3[9]!) + (id3[5]! & 0x10 ? 10 : 0);
  }
  const win = await reader.read(start, Math.min(64 * 1024, reader.size - start));
  // primeiro quadro válido CONFIRMADO pelo quadro seguinte (evita falso sincronismo em lixo)
  let frame: Frame | null = null;
  for (let i = 0; i + 4 <= win.length && !frame; i++) {
    const f = parseHeader(win, i);
    if (!f) continue;
    const next = i + f.length;
    if (next + 4 <= win.length ? parseHeader(win, next) : next >= win.length) frame = f;
  }
  if (!frame) throw new ProbeError("invalid_output");

  // Cabeçalho Xing/Info (VBR) ou VBRI: número exato de quadros.
  const sideInfo = frame.version === 1 ? (frame.mono ? 17 : 32) : frame.mono ? 9 : 17;
  const xo = frame.offset + 4 + sideInfo;
  const tag = String.fromCharCode(...win.subarray(xo, xo + 4));
  let frames: number | null = null;
  if ((tag === "Xing" || tag === "Info") && win[xo + 7]! & 1) {
    frames = new DataView(win.buffer, win.byteOffset + xo + 8, 4).getUint32(0);
  } else if (String.fromCharCode(...win.subarray(frame.offset + 36, frame.offset + 40)) === "VBRI") {
    frames = new DataView(win.buffer, win.byteOffset + frame.offset + 50, 4).getUint32(0);
  }
  const audioBytes = reader.size - start - frame.offset;
  const durationS = frames ? (frames * frame.samples) / frame.sampleRate : (audioBytes * 8) / frame.bitrate;
  if (!(durationS > 0)) throw new ProbeError("invalid_output");
  return { durationMs: Math.round(durationS * 1000), audioCodec: "mp3", bitrate: Math.round((audioBytes * 8) / durationS), container: "mp3" };
}

export async function probeAudio(reader: ByteReader, mime: string): Promise<AudioProbe> {
  if (mime === "audio/mpeg") return probeMp3(reader);
  if (mime === "audio/mp4") {
    const r = await probeM4a(reader);
    return { ...r, container: "m4a" };
  }
  throw new ProbeError("invalid_output");
}
