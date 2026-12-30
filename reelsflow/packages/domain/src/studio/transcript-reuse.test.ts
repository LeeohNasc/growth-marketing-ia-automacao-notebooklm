import { describe, expect, it } from "vitest";
import { pickReusableTranscript, type SavedTranscriptRow } from "./transcript-reuse";

const SHA = "a".repeat(64);
const row = (p: Partial<SavedTranscriptRow>): SavedTranscriptRow => ({
  id: "t", media_id: "m", media_sha256: SHA, language: "pt", engine_version: 1, created_at: "2026-12-01T00:00:00Z", segments: [{ s: 0, e: 1, t: "oi" }], ...p,
});

describe("V5.0 — reutilização de transcrição", () => {
  it("prefere tempos por palavra reais; depois a mais recente", () => {
    const v = pickReusableTranscript(
      [row({ id: "nova-sem-palavras", created_at: "2026-12-20T00:00:00Z" }), row({ id: "antiga-com-palavras", segments: [{ s: 0, e: 1, t: "oi", w: [[0, 1, "oi"]] }] })],
      { id: "m", sha256: SHA },
      "pt",
    );
    expect(v).toMatchObject({ kind: "reusable", best: { id: "antiga-com-palavras", wordTimes: "real" }, others: 1 });
  });
  it("arquivo trocado (outro sha256) não é reutilizável", () => {
    expect(pickReusableTranscript([row({ media_sha256: "b".repeat(64) })], { id: "m", sha256: SHA })).toEqual({ kind: "incompatible", reason: "file_changed", count: 1 });
    expect(pickReusableTranscript([row({})], { id: "m", sha256: null }).kind).toBe("incompatible");
  });
  it("idioma: pedido diferente não serve; 'auto' usa o idioma detectado", () => {
    expect(pickReusableTranscript([row({ language: "en" })], { id: "m", sha256: SHA }, "pt")).toEqual({ kind: "incompatible", reason: "language", count: 1 });
    expect(pickReusableTranscript([row({ language: "auto", detected_language: "es" })], { id: "m", sha256: SHA }, "es")).toMatchObject({ kind: "reusable", best: { language: "es" } });
    expect(pickReusableTranscript([row({ language: "en" })], { id: "m", sha256: SHA }, "auto").kind).toBe("reusable");
  });
  it("outro vídeo, vazia ou malformada: nada a oferecer", () => {
    expect(pickReusableTranscript([row({ media_id: "outro" })], { id: "m", sha256: SHA })).toEqual({ kind: "none" });
    expect(pickReusableTranscript([row({ segments: [{ s: 0, e: 1, t: "  " }] })], { id: "m", sha256: SHA })).toEqual({ kind: "none" });
    expect(pickReusableTranscript([row({ segments: "x" })], { id: "m", sha256: SHA })).toEqual({ kind: "none" });
  });
});
