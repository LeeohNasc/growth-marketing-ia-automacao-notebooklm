import { describe, expect, it } from "vitest";
import { parseWhisperVerbose } from "./transcript";

describe("parseWhisperVerbose", () => {
  it("normaliza segmentos, ignora vazios, limita ao fim do áudio e ordena", () => {
    const r = parseWhisperVerbose(
      {
        duration: 5.2,
        segments: [
          { start: 2.5, end: 9, text: "  mundo\n novo " },
          { start: 0, end: 2.5004, text: "Olá" },
          { start: 3, end: 3.2, text: "   " },
        ],
      },
      5,
    );
    expect(r).toEqual({ ok: true, durationMs: 5200, words: "none", segments: [{ s: 0, e: 2.5, t: "Olá" }, { s: 2.5, e: 5.2, t: "mundo novo" }] });
  });

  it("rejeita resposta malformada", () => {
    expect(parseWhisperVerbose(null, 5)).toMatchObject({ ok: false, code: "invalid_output" });
    expect(parseWhisperVerbose({ duration: 3 }, 5)).toMatchObject({ ok: false, code: "invalid_output" });
    expect(parseWhisperVerbose({ duration: 3, segments: [{ start: "0", end: 1, text: "x" }] }, 5)).toMatchObject({ ok: false });
    expect(parseWhisperVerbose({ duration: Number.NaN, segments: [] }, 5)).toMatchObject({ ok: false });
  });

  it("áudio mais longo que a mídia (+2 s de folga) é recusado", () => {
    expect(parseWhisperVerbose({ duration: 7.1, segments: [] }, 5)).toMatchObject({ ok: false, code: "duration_mismatch" });
    expect(parseWhisperVerbose({ duration: 7, segments: [] }, 5).ok).toBe(true);
  });
});
