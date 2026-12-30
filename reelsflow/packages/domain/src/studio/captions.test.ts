import { describe, expect, it } from "vitest";
import {
  CAPTION_PRESETS,
  CAPTION_PRESET_IDS,
  CAPTION_PRESET_LABEL,
  MAX_CAPTION_CUES,
  MAX_CAPTION_TRACKS,
  MAX_CAPTIONS_BYTES,
  MAX_CUE_CHARS,
  MIN_CUE_S,
  captionAt,
  captionsByteSize,
  captionsOnTimeline,
  captionsToSrt,
  layoutCaption,
  mergeCues,
  normalizeCaptions,
  parseSrt,
  removeCue,
  removeTrack,
  segmentsToCues,
  setCaptionStyle,
  setTrack,
  shiftTrack,
  splitCue,
  timelineToSource,
  updateCue,
  type CaptionCue,
  type CaptionStyle,
  type CaptionWord,
  type StudioCaptions,
  type TimelineCue,
} from "./captions";
import { duplicateClip, makeClip, moveClip, splitAt, trimClip, type StudioConfig } from "./timeline";

// Medidor determinístico: 0,5 × tamanho da fonte por caractere.
const measure = (s: string, font: string) => s.length * 0.5 * Number(/(\d+(?:\.\d+)?)px/.exec(font)![1]);

/** Palavras com 0,5 s cada, sem pausa, a partir de `from`. */
const wordsFrom = (text: string, from: number, each = 0.5): CaptionWord[] => text.split(" ").map((w, i) => ({ w, s: from + i * each, e: from + (i + 1) * each }));
const cue = (id: string, s: number, e: number, t: string, words?: CaptionWord[]): CaptionCue => ({ id, s, e, t, ...(words ? { words } : {}) });
const caps = (cues: CaptionCue[], mediaId = "m1"): StudioCaptions => normalizeCaptions({ style: { preset: "classic" }, tracks: { [mediaId]: { language: "pt", source: "transcript", cues } } });
const cfgOf = (...clips: { id: string; mediaId?: string; inS: number; outS: number }[]): StudioConfig => ({
  version: 1,
  music: null,
  clips: clips.map((c) => ({ ...makeClip(c.id, c.mediaId ?? "m1", 60), inS: c.inS, outS: c.outS })),
});
const style = (p: Partial<CaptionStyle> = {}): CaptionStyle => ({ ...CAPTION_PRESETS.classic, ...p });

