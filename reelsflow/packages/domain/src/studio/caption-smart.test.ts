import { describe, expect, it } from "vitest";
import { balanceRows, emphasisIndex, emphasisScore, normalizeGlossary, replaceCueWord, suggestCaptionFixes } from "./caption-smart";
import { captionAt, CAPTION_PRESETS, layoutCaption, normalizeCaptionStyle } from "./captions";

describe("V4 2.2 — legendas inteligentes", () => {
  it("destaca número, sigla ou palavra de conteúdo longa; ignora palavras comuns", () => {
    expect(emphasisScore("90%")).toBe(3);
    expect(emphasisScore("IA")).toBe(2);
    expect(emphasisScore("visualização")).toBe(1);
    expect(emphasisScore("para")).toBe(0);
    expect(emphasisIndex(["A", "maioria", "decide", "em", "2", "segundos"])).toBe(4);
    expect(emphasisIndex(["e", "o", "que"])).toBe(-1);
  });
  it("no máximo 1 palavra destacada por bloco, e só com a cor de destaque definida", () => {
    const cues = [{ cueId: "c", mediaId: "m", clipId: "k", start: 0, end: 2, t: "Legendas grandes ajudam 85% das pessoas" }];
    const off = captionAt(cues, 1, CAPTION_PRESETS.classic)!;
    expect(off.words.some((w) => w.emph)).toBe(false);
    const on = captionAt(cues, 1, normalizeCaptionStyle({ ...CAPTION_PRESETS.classic, emphasis: "#FFD400" }))!;
    expect(on.words.filter((w) => w.emph).map((w) => w.w)).toEqual(["85%"]);
  });
  it("estilo com destaque é validado (cor inválida descartada)", () => {
    expect(normalizeCaptionStyle({ preset: "classic", emphasis: "#ffd400" }).emphasis).toBe("#ffd400");
    expect(normalizeCaptionStyle({ preset: "classic", emphasis: "amarelo" }).emphasis).toBeUndefined();
  });
  it("quebra equilibrada: não deixa uma palavra sozinha na última linha quando cabe", () => {
    const w = (r: string[]) => r.join(" ").length;
    expect(balanceRows([["um", "dois", "três"], ["quatro"]], w, 20)).toEqual([["um", "dois"], ["três", "quatro"]]);
    expect(balanceRows([["um", "dois"], ["três"]], w, 20)).toEqual([["um", "dois"], ["três"]]);
    expect(balanceRows([["aaaa", "bbbb", "cccc"], ["dddddddddddd"]], w, 12)).toEqual([["aaaa", "bbbb", "cccc"], ["dddddddddddd"]]);
    const measure = (s: string) => s.length * 10;
    const L = layoutCaption({ words: "uma frase longa que quebra em duas linhas aqui".split(" ").map((x) => ({ w: x, active: false })) }, { ...CAPTION_PRESETS.classic, maxWidth: 0.4 }, 1000, 1000, measure);
    expect(L.lines[L.lines.length - 1]!.words.length).toBeGreaterThan(1);
  });
  it("glossário sugere a grafia do cliente (caso real ZELON → Zellon) e preserva pontuação; não toca palavras boas", () => {
    const fixes = suggestCaptionFixes([{ id: "c1", t: "Este é o teste da ZELON. Tudo certo." }, { id: "c2", t: "Zellon e zelador" }], ["Zellon", "Zellon", "x"]);
    expect(fixes).toEqual([{ cueId: "c1", index: 5, from: "ZELON.", to: "Zellon.", reason: "glossary" }]);
    expect(normalizeGlossary(["Zellon", "zellon", " A ", 3])).toEqual(["Zellon"]);
  });
  it("trocar uma palavra mantém os tempos reais das palavras", () => {
    const cue = { t: "teste da ZELON.", words: [{ s: 1, e: 1.3, w: "teste" }, { s: 1.3, e: 1.5, w: "da" }, { s: 1.5, e: 2, w: "ZELON." }] };
    const r = replaceCueWord(cue, 2, "Zellon.")!;
    expect(r.t).toBe("teste da Zellon.");
    expect(r.words![2]).toEqual({ s: 1.5, e: 2, w: "Zellon." });
    expect(replaceCueWord(cue, 9, "x")).toBeNull();
    expect(replaceCueWord(cue, 0, "duas palavras")).toBeNull();
  });
});
