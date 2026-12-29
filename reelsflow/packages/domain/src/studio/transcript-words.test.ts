import { describe, expect, it } from "vitest";
import { hasWordTimes, parseWhisperVerbose, transcriptWords, TRANSCRIPT_MAX_BYTES_WITH_WORDS } from "./transcript";
import { segmentsToCues } from "./captions";
import { findClipCandidates } from "./clips";

const raw = {
  duration: 6,
  segments: [{ start: 0, end: 2.5, text: " Comece com uma pergunta." }, { start: 3, end: 5.8, text: " Corte as pausas longas." }],
  words: [
    { word: "Comece", start: 0.1, end: 0.52 }, { word: "com", start: 0.52, end: 0.7 }, { word: "uma", start: 0.7, end: 0.9 }, { word: "pergunta.", start: 0.9, end: 1.6 },
    { word: "Corte", start: 3.2, end: 3.6 }, { word: "as", start: 3.6, end: 3.7 }, { word: "pausas", start: 3.7, end: 4.2 }, { word: "longas.", start: 4.2, end: 5.0 },
  ],
};

describe("V4 — tempos por palavra", () => {
  it("anexa as palavras reais ao segmento certo, em centésimos", () => {
    const r = parseWhisperVerbose(raw, 6);
    expect(r.ok && r.words).toBe("real");
    if (!r.ok) return;
    expect(r.segments[0]!.w).toEqual([[0.1, 0.52, "Comece"], [0.52, 0.7, "com"], [0.7, 0.9, "uma"], [0.9, 1.6, "pergunta."]]);
    expect(r.segments[1]!.w).toHaveLength(4);
    expect(hasWordTimes(r.segments)).toBe(true);
    expect(transcriptWords(r.segments).map((w) => w.w).join(" ")).toBe("Comece com uma pergunta. Corte as pausas longas.");
  });
  it("transcrição antiga (sem palavras) continua válida e não finge ter tempos reais", () => {
    const { words: _w, ...old } = raw;
    const r = parseWhisperVerbose(old, 6);
    expect(r.ok && r.words).toBe("none");
    if (!r.ok) return;
    expect(hasWordTimes(r.segments)).toBe(false);
    expect(transcriptWords(r.segments)).toEqual([]);
    expect(segmentsToCues(r.segments).every((c) => !c.words)).toBe(true); // interpolado ⇒ sem `words`
  });
  it("palavras malformadas: ignora as palavras e preserva os segmentos", () => {
    const r = parseWhisperVerbose({ ...raw, words: [{ word: 3, start: "x" }] }, 6);
    expect(r.ok && r.words).toBe("none");
    expect(r.ok && r.segments).toHaveLength(2);
  });
  it("respeita o limite de tamanho da coluna: descarta palavras, nunca a transcrição", () => {
    const n = 9000;
    const big = {
      duration: n,
      segments: Array.from({ length: n / 10 }, (_, i) => ({ start: i * 10, end: i * 10 + 9.9, text: " palavra ".repeat(25) })),
      words: Array.from({ length: n * 3 }, (_, i) => ({ word: "palavra", start: i / 3, end: i / 3 + 0.3 })),
    };
    const r = parseWhisperVerbose(big, n);
    expect(r.ok && r.words).toBe("dropped_size");
    expect(r.ok && JSON.stringify(r.segments).length).toBeLessThan(TRANSCRIPT_MAX_BYTES_WITH_WORDS);
  });
  it("legendas e cortes usam os tempos reais automaticamente", () => {
    const r = parseWhisperVerbose(raw, 6);
    if (!r.ok) throw new Error();
    const cues = segmentsToCues(r.segments);
    expect(cues[0]!.words?.[0]).toEqual({ s: 0.1, e: 0.52, w: "Comece" });
    const c = findClipCandidates(r.segments, { mediaDurationS: 6, target: 15 });
    expect(c[0]!.startS).toBeGreaterThanOrEqual(0);
  });
  it("tuplas inválidas gravadas (dado editado) são descartadas", () => {
    expect(transcriptWords([{ s: 0, e: 1, t: "a", w: [[1, 0, "x"], [0, 1, ""], [0, 1, "ok"]] as never }])).toEqual([{ s: 0, e: 1, w: "ok" }]);
  });
});
