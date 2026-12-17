import { describe, expect, it } from "vitest";
import {
  CLIP_SCORE_DISCLAIMER,
  CLIP_TARGETS,
  adjustCandidate,
  buildClipsPrompt,
  findClipCandidates,
  mergeWithFallback,
  parseClipsResponse,
  snapToWords,
  type ClipCandidate,
  type ClipWord,
} from "./clips";
import type { TranscriptSegment } from "./transcript";

const SENTENCES = [
  "Você sabe qual é o maior erro de quem começa a investir?",
  "A maioria das pessoas coloca dinheiro sem nenhum planejamento financeiro.",
  "Então elas perdem tudo nos primeiros meses de mercado.",
  "Mas existe uma estratégia simples com três passos claros.",
  "Primeiro, defina uma reserva de emergência equivalente a seis meses.",
  "Segundo, diversifique a carteira entre renda fixa e ações.",
  "e aí isso acaba sendo meio que uma coisa assim",
  "Terceiro, revise os investimentos a cada trimestre com calma.",
];

/** Transcrição sintética: segmentos de 3 s, contíguos, com frases completas. */
function makeSegs(count: number, dur = 3, gap = 0): TranscriptSegment[] {
  const out: TranscriptSegment[] = [];
  let t = 0;
  for (let k = 0; k < count; k++) {
    out.push({ s: t, e: t + dur, t: SENTENCES[k % SENTENCES.length]! });
    t += dur + gap;
  }
  return out;
}
const endOf = (segs: TranscriptSegment[]) => segs[segs.length - 1]!.e;

const overlapRatio = (a: ClipCandidate, b: ClipCandidate) => {
  const ov = Math.min(a.endS, b.endS) - Math.max(a.startS, b.startS);
  return ov <= 0 ? 0 : ov / Math.min(a.durationS, b.durationS);
};

