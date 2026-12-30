import { describe, expect, it } from "vitest";
import { applySilenceRemoval, planSilenceRemoval } from "./silence";
import { makeClip, normalizeStudio, totalDuration, clipStarts } from "./timeline";
import { captionsOnTimeline, normalizeCaptions } from "./captions";
import type { TranscriptWord } from "./transcript";

// Fim/início de frase medidos na homologação (vídeo sintético V4, 41,26 s), com as pausas reais do roteiro.
const W: TranscriptWord[] = [
  [0.82, 3.76, "Este…ZELON."], [3.76, 6.56, "Vamos…palavra."], [8.1, 11.42, "Depois…continua."], [11.42, 14.44, "Uma…ficar."],
  [16.92, 19.42, "Agora…maior."], [19.42, 22.46, "O…silêncio."], [23.56, 26.86, "Legendas…som."], [30.0, 33.4, "Esta…vídeo."],
  [33.7, 36.4, "Siga…curtos."], [37.3, 39.16, "Fim…sintético."], [39.26, 40.98, "sem…reais."],
].map(([s, e, w]) => ({ s: s as number, e: e as number, w: w as string }));
const R = { inS: 0, outS: 41.26 };
// Pausas reais do roteiro (fim da frase → início da próxima): nenhuma remoção pode tocar fala real.
const SPEECH = [[0.8, 3.67], [3.97, 6.53], [8.13, 11.22], [11.72, 14.38], [16.98, 19.02], [19.82, 22.39], [23.59, 26.81], [30.01, 33.34], [33.73, 36.34], [37.34, 40.66]];

describe("V4 2.3 — silêncios pelas lacunas entre palavras", () => {
  it("modos em ordem crescente de corte e nenhum corte sobre fala real (roteiro conhecido)", () => {
    const s = planSilenceRemoval(W, R, "suave");
    const e = planSilenceRemoval(W, R, "equilibrado");
    const d = planSilenceRemoval(W, R, "dinamico");
    expect(s.removedS).toBeLessThan(e.removedS);
    expect(e.removedS).toBeLessThanOrEqual(d.removedS);
    for (const p of [s, e, d]) for (const r of p.removals) for (const [a, b] of SPEECH) expect(r.to <= a! || r.from >= b!).toBe(true);
  });
  it("preserva a pausa natural: margem de cada lado do corte", () => {
    const e = planSilenceRemoval(W, R, "equilibrado");
    const big = e.removals.find((r) => r.from > 26 && r.to < 30)!; // silêncio de 3,2 s
    expect(big.from).toBeCloseTo(26.86 + 0.25, 2);
    expect(big.to).toBeCloseTo(30 - 0.25, 2);
  });
  it("personalizado respeita os limites e não estima sem palavras", () => {
    const p = planSilenceRemoval(W, R, "personalizado", { minGapS: 3, keepS: 0.1 });
    expect(p.removals).toHaveLength(1);
    expect(planSilenceRemoval([], R, "dinamico").removals).toEqual([]);
  });
  it("aplicar: clipe vira N clipes, duração cai exatamente o removido, textos/SFX/música reposicionados, legenda acompanha", () => {
    const base = normalizeStudio({ version: 1, clips: [makeClip("c", "m", 41.26)], music: { mediaId: "mu", name: null, sourceDurationS: 60, inS: 0, outS: 60, startAtS: 31, volume: 0.5, fadeInS: 0, fadeOutS: 0 } });
    const cfg = { ...base, texts: [{ id: "t", text: "Oi", startS: 30.2, endS: 32, x: 0.5, y: 0.2 } as never], sfx: [{ id: "s", sfxId: "pop" as never, atS: 30.5, volume: 1 }] };
    const plan = planSilenceRemoval(W, R, "equilibrado");
    let n = 0;
    const { cfg: out, removedS } = applySilenceRemoval(cfg, "c", plan.removals, () => `n${n++}`);
    expect(removedS).toBeCloseTo(plan.removedS, 2);
    expect(totalDuration(out)).toBeCloseTo(41.26 - plan.removedS, 2);
    expect(out.clips.length).toBe(plan.removals.length + 1 - (plan.removals[0]!.from === 0 ? 1 : 0) - (plan.removals.at(-1)!.to === 41.26 ? 1 : 0));
    const shiftBefore30 = plan.removals.filter((r) => r.to <= 30.2).reduce((a, r) => a + r.to - r.from, 0);
    expect(out.texts![0]!.startS).toBeCloseTo(30.2 - shiftBefore30, 2);
    expect(out.sfx![0]!.atS).toBeCloseTo(30.5 - shiftBefore30, 2);
    expect(out.music!.startAtS).toBeCloseTo(31 - shiftBefore30, 2);
    // legenda em tempo da origem: a frase das 30,0 s cai no início do clipe correspondente
    const caps = normalizeCaptions({ version: 1, style: { preset: "classic" }, tracks: { m: { language: "pt", source: "transcript", cues: [{ id: "x", s: 30, e: 33.4, t: "Esta frase vem depois do maior silêncio do vídeo." }] } } });
    const tl = captionsOnTimeline(out, caps);
    expect(tl[0]!.start).toBeCloseTo(30 - shiftBefore30, 1);
    expect(clipStarts(out).length).toBe(out.clips.length);
  });
  it("sem efeito em quadro congelado ou sem remoções (nada muda, nada a desfazer)", () => {
    const cfg = normalizeStudio({ version: 1, clips: [makeClip("c", "m", 10)], music: null });
    expect(applySilenceRemoval(cfg, "c", [], () => "x").cfg).toBe(cfg);
    expect(applySilenceRemoval(cfg, "zz", [{ from: 1, to: 2 }], () => "x").cfg).toBe(cfg);
  });
});