describe("legendas — normalização", () => {
  it("lixo vira legendas vazias com o estilo padrão; nunca lança", () => {
    for (const raw of [null, undefined, 42, "x", [], { tracks: 5 }, { style: "x", tracks: [] }]) {
      const c = normalizeCaptions(raw);
      expect(c).toEqual({ version: 1, style: CAPTION_PRESETS.classic, tracks: {} });
    }
    const evil = { get tracks() { throw new Error("boom"); } };
    expect(normalizeCaptions(evil).tracks).toEqual({});
  });

  it("presets completos com rótulo em pt-BR", () => {
    expect(CAPTION_PRESET_IDS).toEqual(expect.arrayContaining(["classic", "bold", "box", "karaoke", "minimal"]));
    expect(CAPTION_PRESET_IDS).toHaveLength(20);
    for (const id of CAPTION_PRESET_IDS) {
      expect(normalizeCaptions({ style: CAPTION_PRESETS[id] }).style).toEqual(CAPTION_PRESETS[id]);
      expect(CAPTION_PRESET_LABEL[id]).toBeTruthy();
    }
    expect(CAPTION_PRESET_LABEL.karaoke).toBe("Palavra destacada (karaokê)");
  });

  it("estilo: valores fora de faixa limitados; inválidos caem no padrão do preset", () => {
    const s = normalizeCaptions({ style: { preset: "karaoke", size: 9, y: -1, maxWidth: 0.1, color: "red", highlight: "#ABCDEF", stroke: "sim", maxWords: 99, font: "comic", weight: 900 } }).style;
    expect(s).toMatchObject({ preset: "karaoke", size: 0.15, y: 0, maxWidth: 0.3, color: "#ffffff", highlight: "#abcdef", stroke: true, maxWords: 12, font: "anton", weight: 400 });
    expect(normalizeCaptions({ style: { preset: "nope" } }).style.preset).toBe("classic");
    expect(normalizeCaptions({ style: { maxWords: 0.2 } }).style.maxWords).toBe(1);
  });

  it("trechos: ordena, remove vazios/curtos/sem id, limpa controles e emoji, limita caracteres", () => {
    const c = caps([
      cue("b", 5, 6, "segundo"),
      cue("a", 1, 2, "  pri\u0007meiro\n  linha 🔥 "),
      cue("c", 7, 7.1, "curto"),
      cue("d", 8, 9, "   "),
      { s: 10, e: 11, t: "sem id" } as CaptionCue,
      cue("e", 12, 14, "x".repeat(500)),
      cue("f", Number.NaN, 3, "nan"),
    ]);
    const cues = c.tracks.m1!.cues;
    expect(cues.map((x) => x.id)).toEqual(["a", "b", "e"]);
    expect(cues[0]!.t).toBe("primeiro linha");
    expect(cues[2]!.t).toHaveLength(MAX_CUE_CHARS);
  });

  it("sobreposição: o anterior termina onde o seguinte começa; ids repetidos descartados", () => {
    const cues = caps([cue("a", 0, 3, "um"), cue("b", 2, 4, "dois"), cue("b", 5, 6, "dup"), cue("c", 2.05, 5, "tres")]).tracks.m1!.cues;
    expect(cues.map((x) => [x.id, x.s, x.e])).toEqual([
      ["a", 0, 2],
      ["b", 2, 4],
      ["c", 4, 5],
    ]);
  });

  it("palavras: limitadas ao trecho, monotônicas; inválidas ignoradas", () => {
    const c = caps([cue("a", 1, 3, "a b c", [{ w: "a", s: 0, e: 1.5 }, { w: "c", s: 2.5, e: 9 }, { w: "b", s: 1.2, e: 2 }, { w: 3 as unknown as string, s: 1, e: 2 }])]);
    expect(c.tracks.m1!.cues[0]!.words).toEqual([
      { w: "a", s: 1, e: 1.5 },
      { w: "b", s: 1.5, e: 2 },
      { w: "c", s: 2.5, e: 3 },
    ]);
  });

  it("limites: trilhas, total de trechos, mediaId perigoso, idioma/fonte inválidos", () => {
    const tracks: Record<string, unknown> = {};
    for (let i = 0; i < MAX_CAPTION_TRACKS + 5; i++) tracks[`m${i}`] = { cues: Array.from({ length: 100 }, (_, k) => cue(`c${k}`, k, k + 0.5, "oi")) };
    const c = normalizeCaptions({ tracks });
    expect(Object.keys(c.tracks)).toHaveLength(MAX_CAPTION_TRACKS);
    expect(Object.values(c.tracks).reduce((a, t) => a + t.cues.length, 0)).toBe(MAX_CAPTION_CUES);
    expect(c.tracks.m0!.language).toBe("pt");
    expect(c.tracks.m0!.source).toBe("manual");
    const p = normalizeCaptions(JSON.parse('{"tracks":{"__proto__":{"cues":[]},"ok":{"language":"es","source":"srt","cues":[]}}}'));
    expect(Object.keys(p.tracks)).toEqual(["ok"]);
    expect(p.tracks.ok).toMatchObject({ language: "es", source: "srt" });
  });

  it("tamanho: JSON acima de MAX_CAPTIONS_BYTES é truncado", () => {
    const tracks: Record<string, unknown> = {};
    for (let i = 0; i < 10; i++) tracks[`m${i}`] = { cues: Array.from({ length: 300 }, (_, k) => cue(`c${k}`, k, k + 0.5, "ç".repeat(MAX_CUE_CHARS))) };
    const c = normalizeCaptions({ tracks });
    const size = captionsByteSize(c);
    expect(size).toBeLessThanOrEqual(MAX_CAPTIONS_BYTES);
    expect(size).toBeGreaterThan(MAX_CAPTIONS_BYTES * 0.9);
    expect(captionsByteSize(normalizeCaptions({}))).toBe(JSON.stringify(normalizeCaptions({})).length);
  });
});