describe("findClipCandidates", () => {
  it("transcrição vazia → []", () => {
    expect(findClipCandidates([], { mediaDurationS: 100, target: 30 })).toEqual([]);
  });

  it("mídia mais curta que o alvo → no máximo um clipe cobrindo o disponível", () => {
    const segs = makeSegs(4); // 12 s
    const r = findClipCandidates(segs, { mediaDurationS: 12, target: 30 });
    expect(r).toHaveLength(1);
    expect(r[0]!.startS).toBe(0);
    expect(r[0]!.endS).toBe(12);
  });

  it("mídia curta com menos de 5 s → []", () => {
    const segs = makeSegs(1); // 3 s
    expect(findClipCandidates(segs, { mediaDurationS: 3, target: 15 })).toEqual([]);
  });

  for (const target of CLIP_TARGETS) {
    it(`durações respeitam os limites do alvo ${target}s`, () => {
      const segs = makeSegs(200);
      const r = findClipCandidates(segs, { mediaDurationS: endOf(segs), target });
      expect(r.length).toBeGreaterThan(0);
      for (const c of r) {
        expect(c.durationS).toBeGreaterThanOrEqual(Math.max(5, target * 0.7) - 1e-6);
        expect(c.durationS).toBeLessThanOrEqual(Math.min(90, target * 1.25) + 1e-6);
        expect(c.score).toBe(Math.round(c.score));
        expect(c.score).toBeGreaterThanOrEqual(0);
        expect(c.score).toBeLessThanOrEqual(100);
        for (const v of Object.values(c.signals)) expect(v >= 0 && v <= 1).toBe(true);
      }
    });
  }

  it("limites sempre em início/fim de segmento (nunca no meio da frase)", () => {
    const segs = makeSegs(120);
    const starts = new Set(segs.map((s) => s.s));
    const ends = new Set(segs.map((s) => s.e));
    for (const c of findClipCandidates(segs, { mediaDurationS: endOf(segs), target: 30 })) {
      expect(starts.has(c.startS)).toBe(true);
      expect(ends.has(c.endS)).toBe(true);
      expect(c.source).toBe("heuristic");
      expect(c.title.length).toBeLessThanOrEqual(60);
      expect(c.reason.length).toBeLessThanOrEqual(240);
      expect(c.text.length).toBeLessThanOrEqual(600);
    }
  });

  it("prefere terminar em fim de frase", () => {
    const segs: TranscriptSegment[] = [];
    for (let k = 0; k < 60; k++) segs.push({ s: k * 3, e: k * 3 + 3, t: k % 2 ? "Isso fecha a ideia principal." : "Começa aqui uma explicação longa," });
    for (const c of findClipCandidates(segs, { mediaDurationS: 180, target: 15 })) expect(c.signals.ending).toBe(1);
  });

  it("é determinística", () => {
    const segs = makeSegs(150);
    const a = findClipCandidates(segs, { mediaDurationS: endOf(segs), target: 45 });
    const b = findClipCandidates(segs, { mediaDurationS: endOf(segs), target: 45 });
    expect(a).toEqual(b);
  });

  it("sem sobreposição relevante, respeita max e ordena por score desc", () => {
    const segs = makeSegs(300);
    const r = findClipCandidates(segs, { mediaDurationS: endOf(segs), target: 15, max: 12 });
    expect(r.length).toBeLessThanOrEqual(12);
    for (let a = 0; a < r.length; a++) for (let b = a + 1; b < r.length; b++) expect(overlapRatio(r[a]!, r[b]!)).toBeLessThanOrEqual(0.2);
    for (let k = 1; k < r.length; k++) {
      const p = r[k - 1]!;
      const c = r[k]!;
      expect(p.score > c.score || (p.score === c.score && p.startS <= c.startS)).toBe(true);
    }
  });

  it("max é limitado a 20 e padrão 8", () => {
    const segs = makeSegs(1000);
    expect(findClipCandidates(segs, { mediaDurationS: endOf(segs), target: 15 }).length).toBe(8);
    expect(findClipCandidates(segs, { mediaDurationS: endOf(segs), target: 15, max: 500 }).length).toBe(20);
  });

  it("score reage: pergunta no início > conectivo no início", () => {
    const base = (first: string): TranscriptSegment[] => [
      { s: 0, e: 3, t: first },
      { s: 3, e: 6, t: "A estratégia tem três passos claros e objetivos." },
      { s: 6, e: 9, t: "Defina uma reserva de emergência primeiro." },
      { s: 9, e: 12, t: "Depois diversifique entre renda fixa e ações." },
      { s: 12, e: 15, t: "Revise tudo a cada trimestre com calma." },
    ];
    const q = findClipCandidates(base("Você sabe por que perde dinheiro?"), { mediaDurationS: 15, target: 15 })[0]!;
    const c = findClipCandidates(base("e aí isso acaba sendo assim meio"), { mediaDurationS: 15, target: 15 })[0]!;
    expect(q.signals.hook).toBeGreaterThan(c.signals.hook);
    expect(q.signals.clarity).toBeGreaterThan(c.signals.clarity);
    expect(q.score).toBeGreaterThan(c.score);
    expect(q.reason).toMatch(/pergunta/);
  });

  it("penaliza silêncios internos longos", () => {
    const tight = makeSegs(5, 3, 0);
    const gappy = makeSegs(5, 3, 2.5);
    const a = findClipCandidates(tight, { mediaDurationS: endOf(tight), target: 15 })[0]!;
    const b = findClipCandidates(gappy, { mediaDurationS: endOf(gappy), target: 15 })[0]!;
    expect(a.signals.silence).toBe(1);
    expect(b.signals.silence).toBeLessThan(a.signals.silence);
  });

  it("título: primeira frase, ≤ 60 caracteres com reticências quando corta", () => {
    const segs: TranscriptSegment[] = [
      { s: 0, e: 8, t: "Esta é uma frase muito longa que certamente passa de sessenta caracteres no total. Outra." },
      { s: 8, e: 16, t: "Mais um pouco de conteúdo para fechar a ideia." },
    ];
    const c = findClipCandidates(segs, { mediaDurationS: 16, target: 15 })[0]!;
    expect(c.title.length).toBeLessThanOrEqual(60);
    expect(c.title.endsWith("…")).toBe(true);
    expect(c.title).not.toMatch(/ …$/);
  });

  it("usa palavras para encaixar os limites quando houver", () => {
    const segs = makeSegs(10);
    const words: ClipWord[] = [];
    for (let t = 0; t < 30; t += 0.5) words.push({ s: t + 0.1, e: t + 0.4, w: "x" });
    const c = findClipCandidates(segs, { mediaDurationS: 30, target: 15, words })[0]!;
    // início recua até 0.08 s antes da palavra, mas não antes do fim da palavra anterior
    expect(words.some((w) => Math.abs(c.startS - Math.max(w.s - 0.08, 0)) < 1e-6)).toBe(true);
  });

  it("5000 segmentos: completa e devolve ≤ max", () => {
    const segs = makeSegs(5000, 2.2, 0.1);
    for (const target of CLIP_TARGETS) {
      const r = findClipCandidates(segs, { mediaDurationS: endOf(segs), target, max: 20 });
      expect(r.length).toBeLessThanOrEqual(20);
      expect(r.length).toBeGreaterThan(0);
    }
  });
});

