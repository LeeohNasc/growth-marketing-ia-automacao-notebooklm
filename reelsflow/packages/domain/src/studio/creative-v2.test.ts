import { outgoingSourceS, transitionHandle } from "./advanced";
import { describe, expect, it } from "vitest";
import { TEXT_ANIMS, TEXT_ANIM_LABEL, TEXT_LOOPS, normalizeText, textAnimState, progressiveCut } from "./text";
import { CAPTION_PRESETS, CAPTION_PRESET_IDS, CAPTION_PRESET_LABEL, captionAt, normalizeCaptionStyle, type TimelineCue } from "./captions";
import { STUDIO_FONT_IDS } from "./fonts";
import { MUSIC_CATALOG, SFX_CATALOG, addSfx, audibleSfx, normalizeSfxList, removeSfx, updateSfx, validateCatalog } from "./sfx";
import { normalizeStudio } from "./timeline";
import { TRANSITION_KINDS, TRANSITION_LABEL, imageTransitionAt, heldSourceS, isImageTransition, normalizeAdvanced, transitionAt } from "./advanced";

const T = (o: Record<string, unknown> = {}) => normalizeText({ id: "a", text: "Olá mundo bonito", startS: 1, endS: 4, animS: 0.5, ...o })!;

describe("Creative Library V2 — animações de texto", () => {
  it("15 efeitos: 13 de entrada/saída (além de 'nenhuma') + 2 contínuos, com rótulos", () => {
    expect(TEXT_ANIMS.length - 1 + TEXT_LOOPS.length - 1).toBe(15);
    for (const a of TEXT_ANIMS) expect(TEXT_ANIM_LABEL[a]).toBeTruthy();
  });
  it("todas terminam em repouso: no meio do texto o estado é neutro", () => {
    for (const a of TEXT_ANIMS) {
      const s = textAnimState(T({ animIn: a, animOut: a }), 2.5);
      expect(s).toEqual({ alpha: 1, dy: 0, dx: 0, scale: 1, scaleX: 1, rotate: 0, blur: 0, reveal: 1, progress: a === "typing" || a === "letters" || a === "words" ? null : null });
    }
  });
  it("no início cada uma está no estado de partida (determinístico: prévia = exportação)", () => {
    const at0 = (a: string) => textAnimState(T({ animIn: a, animOut: "none" }), 1);
    expect(at0("slide").dx).toBeLessThan(0);
    expect(at0("spin").rotate).not.toBe(0);
    expect(at0("blur").blur).toBeGreaterThan(0.3);
    expect(at0("expand").scaleX).toBeLessThan(0.5);
    expect(at0("contract").scale).toBeGreaterThan(1.5);
    expect(at0("reveal").reveal).toBe(0);
    expect(at0("typing").progress).toEqual({ unit: "char", p: 0, soft: false });
    expect(at0("words").progress?.unit).toBe("word");
    expect(at0("bounce").alpha).toBe(0);
    expect(textAnimState(T({ animIn: "typing" }), 1.25)).toEqual(textAnimState(T({ animIn: "typing" }), 1.25));
  });
  it("saída é o espelho da entrada (digitação apaga)", () => {
    const s = textAnimState(T({ animIn: "none", animOut: "typing" }), 3.75);
    expect(s.progress?.p).toBeCloseTo(0.5, 2);
  });
  it("contínuas: flutuar desloca, pulso escala; ausência não grava campo", () => {
    expect(textAnimState(T({ animLoop: "float", animIn: "none", animOut: "none" }), 1.6).dy).not.toBe(0);
    expect(textAnimState(T({ animLoop: "pulse", animIn: "none", animOut: "none" }), 1.55).scale).toBeGreaterThan(1);
    expect("animLoop" in T()).toBe(false);
    expect("animLoop" in T({ animLoop: "girar" })).toBe(false);
  });
  it("projeto antigo: fade/rise/pop com a mesma curva da V1", () => {
    const s = textAnimState(T({ animIn: "rise", animOut: "pop", animS: 0.5 }), 1.25);
    const e = 1 - Math.pow(0.5, 3);
    expect(s.alpha).toBeCloseTo(e, 3);
    expect(s.dy).toBeCloseTo((1 - e) * 0.04, 3);
  });
  it("corte progressivo: espaços não contam", () => {
    expect(progressiveCut("ab cd", "char", 0.5)).toMatchObject({ full: 2, frac: 0 });
    expect(progressiveCut("um dois três", "word", 0.5)).toMatchObject({ full: 1, frac: 0.5 });
  });
});

