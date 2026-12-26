import { describe, expect, it } from "vitest";
import { transcriptLanguageMismatch } from "./transcript";

const seg = (...t: string[]) => t.map((x, i) => ({ s: i, e: i + 1, t: x }));

describe("transcrição no idioma errado (Whisper ignora o idioma pedido)", () => {
  it("coreano pedido como português → recusado, identifica coreano", () => {
    expect(transcriptLanguageMismatch(seg("솔직히, 조금 귀찮기는 하지만,", "만들어 놓으면 굉장히 뿌듯한 삼겹살 김치말이."))).toEqual({ mismatch: true, detected: "coreano" });
  });
  it("japonês (kana + kanji) → japonês; chinês → chinês; russo → cirílico", () => {
    expect(transcriptLanguageMismatch(seg("今日はとても良い天気ですね"))).toEqual({ mismatch: true, detected: "japonês" });
    expect(transcriptLanguageMismatch(seg("今天天气很好我们去公园"))).toEqual({ mismatch: true, detected: "chinês" });
    expect(transcriptLanguageMismatch(seg("Привет, как дела сегодня"))).toMatchObject({ mismatch: true, detected: "russo (cirílico)" });
  });
  it("português, inglês e espanhol passam, inclusive com acentos, números e um nome estrangeiro curto", () => {
    expect(transcriptLanguageMismatch(seg("Olá, hoje vamos fazer um kimchi de porco — ação, coração, 3 colheres.", "Receita da Coreia: 김치"))).toEqual({ mismatch: false });
    expect(transcriptLanguageMismatch(seg("Hello everyone, welcome back"))).toEqual({ mismatch: false });
    expect(transcriptLanguageMismatch(seg("¿Cómo estás? Mañana empezamos."))).toEqual({ mismatch: false });
  });
  it("sem fala (só música/pontuação) não é tratado como idioma errado", () => {
    expect(transcriptLanguageMismatch(seg("♪", "..."))).toEqual({ mismatch: false });
  });
});