describe("legendas — segmentos da transcrição", () => {
  it("segmento curto vira um trecho; ids determinísticos com prefixo", () => {
    const out = segmentsToCues([{ s: 0, e: 2, t: " Olá  mundo " }, { s: 3, e: 4, t: "Tchau" }], { idPrefix: "m1-" });
    expect(out).toEqual([cue("m1-0", 0, 2, "Olá mundo"), cue("m1-1", 3, 4, "Tchau")]);
  });

  it("sem palavras: divide por caracteres, entre palavras, tempos interpolados contíguos e sem `words`", () => {
    const text = Array.from({ length: 30 }, (_, i) => `palavra${i}`).join(" "); // 30 × ~9 chars
    const out = segmentsToCues([{ s: 10, e: 20, t: text }]);
    expect(out.length).toBeGreaterThan(2);
    for (const c of out) {
      expect(c.t.length).toBeLessThanOrEqual(84);
      expect(c.e - c.s).toBeLessThanOrEqual(5 + 1e-6);
      expect(c.words).toBeUndefined();
    }
    expect(out[0]!.s).toBe(10);
    expect(out[out.length - 1]!.e).toBe(20);
    for (let i = 1; i < out.length; i++) expect(out[i]!.s).toBe(out[i - 1]!.e);
    expect(out.map((c) => c.t).join(" ")).toBe(text);
  });

  it("respeita a duração máxima (segmento lento é dividido)", () => {
    const out = segmentsToCues([{ s: 0, e: 12, t: "um dois tres quatro cinco seis" }]);
    expect(out.length).toBeGreaterThanOrEqual(3);
    expect(Math.max(...out.map((c) => c.e - c.s))).toBeLessThanOrEqual(5 + 1e-6);
  });

  it("com palavras reais: cortes nos tempos das palavras e palavras anexadas", () => {
    const words = wordsFrom("a b c d e f g h i j k l", 0, 0.5); // 6 s
    const out = segmentsToCues([{ s: 0, e: 6, t: "a b c d e f g h i j k l" }], { words, maxChars: 10 });
    expect(out.length).toBe(3);
    expect(out[0]).toMatchObject({ t: "a b c d e", s: 0 });
    expect(out[0]!.words!.map((w) => w.w)).toEqual(["a", "b", "c", "d", "e"]);
    expect(out[1]!.s).toBe(2.5); // começo exato da palavra "f"
    for (const c of out) for (const w of c.words!) expect(w.s >= c.s && w.e <= c.e).toBe(true);
  });

  it("palavras atribuídas ao segmento pelo meio; segmento sem palavras cai na interpolação", () => {
    const words = wordsFrom("um dois", 0, 0.5);
    const out = segmentsToCues([{ s: 0, e: 1, t: "um dois" }, { s: 2, e: 3, t: "tres quatro" }], { words });
    expect(out[0]!.words).toHaveLength(2);
    expect(out[1]!.words).toBeUndefined();
  });

  it("corta no fim de frase quando o trecho já está razoável", () => {
    const out = segmentsToCues([{ s: 0, e: 4, t: "Esta é a primeira frase completa aqui. E esta é a segunda." }], { maxChars: 60 });
    expect(out.map((c) => c.t)).toEqual(["Esta é a primeira frase completa aqui.", "E esta é a segunda."]);
  });

  it("entrada inválida é ignorada", () => {
    expect(segmentsToCues([{ s: Number.NaN, e: 1, t: "x" }, { s: 2, e: 1, t: "y" }, { s: 0, e: 1, t: "  " }])).toEqual([]);
  });
});

