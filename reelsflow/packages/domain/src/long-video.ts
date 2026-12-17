/**
 * Long Video Engine — partes puras (sem rede): faixas de tamanho, partes do TUS e leitura INCREMENTAL do MP4.
 * O MP4 chega em pedaços, em várias execuções; o estado do leitor é serializável (JSON) para continuar depois.
 */

const MB = 1024 * 1024;

/** Faixas de tamanho preparadas. O limite efetivo é sempre o MENOR entre faixa, plano e limite do storage. */
export const IMPORT_TIERS = { "50mb": 50 * MB, "100mb": 100 * MB, "500mb": 500 * MB, "1gb": 1024 * MB } as const;
export type ImportTier = keyof typeof IMPORT_TIERS;
export const DEFAULT_IMPORT_TIER: ImportTier = "50mb";

export function importTier(raw: string | undefined | null): ImportTier {
  return raw && raw in IMPORT_TIERS ? (raw as ImportTier) : DEFAULT_IMPORT_TIER;
}

/** Menor limite entre faixa configurada, plano do workspace e limite do bucket (nunca passa do storage). */
export function effectiveImportLimit(opts: { tier: ImportTier; planBytes: number; storageBytes: number }): number {
  return Math.max(0, Math.min(IMPORT_TIERS[opts.tier], opts.planBytes, opts.storageBytes));
}

/** O Supabase Storage (TUS) exige partes de exatamente 6 MB, exceto a última. */
export const TUS_CHUNK = 6 * MB;

/** Próxima faixa a baixar, alinhada às partes do TUS. */
export function nextRange(offset: number, total: number, sliceBytes: number): { start: number; end: number } | null {
  if (offset >= total) return null;
  const slice = Math.max(TUS_CHUNK, Math.floor(sliceBytes / TUS_CHUNK) * TUS_CHUNK);
  return { start: offset, end: Math.min(total, offset + slice) - 1 };
}

// ---------------------------------------------------------------- leitura incremental do MP4

export type Mp4ScanState = {
  /** posição absoluta do próximo cabeçalho de caixa de nível 0 */
  next: number;
  /** bytes já lidos do cabeçalho atual (hex), quando ele atravessa pedaços */
  hdr: string;
  /** início do conteúdo do moov e quanto dele ainda interessa */
  moovStart: number | null;
  moovWant: number;
  moov: string;
  durationS: number | null;
  /** caixa com tamanho 0 (vai até o fim): não há mais caixas */
  ended: boolean;
  bad: boolean;
};

export const MP4_SCAN_START: Mp4ScanState = { next: 0, hdr: "", moovStart: null, moovWant: 0, moov: "", durationS: null, ended: false, bad: false };
const MOOV_PEEK = 4096; // mvhd vem no começo do moov

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const fromHex = (h: string) => new Uint8Array((h.match(/../g) ?? []).map((x) => parseInt(x, 16)));

function mvhdIn(content: Uint8Array): number | null {
  const dv = new DataView(content.buffer, content.byteOffset, content.byteLength);
  let p = 0;
  while (p + 8 <= content.byteLength) {
    let size = dv.getUint32(p);
    const type = String.fromCharCode(content[p + 4]!, content[p + 5]!, content[p + 6]!, content[p + 7]!);
    let hdr = 8;
    if (size === 1) {
      if (p + 16 > content.byteLength) return null;
      size = Number(dv.getBigUint64(p + 8));
      hdr = 16;
    }
    if (type === "mvhd") {
      const b = p + hdr;
      const v = content[b];
      if (v === undefined || b + 32 > content.byteLength) return null;
      const ts = v === 1 ? dv.getUint32(b + 20) : dv.getUint32(b + 12);
      const dur = v === 1 ? Number(dv.getBigUint64(b + 24)) : dv.getUint32(b + 16);
      return ts > 0 ? dur / ts : null;
    }
    if (size < hdr) return null;
    p += size;
  }
  return null;
}

/** Processa um pedaço contíguo (offset absoluto `at`). Pedaços precisam vir em ordem; devolve o novo estado. */
export function scanMp4(state: Mp4ScanState, chunk: Uint8Array, at: number): Mp4ScanState {
  const s: Mp4ScanState = { ...state };
  const end = at + chunk.byteLength;
  // 1) conteúdo do moov ainda sendo capturado
  const capture = () => {
    if (s.moovStart === null || s.durationS !== null || s.moovWant <= 0) return;
    const have = s.moov.length / 2;
    const from = s.moovStart + have;
    if (from < at || from >= end) return;
    const take = chunk.subarray(from - at, Math.min(end - at, from - at + (s.moovWant - have)));
    s.moov += toHex(take);
    if (s.moov.length / 2 >= s.moovWant) {
      s.durationS = mvhdIn(fromHex(s.moov));
      if (s.durationS === null) s.bad = true;
      s.moov = "";
    }
  };
  capture();
  // 2) cabeçalhos de caixas de nível 0 dentro deste pedaço
  while (!s.ended && !s.bad && s.next < end) {
    const have = s.hdr.length / 2;
    const pos = s.next + have;
    if (pos < at) return { ...s, bad: true }; // pedaço fora de ordem
    const need = have < 8 ? 8 : 16;
    const take = chunk.subarray(pos - at, Math.min(end - at, pos - at + (need - have)));
    s.hdr += toHex(take);
    if (s.hdr.length / 2 < need) break; // continua no próximo pedaço
    const h = fromHex(s.hdr);
    const dv = new DataView(h.buffer);
    let size = dv.getUint32(0);
    const type = String.fromCharCode(h[4]!, h[5]!, h[6]!, h[7]!);
    let hl = 8;
    if (size === 1) {
      if (h.byteLength < 16) continue; // pede os 8 bytes do tamanho estendido
      size = Number(dv.getBigUint64(8));
      hl = 16;
    }
    s.hdr = "";
    if (!/^[\x20-\x7e]{4}$/.test(type)) return { ...s, bad: true };
    if (size === 0) s.ended = true;
    else if (size < hl) return { ...s, bad: true };
    if (type === "moov" && s.moovStart === null) {
      s.moovStart = s.next + hl;
      s.moovWant = Math.min(MOOV_PEEK, (size || Number.MAX_SAFE_INTEGER) - hl);
      capture();
    }
    if (!s.ended) s.next += size;
  }
  return s;
}
