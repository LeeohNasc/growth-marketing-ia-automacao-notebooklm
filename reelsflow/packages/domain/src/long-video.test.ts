import { describe, expect, it } from "vitest";
import { IMPORT_TIERS, MP4_SCAN_START, TUS_CHUNK, effectiveImportLimit, importTier, mp4DurationS, nextRange, scanMp4 } from "./index";

const box = (type: string, body: Uint8Array) => {
  const b = new Uint8Array(8 + body.length);
  new DataView(b.buffer).setUint32(0, b.length);
  b.set([...type].map((c) => c.charCodeAt(0)), 4);
  b.set(body, 8);
  return b;
};
const mvhd = (ts: number, dur: number) => {
  const body = new Uint8Array(100);
  const dv = new DataView(body.buffer);
  dv.setUint32(12, ts);
  dv.setUint32(16, dur);
  return box("mvhd", body);
};
const cat = (...p: Uint8Array[]) => {
  const out = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of p) (out.set(x, o), (o += x.length));
  return out;
};
const ftyp = box("ftyp", new TextEncoder().encode("isom\0\0\0\0isomavc1"));
const moov = box("moov", cat(mvhd(1000, 125_000), box("trak", new Uint8Array(50))));
function feed(file: Uint8Array, sizes: () => number) {
  let s = MP4_SCAN_START;
  let at = 0;
  while (at < file.length) {
    const n = Math.min(file.length - at, sizes());
    s = scanMp4(JSON.parse(JSON.stringify(s)), file.subarray(at, at + n), at); // estado sobrevive a JSON
    at += n;
  }
  return s;
}

describe("scanMp4 (leitura incremental)", () => {
  it("moov no fim, pedaços de 1 a 7 bytes: mesma duração da leitura completa", () => {
    const file = cat(ftyp, box("mdat", new Uint8Array(5000)), moov);
    let k = 0;
    const s = feed(file, () => (k++ % 7) + 1);
    expect(s.durationS).toBe(125);
    expect(mp4DurationS(file)).toBe(125);
    expect(s.bad).toBe(false);
  });
  it("moov no começo e pedaços grandes", () => {
    const file = cat(ftyp, moov, box("mdat", new Uint8Array(20_000)));
    expect(feed(file, () => 4096).durationS).toBe(125);
  });
  it("mdat com tamanho de 64 bits (size = 1)", () => {
    const body = new Uint8Array(3000);
    const mdat = new Uint8Array(16 + body.length);
    const dv = new DataView(mdat.buffer);
    dv.setUint32(0, 1);
    mdat.set([..."mdat"].map((c) => c.charCodeAt(0)), 4);
    dv.setBigUint64(8, BigInt(mdat.length));
    const file = cat(ftyp, mdat, moov);
    expect(feed(file, () => 9).durationS).toBe(125);
  });
  it("sem moov: duração nula; lixo: marcado como inválido", () => {
    expect(feed(cat(ftyp, box("mdat", new Uint8Array(100))), () => 50).durationS).toBeNull();
    expect(feed(new Uint8Array(64).fill(0xff), () => 64).bad).toBe(true);
  });
});

describe("faixas e limites", () => {
  it("limite efetivo é o menor entre faixa, plano e storage", () => {
    expect(effectiveImportLimit({ tier: "1gb", planBytes: 2 * IMPORT_TIERS["1gb"], storageBytes: IMPORT_TIERS["50mb"] })).toBe(IMPORT_TIERS["50mb"]);
    expect(effectiveImportLimit({ tier: "100mb", planBytes: IMPORT_TIERS["1gb"], storageBytes: IMPORT_TIERS["1gb"] })).toBe(IMPORT_TIERS["100mb"]);
    expect(importTier("500mb")).toBe("500mb");
    expect(importTier("2gb")).toBe("50mb");
  });
  it("faixas alinhadas às partes de 6 MB do TUS", () => {
    expect(nextRange(0, 100, 64 * 1024 * 1024)).toEqual({ start: 0, end: 99 });
    const r = nextRange(TUS_CHUNK * 2, TUS_CHUNK * 100, 20 * 1024 * 1024)!;
    expect(r.start % TUS_CHUNK).toBe(0);
    expect((r.end + 1 - r.start) % TUS_CHUNK).toBe(0);
    expect(nextRange(10, 10, TUS_CHUNK)).toBeNull();
  });
});