describe("legendas — projeção na edição", () => {
  const c3 = caps([cue("a", 0, 2, "um dois", wordsFrom("um dois", 0, 1)), cue("b", 2, 4, "tres quatro"), cue("c", 5, 7, "cinco seis")]);

  it("clipe inteiro: tempos iguais à origem", () => {
    const tl = captionsOnTimeline(cfgOf({ id: "k1", inS: 0, outS: 10 }), c3);
    expect(tl.map((x) => [x.cueId, x.start, x.end, x.t, x.clipId])).toEqual([
      ["a", 0, 2, "um dois", "k1"],
      ["b", 2, 4, "tres quatro", "k1"],
      ["c", 5, 7, "cinco seis", "k1"],
    ]);
    expect(tl[0]!.words).toEqual([{ w: "um", s: 0, e: 1 }, { w: "dois", s: 1, e: 2 }]);
  });

  it("corte no início desloca para a linha do tempo", () => {
    const tl = captionsOnTimeline(cfgOf({ id: "k1", inS: 5, outS: 7 }), c3);
    expect(tl).toEqual([{ cueId: "c", mediaId: "m1", clipId: "k1", start: 0, end: 2, t: "cinco seis" }]);
  });

  it("com palavras, corte no meio da palavra: nunca meia palavra", () => {
    // "um" 0–1, "dois" 1–2; clipe começa em 1,4 → meio de "dois" (1,5) dentro; "um" fora.
    const tl = captionsOnTimeline(cfgOf({ id: "k1", inS: 1.4, outS: 4 }), c3);
    expect(tl[0]).toMatchObject({ cueId: "a", t: "dois", start: 0, end: 0.6 });
    expect(tl[0]!.words).toEqual([{ w: "dois", s: 0, e: 0.6 }]);
    // Clipe começando em 1,6 → o meio de "dois" fica fora: o trecho some.
    const tl2 = captionsOnTimeline(cfgOf({ id: "k1", inS: 1.6, outS: 4 }), c3);
    expect(tl2.map((x) => x.cueId)).toEqual(["b"]);
  });

  it("sem palavras: regra dos 50%", () => {
    // b = 2–4. Corta em 3,0 (50% dentro) → fica; em 3,2 (40%) → sai.
    expect(captionsOnTimeline(cfgOf({ id: "k", inS: 3, outS: 4.5 }), c3).map((x) => [x.cueId, x.t, x.start, x.end])).toEqual([["b", "tres quatro", 0, 1]]);
    expect(captionsOnTimeline(cfgOf({ id: "k", inS: 3.2, outS: 4.5 }), c3)).toEqual([]);
    // fim cortado: c = 5–7, clipe até 5,8 (40%) → sai
    expect(captionsOnTimeline(cfgOf({ id: "k", inS: 4.5, outS: 5.8 }), c3)).toEqual([]);
  });

  it("pedaço menor que MIN_CUE_S some", () => {
    const tl = captionsOnTimeline(cfgOf({ id: "k", inS: 0, outS: 2 + MIN_CUE_S / 2 }), c3);
    expect(tl.map((x) => x.cueId)).toEqual(["a"]);
  });

  it("dividir clipe: trecho atravessando o corte segue as regras em cada metade", () => {
    const base = cfgOf({ id: "k1", inS: 0, outS: 8 });
    const cfg = splitAt(base, 3, "k2"); // b (2–4) é cortado ao meio
    const tl = captionsOnTimeline(cfg, c3);
    expect(tl.map((x) => [x.cueId, x.clipId, x.start, x.end])).toEqual([
      ["a", "k1", 0, 2],
      ["b", "k1", 2, 3],
      ["b", "k2", 3, 4],
      ["c", "k2", 5, 7],
    ]);
  });

  it("reordenar e aparar: as legendas acompanham a mídia", () => {
    const cfg0 = cfgOf({ id: "k1", inS: 0, outS: 2 }, { id: "k2", inS: 5, outS: 7 });
    const cfg = moveClip(cfg0, "k2", 0);
    const tl = captionsOnTimeline(cfg, c3);
    expect(tl.map((x) => [x.cueId, x.start, x.end])).toEqual([
      ["c", 0, 2],
      ["a", 2, 4],
    ]);
    expect(tl[1]!.words![0]).toEqual({ w: "um", s: 2, e: 3 });
    const trimmed = trimClip(cfg, "k2", { inS: 6 }); // c 5–7 → só 50% (6–7) fica
    expect(captionsOnTimeline(trimmed, c3)[0]).toMatchObject({ cueId: "c", start: 0, end: 1 });
  });

  it("clipe duplicado mostra a legenda duas vezes; mídia sem trilha não mostra nada", () => {
    const cfg = duplicateClip(cfgOf({ id: "k1", inS: 5, outS: 7 }, { id: "x", mediaId: "m2", inS: 0, outS: 3 }), "k1", "k1b");
    const tl = captionsOnTimeline(cfg, c3);
    expect(tl.map((x) => [x.clipId, x.start, x.end])).toEqual([
      ["k1", 0, 2],
      ["k1b", 2, 4],
    ]);
  });

  it("timelineToSource localiza a mídia e o instante da origem", () => {
    const cfg = cfgOf({ id: "k1", inS: 5, outS: 7 }, { id: "k2", mediaId: "m2", inS: 10, outS: 20 });
    expect(timelineToSource(cfg, 1)).toEqual({ mediaId: "m1", clipId: "k1", sourceS: 6 });
    expect(timelineToSource(cfg, 2.5)).toEqual({ mediaId: "m2", clipId: "k2", sourceS: 10.5 });
    expect(timelineToSource({ ...cfg, clips: [] }, 1)).toBeNull();
  });
});