describe("snapToWords", () => {
  const words: ClipWord[] = [
    { s: 0.0, e: 0.4, w: "a" },
    { s: 0.5, e: 0.9, w: "b" },
    { s: 1.0, e: 1.5, w: "c" },
    { s: 1.55, e: 2.0, w: "d" },
    { s: 3.0, e: 3.4, w: "e" },
  ];
  it("sem palavras devolve o intervalo (limitado à mídia)", () => {
    expect(snapToWords(1, 5)).toEqual({ startS: 1, endS: 5 });
    expect(snapToWords(-1, 50, [], 10)).toEqual({ startS: 0, endS: 10 });
  });
  it("não corta palavras e aplica folga limitada pelos vizinhos", () => {
    // 0.7 cai no meio de "b": começa em "c" (1.0) − 0.08, mas não antes do fim de "b" (0.9) → 0.92
    // 1.8 cai no meio de "d": termina em "c" (1.5) + 0.15, mas não depois do início de "d" (1.55) → 1.55
    expect(snapToWords(0.7, 1.8, words)).toEqual({ startS: 0.92, endS: 1.55 });
  });
  it("folga completa quando há espaço, limitada à mídia", () => {
    expect(snapToWords(1.6, 3.5, words, 3.45)).toEqual({ startS: 1.5, endS: 3.45 });
  });
});

describe("buildClipsPrompt", () => {
  it("linhas compactas, JSON e aviso de que score não é previsão de viralização", () => {
    const p = buildClipsPrompt(makeSegs(3), { target: 30, max: 5, language: "en" });
    expect(p.user).toContain("[0.0-3.0] Você sabe");
    expect(p.system).toContain('{"clips":[{"start":number');
    expect(p.system).toMatch(/NÃO é uma previsão de visualizações ou viralização/);
    expect(p.system).toContain("inglês");
    expect(p.user).toContain("entre 21 e 38 s");
  });
  it("trunca no orçamento mantendo a ordem e avisa", () => {
    const p = buildClipsPrompt(makeSegs(2000), { target: 30, max: 5, language: "pt" });
    expect(p.user.length).toBeLessThan(26_000);
    expect(p.user).toMatch(/transcrição truncada: \d+ trechos/);
    expect(p.user.indexOf("[0.0-3.0]")).toBeLessThan(p.user.indexOf("[3.0-6.0]"));
  });
  it("disclaimer exportado não promete viralização", () => {
    expect(CLIP_SCORE_DISCLAIMER).toMatch(/Não é uma previsão/);
  });
});

