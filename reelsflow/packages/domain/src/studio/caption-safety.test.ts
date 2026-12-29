import { describe, expect, it } from "vitest";
import { flagCaptions, sensitiveWords } from "./caption-safety";

describe("revisão de legendas (V3.1)", () => {
  it("acha o erro real da validação do Auto Clips", () => {
    expect(sensitiveWords("Comece com uma pergunta foda-te nos três primeiros segundos.")).toEqual(["foda-te"]);
  });
  it("palavra inteira, sem acento/maiúsculas, sem falso positivo em palavras comuns", () => {
    expect(sensitiveWords("PORRA, que Merda")).toEqual(["PORRA", "Merda"]);
    expect(sensitiveWords("computador, disputa, reputação, caralhos? cuidado, curto, viadutos, otimista")).toEqual([]);
    expect(sensitiveWords("Desgraçado")).toEqual(["Desgraçado"]);
  });
  it("não repete e respeita o intervalo do corte", () => {
    const cues = [{ s: 0, e: 2, t: "porra porra" }, { s: 5, e: 7, t: "merda" }, { s: 10, e: 12, t: "tudo certo" }];
    expect(flagCaptions(cues)).toHaveLength(2);
    expect(flagCaptions(cues, [4, 20])).toEqual([{ s: 5, e: 7, t: "merda", words: ["merda"] }]);
    expect(flagCaptions(cues)[0]!.words).toEqual(["porra"]);
  });
});
