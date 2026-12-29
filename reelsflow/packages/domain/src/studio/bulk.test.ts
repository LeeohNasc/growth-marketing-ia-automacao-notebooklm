import { describe, expect, it } from "vitest";
import { DEFAULT_BULK_PRESET, buildBulkStudio, normalizeBulkPreset } from "./bulk";
import { clipSpeed } from "./advanced";

const M = { id: "11111111-2222-4333-8444-555555555555", name: "Bastidores", durationS: 12 };
describe("edição em massa", () => {
  it("aplica formato, cor e velocidade num rascunho com o vídeo inteiro", () => {
    const r = buildBulkStudio(M, { ...DEFAULT_BULK_PRESET, format: "1:1", color: "cinematic", speed: 1.5, captions: false });
    expect(r.config.format).toBe("1:1");
    expect(r.config.clips).toHaveLength(1);
    const c = r.config.clips[0]!;
    expect([c.mediaId, c.inS, c.outS]).toEqual([M.id, 0, 12]);
    expect(clipSpeed(c)).toBe(1.5);
    expect(c.color?.preset).toBe("cinematic");
    expect(r.captions).toBeNull();
    expect(r.title).toBe("Bastidores (em massa)");
  });
  it("legendas só com transcrição salva; estilo do preset escolhido", () => {
    const segs = [{ s: 0, e: 2, t: "Olá pessoal" }, { s: 2.2, e: 4, t: "tudo bem?" }];
    const r = buildBulkStudio(M, { ...DEFAULT_BULK_PRESET, captionPreset: "box" }, segs);
    expect(r.captions?.style.preset).toBe("box");
    expect(r.captions?.tracks[M.id]?.cues.map((c) => c.t)).toEqual(["Olá pessoal", "tudo bem?"]);
    expect(buildBulkStudio(M, DEFAULT_BULK_PRESET, null).captions).toBeNull();
    expect(buildBulkStudio(M, DEFAULT_BULK_PRESET, []).captions).toBeNull();
  });
  it("normaliza entrada desconhecida para valores seguros", () => {
    expect(normalizeBulkPreset({ format: "3:2", color: "inexistente", speed: 9, captions: "x", captionPreset: "?", language: "fr" })).toEqual({ ...DEFAULT_BULK_PRESET, captions: true });
    expect(normalizeBulkPreset({ captions: false }).captions).toBe(false);
  });
});