describe("legendas — exibição", () => {
  const w8 = "um dois tres quatro cinco seis sete oito";
  const tl: TimelineCue[] = [
    { cueId: "a", mediaId: "m", clipId: "k", start: 0, end: 4, t: w8, words: wordsFrom(w8, 0) },
    { cueId: "b", mediaId: "m", clipId: "k", start: 5, end: 6, t: "sem palavras aqui" },
  ];

  it("fora de qualquer trecho → null (fim exclusivo)", () => {
    expect(captionAt(tl, -1, style())).toBeNull();
    expect(captionAt(tl, 4, style())).toBeNull();
    expect(captionAt(tl, 4.5, style())).toBeNull();
    expect(captionAt([], 1, style())).toBeNull();
    expect(captionAt(tl, 5, style())!.text).toBe("sem palavras aqui");
  });

  it("agrupa em até maxWords, grupos equilibrados", () => {
    const s = style({ maxWords: 3 }); // 8 palavras → 3, 3, 2
    expect(captionAt(tl, 0.1, s)!.text).toBe("um dois tres");
    expect(captionAt(tl, 1.6, s)!.text).toBe("quatro cinco seis");
    expect(captionAt(tl, 3.9, s)!.text).toBe("sete oito");
    expect(captionAt(tl, 1, style({ maxWords: 12 }))!.text).toBe(w8);
  });

  it("destaque só da palavra falada e só com wordHighlight", () => {
    const on = captionAt(tl, 1.2, style({ maxWords: 4, wordHighlight: true }))!;
    expect(on.words).toEqual([
      { w: "um", active: false },
      { w: "dois", active: false },
      { w: "tres", active: true },
      { w: "quatro", active: false },
    ]);
    expect(captionAt(tl, 1.2, style({ maxWords: 4 }))!.words.some((w) => w.active)).toBe(false);
    expect(captionAt(tl, 5.5, style({ wordHighlight: true }))!.words.every((w) => !w.active)).toBe(true);
  });

  it("caixa alta (com acentos)", () => {
    const c = captionAt([{ cueId: "x", mediaId: "m", clipId: "k", start: 0, end: 1, t: "ação é já" }], 0.5, style({ uppercase: true }))!;
    expect(c.text).toBe("AÇÃO É JÁ");
    expect(c.words.map((w) => w.w)).toEqual(["AÇÃO", "É", "JÁ"]);
  });

  it("busca binária correta em muitos trechos", () => {
    const many: TimelineCue[] = Array.from({ length: 3000 }, (_, i) => ({ cueId: `c${i}`, mediaId: "m", clipId: "k", start: i, end: i + 0.8, t: `t${i}` }));
    expect(captionAt(many, 1234.5, style())!.cueId).toBe("c1234");
    expect(captionAt(many, 1234.9, style())).toBeNull();
    expect(captionAt(many, 0, style())!.cueId).toBe("c0");
  });
});