describe("parseClipsResponse", () => {
  const segs = makeSegs(40); // 120 s
  const opts = { mediaDurationS: 120, target: 30 as const, max: 8 };

  it("aceita JSON com cercas ```json e recalcula sinais", () => {
    const raw = '```json\n{"clips":[{"start":0,"end":30,"title":"Erro comum","reason":"Boa pergunta","score":88}]}\n```';
    const r = parseClipsResponse(raw, segs, opts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.candidates).toHaveLength(1);
    const c = r.candidates[0]!;
    expect(c).toMatchObject({ startS: 0, endS: 30, title: "Erro comum", reason: "Boa pergunta", score: 88, source: "ai" });
    expect(c.signals.hook).toBeGreaterThan(0.5);
  });

  it("aceita objeto já parseado", () => {
    const r = parseClipsResponse({ clips: [{ start: 3, end: 30, title: "t", reason: "r", score: 50 }] }, segs, opts);
    expect(r.ok && r.candidates.length).toBe(1);
  });

  it("JSON inválido e vazio", () => {
    expect(parseClipsResponse("não é json", segs, opts)).toEqual({ ok: false, code: "invalid_json" });
    expect(parseClipsResponse('{"foo":1}', segs, opts)).toEqual({ ok: false, code: "invalid_json" });
    expect(parseClipsResponse("", segs, opts)).toEqual({ ok: false, code: "empty" });
    expect(parseClipsResponse('{"clips":[]}', segs, opts)).toEqual({ ok: false, code: "empty" });
  });

  it("descarta tempos negativos, NaN, fora da mídia e não numéricos", () => {
    const r = parseClipsResponse(
      {
        clips: [
          { start: -50, end: -20, title: "a", score: 10 },
          { start: "x", end: 30 },
          { start: 500, end: 540 },
          { start: null, end: 30 },
          { start: 0, end: 30, title: "ok", score: 40 },
        ],
      },
      segs,
      opts,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.candidates.map((c) => c.startS)).toEqual([0]);
    expect(r.dropped).toBe(4);
  });

  it("encaixa tempos alucinados próximos e descarta os distantes", () => {
    const gappy: TranscriptSegment[] = [
      { s: 0, e: 6, t: "Primeira frase completa aqui." },
      { s: 6, e: 12, t: "Segunda frase completa aqui." },
      { s: 12, e: 18, t: "Terceira frase completa aqui." },
      { s: 30, e: 36, t: "Quarta frase depois de pausa." },
      { s: 36, e: 42, t: "Quinta frase final." },
    ];
    const r = parseClipsResponse(
      { clips: [{ start: 1.2, end: 17.5, score: 70 }, { start: 22, end: 42, score: 60 }] },
      gappy,
      { mediaDurationS: 42, target: 15, max: 8 },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.candidates).toHaveLength(1);
    expect(r.candidates[0]).toMatchObject({ startS: 0, endS: 18 });
    expect(r.dropped).toBe(1);
  });

  it("descarta duração fora dos limites do alvo", () => {
    const r = parseClipsResponse({ clips: [{ start: 0, end: 6, score: 90 }, { start: 0, end: 90, score: 90 }] }, segs, opts);
    expect(r.ok && r.candidates.length).toBe(0);
  });

  it("resolve sobreposição mantendo o maior score", () => {
    const r = parseClipsResponse(
      { clips: [{ start: 0, end: 30, score: 40 }, { start: 6, end: 33, score: 90 }, { start: 60, end: 90, score: 50 }] },
      segs,
      opts,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.candidates.map((c) => [c.startS, c.score])).toEqual([[6, 90], [60, 50]]);
    expect(r.dropped).toBe(1);
  });

  it("limita score a 0..100 inteiro e higieniza título/motivo", () => {
    const r = parseClipsResponse(
      {
        clips: [
          { start: 0, end: 30, score: 150.7, title: "Oi\u0000\u0007 mundo   " + "x".repeat(200), reason: "r".repeat(500) },
          { start: 60, end: 90, score: -20, title: 42 },
        ],
      },
      segs,
      opts,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const [a, b] = r.candidates;
    expect(a!.score).toBe(100);
    expect(a!.title).not.toMatch(/[\u0000-\u001f]/);
    expect(a!.title.length).toBeLessThanOrEqual(80);
    expect(a!.reason.length).toBeLessThanOrEqual(240);
    expect(b!.score).toBe(0);
    expect(b!.title.length).toBeGreaterThan(0); // título inválido → título gerado
  });

  it("limita ao max", () => {
    const clips = Array.from({ length: 4 }, (_, k) => ({ start: k * 30, end: k * 30 + 30, score: 50 + k }));
    const r = parseClipsResponse({ clips }, segs, { ...opts, max: 2 });
    expect(r.ok && r.candidates.map((c) => c.score)).toEqual([53, 52]);
  });
});

describe("mergeWithFallback", () => {
  const segs = makeSegs(100);
  const heuristic = findClipCandidates(segs, { mediaDurationS: endOf(segs), target: 30, max: 8 });

  it("completa com heurística sem sobreposição quando a IA traz pouco", () => {
    const parsed = parseClipsResponse({ clips: [{ start: 0, end: 30, score: 99 }] }, segs, { mediaDurationS: endOf(segs), target: 30, max: 8 });
    if (!parsed.ok) throw new Error("parse");
    const m = mergeWithFallback(parsed.candidates, heuristic, 8);
    expect(m.length).toBeGreaterThan(1);
    expect(m.length).toBeLessThanOrEqual(8);
    expect(m.filter((c) => c.source === "ai")).toHaveLength(1);
    for (let a = 0; a < m.length; a++) for (let b = a + 1; b < m.length; b++) expect(overlapRatio(m[a]!, m[b]!)).toBeLessThanOrEqual(0.2);
  });

  it("mantém só a IA quando ela traz ≥ max/2", () => {
    const ai = heuristic.slice(0, 4).map((c) => ({ ...c, source: "ai" as const }));
    const m = mergeWithFallback(ai, heuristic, 8);
    expect(m.every((c) => c.source === "ai")).toBe(true);
  });

  it("IA vazia → heurística", () => {
    expect(mergeWithFallback([], heuristic, 3)).toEqual(heuristic.slice(0, 3));
  });
});

describe("adjustCandidate", () => {
  const segs = makeSegs(40);
  const base = findClipCandidates(segs, { mediaDurationS: 120, target: 30 })[0]!;

  it("encaixa os novos tempos nos segmentos e recalcula score/sinais", () => {
    const c = adjustCandidate(base, { startS: 10.4, endS: 31.2 }, segs, 120);
    expect(c.startS).toBe(9);
    expect(c.endS).toBe(30);
    expect(c.durationS).toBe(21);
    expect(c.id).toBe(base.id);
    expect(c.signals.clarity).toBeGreaterThanOrEqual(0);
  });

  it("respeita duração mínima e limites da mídia", () => {
    const c = adjustCandidate(base, { startS: 118, endS: 119 }, segs, 120);
    expect(c.durationS).toBeGreaterThanOrEqual(5);
    expect(c.endS).toBeLessThanOrEqual(120);
    const d = adjustCandidate(base, { startS: -10, endS: 999 }, segs, 120);
    expect(d.startS).toBe(0);
    expect(d.durationS).toBeLessThanOrEqual(90);
  });

  it("atualiza título higienizado", () => {
    const c = adjustCandidate(base, { title: "  Novo\u0000 título  " }, segs, 120);
    expect(c.title).toBe("Novo título");
  });
});
