import { describe, expect, it } from "vitest";
import { layoutText, makeText, normalizeText, normalizeTexts, sanitizeText, textAnimState, textIssues, textsAt, MAX_TEXTS, type StudioText } from "./text";
import { addText, duplicateText, moveTextLayer, normalizeStudio, removeText, updateText, EMPTY_STUDIO } from "./timeline";

// Medidor determinístico: 0,5 × tamanho da fonte por caractere.
const measure = (s: string, font: string) => s.length * 0.5 * Number(/(\d+(?:\.\d+)?)px/.exec(font)![1]);
const base = (p: Partial<StudioText> = {}) => normalizeText({ id: "t1", text: "Olá", startS: 1, endS: 4, ...p })!;

describe("textos — limpeza e normalização", () => {
  it("remove emoji (inclusive compostos e bandeiras) e controles; limita linhas e caracteres", () => {
    expect(sanitizeText("Oi 👋🏽 time 👨‍👩‍👧 🇧🇷!")).toEqual({ text: "Oi time!", removedEmoji: true });
    expect(sanitizeText("OFERTA 🔥 AÇÃO").text).toBe("OFERTA AÇÃO");
    expect(sanitizeText("🔥 início\nfim 🔥").text).toBe("início\nfim");
    expect(sanitizeText("colado🔥junto").text).toBe("coladojunto");
    expect(sanitizeText("a\u0007b\r\nc").text).toBe("ab\nc");
    expect(sanitizeText("1\n2\n3\n4\n5\n6\n7\n8").text).toBe("1\n2\n3\n4\n5\n6");
    expect(sanitizeText("x".repeat(400)).text).toHaveLength(300);
    expect(sanitizeText("Ação ÇÃO é ñ").removedEmoji).toBe(false);
  });

  it("valores fora de faixa são limitados; fonte/peso/animação inválidos caem no padrão", () => {
    const t = normalizeText({ id: "a", text: "x", startS: -5, endS: -1, x: 3, y: -1, size: 9, maxWidth: 0, font: "comic", weight: 300, color: "red", animIn: "girar-360", animS: 99, stroke: { color: "#FFF", width: 5 } })!;
    expect(t).toMatchObject({ startS: 0, endS: 0.2, x: 1, y: 0, size: 0.3, maxWidth: 0.2, font: "inter", weight: 400, color: "#ffffff", animIn: "none", animS: 4, stroke: { color: "#000000", width: 0.3 } });
    expect(normalizeText({ id: "b", text: "x", font: "bebas", weight: 900 })!.weight).toBe(400); // Bebas só tem 400
    expect(normalizeText({ id: "c", text: "🙂" })).toBeNull(); // vazio depois de remover emoji
    expect(normalizeText({ text: "sem id" })).toBeNull();
  });

  it("lista: ids repetidos descartados, no máximo 20", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `t${i % 25}`, text: "x" }));
    expect(normalizeTexts(many)).toHaveLength(MAX_TEXTS);
    expect(normalizeTexts([{ id: "a", text: "1" }, { id: "a", text: "2" }]).map((t) => t.text)).toEqual(["1"]);
  });
});

describe("textos — tempo e animação", () => {
  it("ativo no intervalo [início, fim)", () => {
    const t = base();
    expect(textsAt([t], 0.99)).toHaveLength(0);
    expect(textsAt([t], 1)).toHaveLength(1);
    expect(textsAt([t], 3.999)).toHaveLength(1);
    expect(textsAt([t], 4)).toHaveLength(0);
  });

  it("surgir/subir/zoom: começa invisível, repousa no meio, termina invisível", () => {
    const t = base({ animIn: "rise", animOut: "pop", animS: 0.5 });
    expect(textAnimState(t, 1)).toMatchObject({ alpha: 0, dy: 0.04, scale: 1 });
    expect(textAnimState(t, 2.5)).toMatchObject({ alpha: 1, dy: 0, scale: 1 });
    expect(textAnimState(t, 3.999).alpha).toBeLessThan(0.01);
    expect(textAnimState(t, 3.999).scale).toBeLessThan(0.62);
    const mid = textAnimState(t, 1.25);
    expect(mid.alpha).toBeGreaterThan(0.8);
    expect(mid.dy).toBeGreaterThan(0);
    expect(textAnimState(base({ animIn: "none", animOut: "none" }), 1)).toMatchObject({ alpha: 1, dy: 0, scale: 1 });
  });

  it("animação mais longa que meio texto é encurtada (entrada e saída não se sobrepõem)", () => {
    const t = base({ startS: 0, endS: 0.4, animIn: "fade", animOut: "fade", animS: 2 });
    expect(textAnimState(t, 0.2).alpha).toBe(1);
  });
});

describe("textos — layout", () => {
  it("centralizado, quebra pela largura máxima e caixa em px", () => {
    const t = base({ text: "um dois tres quatro", x: 0.5, y: 0.5, size: 0.1, maxWidth: 0.5 });
    const L = layoutText(t, 1080, 1920, measure); // fonte = 108 px, 54 px por caractere, máx 540 px = 10 caracteres
    expect(L.fontPx).toBe(108);
    expect(L.lines.map((l) => l.text)).toEqual(["um dois", "tres", "quatro"]);
    expect(L.lines[0]!.x).toBe(540);
    expect(L.lines[1]!.y - L.lines[0]!.y).toBeCloseTo(108 * 1.2);
    expect(L.box.y + L.box.h / 2).toBeCloseTo(960, 0);
    expect(L.font).toBe('700 108px "Inter"');
  });

  it("tamanho pelo lado menor: o mesmo texto tem o mesmo tamanho em 9:16 e 16:9", () => {
    const t = base({ size: 0.05 });
    expect(layoutText(t, 1080, 1920, measure).fontPx).toBe(layoutText(t, 1920, 1080, measure).fontPx);
  });

  it("alinhamento à esquerda ancora as linhas na borda esquerda do bloco", () => {
    const L = layoutText(base({ text: "aa\naaaa", align: "left", size: 0.1 }), 1080, 1920, measure);
    expect(L.lines[0]!.x).toBe(L.lines[1]!.x);
    expect(L.lines[0]!.x).toBeLessThan(540);
  });
});

describe("textos — no projeto", () => {
  it("projeto antigo continua idêntico; texto entra, muda, duplica, muda de camada e sai", () => {
    const old = { version: 1, clips: [], music: null };
    expect(normalizeStudio(old)).toEqual(old);
    let cfg = addText(EMPTY_STUDIO, makeText("a", 0, 10));
    expect(cfg.texts).toHaveLength(1);
    cfg = updateText(cfg, "a", { text: "Novo 🎉", startS: 5 });
    expect(cfg.texts![0]).toMatchObject({ text: "Novo", startS: 5, endS: 8 }); // mover início mantém a duração
    expect(updateText(cfg, "a", { text: "🎉" })).toBe(cfg); // ficaria vazio: recusado
    cfg = duplicateText(cfg, "a", "b");
    cfg = moveTextLayer(cfg, "b", -1);
    expect(cfg.texts!.map((t) => t.id)).toEqual(["b", "a"]);
    expect(normalizeStudio(JSON.parse(JSON.stringify(cfg)))).toEqual(cfg); // ida e volta pelo JSON
    cfg = removeText(removeText(cfg, "a"), "b");
    expect("texts" in cfg).toBe(false);
  });

  it("aviso quando o texto começa depois do fim do vídeo", () => {
    expect(textIssues([base({ startS: 12, endS: 14 })], 10)).toHaveLength(1);
    expect(textIssues([base()], 10)).toHaveLength(0);
  });
});