describe("legendas — layout", () => {
  it("fonte, centralização e posição das palavras", () => {
    const s = style({ size: 0.05, y: 0.5, maxWidth: 1, weight: 700, font: "inter" });
    const L = layoutCaption({ words: [{ w: "ab", active: false }, { w: "cde", active: true }] }, s, 1000, 2000, measure);
    expect(L.fontPx).toBe(50);
    expect(L.font).toBe('700 50px "Inter"');
    expect(L.lines).toHaveLength(1);
    const [a, b] = L.lines[0]!.words;
    // larguras: "ab" 50, espaço 25, "cde" 75 → linha 150, centrada em 500
    expect(a).toEqual({ w: "ab", x: 425, y: 1000, width: 50, active: false });
    expect(b).toMatchObject({ w: "cde", x: 500, width: 75, active: true });
    expect(L.box.x).toBeCloseTo(425 - 15);
    expect(L.box.w).toBeCloseTo(150 + 30);
  });

  it("quebra em maxWidth e centra o bloco em y", () => {
    const s = style({ size: 0.1, y: 0.25, maxWidth: 0.5 }); // fonte 100px, largura máx 500 → 10 caracteres
    const words = "aaaa bbbb cccc dddd".split(" ").map((w) => ({ w, active: false }));
    const L = layoutCaption({ words }, s, 1000, 1000, measure);
    expect(L.lines.map((l) => l.words.map((w) => w.w))).toEqual([["aaaa", "bbbb"], ["cccc", "dddd"]]);
    expect(L.lines[0]!.words[0]!.y).toBeCloseTo(250 - 60);
    expect(L.lines[1]!.words[0]!.y).toBeCloseTo(250 + 60);
    for (const l of L.lines) {
      const last = l.words[l.words.length - 1]!;
      expect(last.x + last.width).toBeLessThanOrEqual(500 + 250);
    }
  });
});

describe("legendas — SRT", () => {
  const tl: TimelineCue[] = [
    { cueId: "a", mediaId: "m", clipId: "k", start: 1.5, end: 3.25, t: "Olá mundo" },
    { cueId: "b", mediaId: "m", clipId: "k", start: 3661.001, end: 3662, t: "Uma hora depois" },
  ];

  it("gera SRT com HH:MM:SS,mmm", () => {
    expect(captionsToSrt(tl)).toBe("1\n00:00:01,500 --> 00:00:03,250\nOlá mundo\n\n2\n01:01:01,001 --> 01:01:02,000\nUma hora depois\n");
    expect(captionsToSrt([])).toBe("");
  });

  it("ida e volta", () => {
    const r = parseSrt(captionsToSrt(tl));
    expect(r).toEqual({ ok: true, cues: tl.map((c) => ({ s: c.start, e: c.end, t: c.t })) });
  });

  it("tolerante: BOM, CRLF, sem índice, ponto nos milissegundos, tags e várias linhas", () => {
    const srt = "\uFEFF00:00:01.5 --> 00:00:02.000\r\n<i>Linha</i> um\r\ndois {\\an8}\r\n\r\n\r\n7\r\n00:00:03,000 --> 00:00:04,000\r\nTerceira\r\n8\r\n00:00:05,000 --> 00:00:06,000\r\nQuarta";
    const r = parseSrt(srt);
    expect(r).toEqual({
      ok: true,
      cues: [
        { s: 1.5, e: 2, t: "Linha um dois" },
        { s: 3, e: 4, t: "Terceira" },
        { s: 5, e: 6, t: "Quarta" },
      ],
    });
  });

  it("entrada ruim → invalid_srt; blocos ruins ignorados", () => {
    expect(parseSrt("")).toEqual({ ok: false, code: "invalid_srt" });
    expect(parseSrt("qualquer coisa\nsem tempos")).toEqual({ ok: false, code: "invalid_srt" });
    expect(parseSrt("1\n00:00:05,000 --> 00:00:01,000\nao contrário")).toEqual({ ok: false, code: "invalid_srt" });
    expect(parseSrt("x".repeat(2_000_001))).toEqual({ ok: false, code: "invalid_srt" });
    expect(parseSrt(42 as unknown as string)).toEqual({ ok: false, code: "invalid_srt" });
    const r = parseSrt("1\n00:00:01,000 --> 00:00:02,000\n\n2\nlixo --> 00:00:03,000\nx\n\n3\n00:00:04,000 --> 00:00:05,000\nok");
    expect(r.ok && r.cues.map((c) => c.t)).toEqual(["ok"]);
  });

  it("limita o número de trechos", () => {
    const big = Array.from({ length: MAX_CAPTION_CUES + 10 }, (_, i) => `${i + 1}\n00:00:00,000 --> 00:00:01,000\nx\n`).join("\n");
    const r = parseSrt(big);
    expect(r.ok && r.cues.length).toBe(MAX_CAPTION_CUES);
  });
});

