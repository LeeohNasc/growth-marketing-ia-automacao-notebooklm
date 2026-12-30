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
  it("palavra esticada sobre a pausa (caso real da homologação) não se perde e termina perto do fim do segmento", () => {
    const r = parseWhisperVerbose({
      duration: 31,
      segments: [{ start: 23.62, end: 26.74, text: " quem assiste sem som." }, { start: 30, end: 31, text: " Esta frase." }],
      words: [
        { word: "quem", start: 25.2, end: 25.44 }, { word: "assiste", start: 25.44, end: 26.04 }, { word: "sem", start: 26.04, end: 26.34 },
        { word: "som.", start: 26.34, end: 29.9 }, { word: "Esta", start: 30, end: 30.26 }, { word: "frase.", start: 30.26, end: 30.9 },
      ],
    }, 31);
    if (!r.ok) throw new Error();
    expect(r.segments[0]!.w!.map((w) => w[2])).toEqual(["quem", "assiste", "sem", "som."]);
    expect(r.segments[0]!.w![3]).toEqual([26.34, 26.86, "som."]);
    expect(r.segments[1]!.w!.map((w) => w[2])).toEqual(["Esta", "frase."]);
  });
  it("tuplas inválidas gravadas (dado editado) são descartadas", () => {
    expect(transcriptWords([{ s: 0, e: 1, t: "a", w: [[1, 0, "x"], [0, 1, ""], [0, 1, "ok"]] as never }])).toEqual([{ s: 0, e: 1, w: "ok" }]);
  });
});

import { applyTranslation } from "./caption-translate";
describe("V4 — tradução não leva tempos de palavras do idioma original", () => {
  it("segmento traduzido perde `w` (o karaokê não pode mostrar palavras em outro idioma)", () => {
    const out = applyTranslation([{ s: 0, e: 1, t: "Olá mundo", w: [[0, 0.4, "Olá"], [0.4, 1, "mundo"]] }], ["Hello world"]);
    expect(out).toEqual([{ s: 0, e: 1, t: "Hello world" }]);
    expect(hasWordTimes(out)).toBe(false);
  });
});

describe("V4.1 — palavra no limite do trecho não some da legenda", () => {
  it("primeira palavra com o meio antes do início do trecho continua no texto e com tempo", () => {
    const segs = [
      { s: 0, e: 4.4, t: "Agora vem.", w: [[2.36, 2.62, "Agora"], [2.62, 4.4, "vem."]] as [number, number, string][] },
      { s: 5.3, e: 7.76, t: "O ritmo.", w: [[5.1, 5.3, "O"], [5.3, 7.7, "ritmo."]] as [number, number, string][] },
    ];
    const cues = segmentsToCues(segs, { idPrefix: "c" });
    expect(cues.map((c) => c.t)).toEqual(["Agora vem.", "O ritmo."]);
    expect(cues[1]!.words!.map((w) => w.w)).toEqual(["O", "ritmo."]);
  });
});

describe("V4.1 — atribuição palavra→trecho na transcrição (attachWords)", () => {
  it("1ª palavra do trecho que começa antes do trecho vai para o trecho certo; palavra esticada continua no anterior", () => {
    const raw = { duration: 8, segments: [{ start: 0, end: 4.4, text: "Agora vem." }, { start: 5.3, end: 7.76, text: "O ritmo." }],
      words: [{ start: 2.36, end: 2.62, word: "Agora" }, { start: 2.62, end: 4.4, word: "vem." }, { start: 5.1, end: 5.3, word: "O" }, { start: 5.3, end: 7.7, word: "ritmo." }] };
    const r = parseWhisperVerbose(raw, 8);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.segments.map((g) => g.w?.map((w) => w[2]))).toEqual([["Agora", "vem."], ["O", "ritmo."]]);
  });
});