describe("Creative Library V2 — 20 estilos de legenda", () => {
  it("20 estilos com rótulo, fonte da biblioteca e estáveis na normalização", () => {
    expect(CAPTION_PRESET_IDS).toHaveLength(20);
    for (const id of CAPTION_PRESET_IDS) {
      const p = CAPTION_PRESETS[id];
      expect(CAPTION_PRESET_LABEL[id]).toBeTruthy();
      expect(STUDIO_FONT_IDS).toContain(p.font);
      expect(normalizeCaptionStyle(p)).toEqual(p);
    }
    expect(new Set(Object.values(CAPTION_PRESET_LABEL)).size).toBe(20);
  });
  it("os 5 originais não ganharam campos novos (projetos antigos desenham igual)", () => {
    for (const id of ["classic", "bold", "box", "karaoke", "minimal"] as const) {
      const keys = Object.keys(CAPTION_PRESETS[id]).sort();
      expect(keys).toEqual(["box", "color", "font", "highlight", "maxWidth", "maxWords", "preset", "size", "stroke", "uppercase", "weight", "wordHighlight", "y"].sort());
    }
  });
  it("campos opcionais inválidos são descartados ou limitados", () => {
    const s = normalizeCaptionStyle({ preset: "classic", strokeColor: "vermelho", strokeWidth: 9, boxOpacity: -1, anim: "explodir", reveal: "tudo", activeScale: 5 });
    expect(s.strokeColor).toBeUndefined();
    expect(s.strokeWidth).toBe(0.3);
    expect(s.boxOpacity).toBe(0.1);
    expect(s.anim).toBeUndefined();
    expect(s.reveal).toBeUndefined();
    expect(s.activeScale).toBe(1.3);
  });
  it("palavra por palavra: só as já faladas aparecem; animação recebe o início do bloco", () => {
    const cues: TimelineCue[] = [{ cueId: "c", mediaId: "m", clipId: "k", start: 0, end: 3, t: "um dois três", words: [{ w: "um", s: 0, e: 1 }, { w: "dois", s: 1, e: 2 }, { w: "três", s: 2, e: 3 }] }];
    const ch = captionAt(cues, 1.5, CAPTION_PRESETS.word_by_word)!;
    expect(ch.words.map((w) => w.shown)).toEqual([true, true, false]);
    expect(captionAt(cues, 1.5, CAPTION_PRESETS.creator)!.start).toBeGreaterThanOrEqual(0);
    expect(captionAt(cues, 1.5, CAPTION_PRESETS.classic)!.start).toBeUndefined();
  });
});


describe("Creative Library V2 — 15 transições", () => {
  const clip = (o: Record<string, unknown> = {}) => ({ inS: 0, outS: 4, ...o });
  const dur = (c: { inS: number; outS: number }) => c.outS - c.inS;
  it("15 tipos com rótulos distintos; normalização aceita todos e recusa desconhecidos", () => {
    expect(TRANSITION_KINDS).toHaveLength(15);
    expect(new Set(Object.values(TRANSITION_LABEL)).size).toBe(15);
    for (const k of TRANSITION_KINDS) expect(normalizeAdvanced({ transition: { kind: k, seconds: 0.8 } }).transition).toEqual({ kind: k, seconds: 0.8 });
    expect(normalizeAdvanced({ transition: { kind: "explosao" as never, seconds: 1 } }).transition).toBeUndefined();
    expect(normalizeAdvanced({ transition: { kind: "dissolve", seconds: 9 } }).transition?.seconds).toBe(2);
  });
  it("originais (preto/branco) seguem em transitionAt; as de imagem não aparecem lá", () => {
    const cl = [clip({ transition: { kind: "black", seconds: 1 } }), clip()];
    expect(transitionAt(cl, 0, 3.9, dur)?.color).toBe("black");
    expect(imageTransitionAt(cl, 1, 0.1, dur)).toBeNull();
    const im = [clip({ transition: { kind: "dissolve", seconds: 1 } }), clip()];
    expect(transitionAt(im, 0, 3.9, dur)).toBeNull();
    expect(transitionAt(im, 1, 0.1, dur)).toBeNull();
  });
  it("de imagem: ativa só no começo do clipe que entra, p de 0 a 1, limitada à metade do clipe", () => {
    const im = [clip({ transition: { kind: "wipe_h", seconds: 1 } }), clip()];
    expect(imageTransitionAt(im, 0, 3.99, dur)).toBeNull();
    expect(imageTransitionAt(im, 1, 0, dur)).toEqual({ kind: "wipe_h", p: 0 });
    expect(imageTransitionAt(im, 1, 0.5, dur)?.p).toBe(0.5);
    expect(imageTransitionAt(im, 1, 1, dur)).toBeNull();
    const short = [clip({ transition: { kind: "flash", seconds: 2 } }), clip({ outS: 1 })];
    expect(imageTransitionAt(short, 1, 0.25, dur)?.p).toBe(0.5);
    expect(TRANSITION_KINDS.filter(isImageTransition)).toHaveLength(13);
  });
  it("quadro congelado = último quadro exibido do clipe anterior (com velocidade)", () => {
    const im = [clip({ inS: 2, outS: 6, speed: 2, transition: { kind: "dissolve", seconds: 1 } }), clip()];
    const d = (c: { inS: number; outS: number; speed?: number }) => (c.outS - c.inS) / (c.speed ?? 1);
    expect(heldSourceS(im, 1, d, 30)).toBeCloseTo(2 + (2 - 1 / 30) * 2, 3);
    expect(heldSourceS(im, 0, d, 30)).toBeNull();
  });
});