describe("legendas — edição", () => {
  const base = () => caps([cue("a", 0, 2, "um dois", wordsFrom("um dois", 0, 1)), cue("b", 3, 5, "tres quatro cinco"), cue("c", 6, 7, "seis")]);
  const cuesOf = (c: StudioCaptions) => c.tracks.m1!.cues;

  it("updateCue: texto novo apaga palavras; mesmo texto mantém", () => {
    const c0 = base();
    expect(cuesOf(updateCue(c0, "m1", "a", { t: "um dois" }))[0]!.words).toHaveLength(2);
    const c = updateCue(c0, "m1", "a", { t: " outro\ntexto " });
    expect(cuesOf(c)[0]).toEqual(cue("a", 0, 2, "outro texto"));
    expect(cuesOf(c0)[0]!.words).toHaveLength(2); // original intacto
    expect(updateCue(c0, "m1", "a", { t: "   " })).toBe(c0);
    expect(updateCue(c0, "m1", "zz", { t: "x" })).toBe(c0);
    expect(updateCue(c0, "mX", "a", { t: "x" })).toBe(c0);
  });

  it("updateCue: tempos limitados pelos vizinhos e pela duração mínima", () => {
    const c = cuesOf(updateCue(base(), "m1", "b", { s: 1, e: 9 }))[1]!;
    expect([c.s, c.e]).toEqual([2, 6]);
    const d = cuesOf(updateCue(base(), "m1", "b", { s: 5.9, e: 5.95 }))[1]!;
    expect([d.s, d.e]).toEqual([5.8, 6]);
    // palavras saem se não couberem mais
    expect(cuesOf(updateCue(base(), "m1", "a", { e: 1.2 }))[0]!.words).toBeUndefined();
    expect(cuesOf(updateCue(base(), "m1", "a", { e: 2.5 }))[0]!.words).toHaveLength(2);
  });

  it("removeCue", () => {
    expect(cuesOf(removeCue(base(), "m1", "b")).map((x) => x.id)).toEqual(["a", "c"]);
    const c0 = base();
    expect(removeCue(c0, "m1", "nada")).toBe(c0);
  });

  it("splitCue sem palavras: texto dividido no espaço mais próximo", () => {
    const c = cuesOf(splitCue(base(), "m1", "b", 4, "b2"));
    expect(c.map((x) => [x.id, x.s, x.e, x.t])).toEqual([
      ["a", 0, 2, "um dois"],
      ["b", 3, 4, "tres quatro"],
      ["b2", 4, 5, "cinco"],
      ["c", 6, 7, "seis"],
    ]);
    const c0 = base();
    expect(splitCue(c0, "m1", "b", 3.1, "b2")).toBe(c0); // perto demais da borda
    expect(splitCue(c0, "m1", "c", 6.5, "c2")).toBe(c0); // uma palavra só
    expect(splitCue(c0, "m1", "b", 4, "a")).toBe(c0); // id já existe
  });

  it("splitCue com palavras: cada lado com as suas", () => {
    const c = cuesOf(splitCue(base(), "m1", "a", 1, "a2"));
    expect(c[0]).toEqual({ id: "a", s: 0, e: 1, t: "um", words: [{ w: "um", s: 0, e: 1 }] });
    expect(c[1]).toEqual({ id: "a2", s: 1, e: 2, t: "dois", words: [{ w: "dois", s: 1, e: 2 }] });
  });

  it("mergeCues junta com o seguinte; palavras só se ambos têm", () => {
    const c = cuesOf(mergeCues(base(), "m1", "a"));
    expect(c[0]).toEqual(cue("a", 0, 5, "um dois tres quatro cinco"));
    const withW = caps([cue("x", 0, 1, "a", [{ w: "a", s: 0, e: 1 }]), cue("y", 1, 2, "b", [{ w: "b", s: 1, e: 2 }])]);
    expect(cuesOf(mergeCues(withW, "m1", "x"))[0]!.words!.map((w) => w.w)).toEqual(["a", "b"]);
    const c0 = base();
    expect(mergeCues(c0, "m1", "c")).toBe(c0); // último
  });

  it("shiftTrack desloca trechos e palavras; o que cai antes de 0 é cortado", () => {
    const c = cuesOf(shiftTrack(base(), "m1", 1.5));
    expect(c[0]).toMatchObject({ s: 1.5, e: 3.5, words: [{ w: "um", s: 1.5, e: 2.5 }, { w: "dois", s: 2.5, e: 3.5 }] });
    const back = cuesOf(shiftTrack(base(), "m1", -3.5));
    expect(back.map((x) => [x.id, x.s, x.e])).toEqual([
      ["b", 0, 1.5],
      ["c", 2.5, 3.5],
    ]);
  });

  it("setCaptionStyle: trocar preset parte dos padrões; patch normalizado", () => {
    const c = setCaptionStyle(base(), { preset: "karaoke", y: 0.5 });
    expect(c.style).toEqual({ ...CAPTION_PRESETS.karaoke, y: 0.5 });
    expect(setCaptionStyle(c, { size: 1 }).style).toMatchObject({ preset: "karaoke", size: 0.15, y: 0.5 });
  });

  it("setTrack / removeTrack", () => {
    const c = setTrack(base(), "m2", { language: "en", source: "srt", cues: [cue("z", 1, 2, "hi"), { bad: true }] });
    expect(c.tracks.m2).toEqual({ language: "en", source: "srt", cues: [cue("z", 1, 2, "hi")] });
    expect(c.tracks.m1!.cues).toHaveLength(3);
    expect(Object.keys(removeTrack(c, "m1").tracks)).toEqual(["m2"]);
    expect(removeTrack(c, "nada")).toBe(c);
    let full = normalizeCaptions({});
    for (let i = 0; i < MAX_CAPTION_TRACKS; i++) full = setTrack(full, `m${i}`, { cues: [] });
    expect(setTrack(full, "extra", { cues: [] })).toBe(full);
  });
});

describe("legendas — WebVTT", () => {
  it("exporta VTT válido (cabeçalho, ponto nos milissegundos, escape) e reimporta pelo leitor tolerante", async () => {
    const { captionsToVtt, parseSrt } = await import("./captions");
    const vtt = captionsToVtt([
      { cueId: "a", mediaId: "m", clipId: "c", start: 0, end: 1.5, t: "Olá <mundo> & cia" },
      { cueId: "b", mediaId: "m", clipId: "c", start: 61.25, end: 3725.5, t: "linha 2" },
    ]);
    expect(vtt.startsWith("WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.500\nOlá &lt;mundo&gt; &amp; cia\n")).toBe(true);
    expect(vtt).toContain("00:01:01.250 --> 01:02:05.500");
    const back = parseSrt(vtt);
    expect(back.ok && back.cues.map((c) => [c.s, c.e])).toEqual([[0, 1.5], [61.25, 3725.5]]);
    const short = parseSrt("WEBVTT\n\nNOTE comentário\n\n00:01.000 --> 00:02.500 align:start\nCurto\n");
    expect(short.ok && short.cues).toEqual([{ s: 1, e: 2.5, t: "Curto" }]);
  });
});