describe("V4.1 — confirmação pelo áudio", () => {
  // Caso real da homologação: a transcrição antiga perdeu a palavra "som." (26,34–26,81); só por palavras, a lacuna
  // 26,34→30,0 parecia silêncio e o corte pegava fala. O áudio mostra som até 26,85.
  const ws: TranscriptWord[] = [{ s: 25.44, e: 26.04, w: "assiste" }, { s: 26.04, e: 26.34, w: "sem" }, { s: 30, e: 30.26, w: "Esta" }];
  const silence = [{ from: 26.85, to: 29.95 }];
  it("só palavras corta sobre a fala perdida; com áudio, o corte começa depois do som", () => {
    const only = planSilenceRemoval(ws, { inS: 25.4, outS: 30.3 }, "equilibrado");
    expect(only.removals[0]!.from).toBeLessThan(26.81);
    const audio = planSilenceRemoval(ws, { inS: 25.4, outS: 30.3 }, "equilibrado", undefined, silence);
    expect(audio.removals).toEqual([{ from: 27.1, to: 29.7 }]);
  });
  it("palavra contígua (o provedor engoliu a pausa): o áudio recupera a pausa", () => {
    const glued: TranscriptWord[] = [{ s: 18.56, e: 19.42, w: "maior." }, { s: 19.42, e: 19.92, w: "O" }];
    expect(planSilenceRemoval(glued, { inS: 18.5, outS: 20 }, "dinamico").removals).toEqual([]);
    const p = planSilenceRemoval(glued, { inS: 18.5, outS: 20 }, "dinamico", undefined, [{ from: 19.05, to: 19.8 }]);
    expect(p.removals).toEqual([{ from: 19.2, to: 19.62 }]); // fala real recomeça em 19,825
  });
  it("som contínuo (música/palavra não reconhecida) sem silêncio medido: não corta", () => {
    expect(planSilenceRemoval(ws, { inS: 25.4, outS: 30.3 }, "dinamico", undefined, []).removals).toEqual([]);
  });
});