describe("Creative Library V2 — efeitos sonoros e biblioteca de músicas", () => {
  it("20 efeitos originais com rótulo único; projeto antigo não ganha campo", () => {
    expect(SFX_CATALOG).toHaveLength(20);
    expect(new Set(SFX_CATALOG.map((s) => s.label)).size).toBe(20);
    expect("sfx" in normalizeStudio({ version: 1, clips: [], music: null })).toBe(false);
  });
  it("normalização: id/efeito inválidos fora, limites, ordem por tempo, no máximo 40", () => {
    const l = normalizeSfxList([
      { id: "b", sfxId: "pop", atS: 5, volume: 9 },
      { id: "a", sfxId: "whoosh", atS: -2, volume: 0.5 },
      { id: "x", sfxId: "musica-famosa", atS: 1 },
      { id: "a", sfxId: "pop", atS: 1 },
    ]);
    expect(l).toEqual([{ id: "a", sfxId: "whoosh", atS: 0, volume: 0.5 }, { id: "b", sfxId: "pop", atS: 5, volume: 2 }]);
    expect(normalizeSfxList(Array.from({ length: 60 }, (_, i) => ({ id: `s${i}`, sfxId: "click", atS: i })))).toHaveLength(40);
  });
  it("editar, silenciar e remover; silenciado não toca", () => {
    let l = addSfx([], { id: "a", sfxId: "bell", atS: 2, volume: 1 });
    l = updateSfx(l, "a", { atS: 3, muted: true });
    expect(l[0]).toMatchObject({ atS: 3, muted: true });
    expect(audibleSfx(l, 10)).toHaveLength(0);
    expect(removeSfx(l, "a")).toEqual([]);
  });
  it("catálogo de músicas vazio; validação recusa faixa sem direitos comprovados ou externa", () => {
    expect(MUSIC_CATALOG).toHaveLength(0);
    const ok = { id: "faixa-1", title: "Faixa", category: "lofi", durationS: 60, url: "/music/faixa-1.m4a", license: "original", rightsHolder: "Zellon AI", proofRef: "termo-001" };
    const r = validateCatalog([ok, { ...ok, id: "sem-prova", proofRef: "" }, { ...ok, id: "externa", url: "https://exemplo.com/a.mp3" }, { ...ok, id: "sem-licenca", license: "desconhecida" }]);
    expect(r.tracks.map((t) => t.id)).toEqual(["faixa-1"]);
    expect(r.rejected.map((x) => x.id)).toEqual(["sem-prova", "externa", "sem-licenca"]);
  });
});

describe("V3 — clipe que sai em movimento durante a transição", () => {
  const dur = (c: { inS: number; outS: number }) => c.outS - c.inS;
  const A = { id: "a", mediaId: "m", inS: 1, outS: 2.5, sourceDurationS: 4 };
  const B = { id: "b", mediaId: "n", inS: 0, outS: 2 };
  it("segue o original depois do corte, quadro a quadro", () => {
    expect(outgoingSourceS([A, B], 1, 0, dur, 30)).toBeCloseTo(2.5, 6);
    expect(outgoingSourceS([A, B], 1, 0.5, dur, 30)).toBeCloseTo(3.0, 6);
  });
  it("sem sobra, fica no último quadro do arquivo (regra explícita)", () => {
    expect(outgoingSourceS([A, B], 1, 5, dur, 30)).toBeCloseTo(4 - 1 / 30, 6);
    expect(transitionHandle(A, 1)).toEqual({ availableS: 1.5, frozenS: 0 });
    expect(transitionHandle({ ...A, outS: 3.6 }, 1)).toEqual({ availableS: 0.4, frozenS: 0.6 });
  });
  it("respeita a velocidade do clipe que sai", () => {
    const fast = { ...A, speed: 2 };
    expect(outgoingSourceS([fast, B], 1, 0.25, () => 0.75, 30)).toBeCloseTo(3.0, 6);
    expect(transitionHandle(fast, 1).availableS).toBeCloseTo(0.75, 3);
  });
  it("primeiro clipe não tem clipe anterior", () => {
    expect(outgoingSourceS([A, B], 0, 0, dur, 30)).toBeNull();
  });
});
