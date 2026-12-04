import { describe, expect, it } from "vitest";
import {
  estimateStudioExportBytes,
  maxStudioSecondsFor,
  isStaleStudioRender,
  EMPTY_STUDIO,
  MIN_CLIP_S,
  addClip,
  clipStarts,
  duplicateClip,
  locate,
  makeClip,
  makeMusic,
  moveClip,
  musicGainAt,
  musicSourceTime,
  musicWindow,
  normalizeStudio,
  pushHistory,
  redoHistory,
  removeClip,
  splitAt,
  startHistory,
  studioMediaIds,
  totalDuration,
  trimClip,
  undoHistory,
  updateClip,
  updateMusic,
  validateStudio,
  type StudioConfig,
} from "./timeline";

const two = (): StudioConfig => addClip(addClip(EMPTY_STUDIO, makeClip("a", "m1", 10)), makeClip("b", "m2", 6));

describe("linha do tempo: sequência e localização", () => {
  it("duração total e início de cada clipe", () => {
    const c = two();
    expect(totalDuration(c)).toBe(16);
    expect(clipStarts(c)).toEqual([0, 10]);
  });

  it("locate: tempo da origem dentro de cada clipe; fronteira pertence ao seguinte; após o fim congela no último quadro", () => {
    const c = trimClip(two(), "b", { inS: 2 }); // b usa 2–6
    expect(locate(c, 3)).toMatchObject({ index: 0, sourceS: 3 });
    expect(locate(c, 10)).toMatchObject({ index: 1, sourceS: 2 });
    expect(locate(c, 12.5)).toMatchObject({ index: 1, sourceS: 4.5 });
    const end = locate(c, 99)!;
    expect(end.index).toBe(1);
    expect(end.sourceS).toBeCloseTo(6 - 1e-3, 6);
    expect(locate(EMPTY_STUDIO, 0)).toBeNull();
  });
});

describe("edição de clipes", () => {
  it("dividir no tempo da linha do tempo gera dois clipes contínuos", () => {
    const c = splitAt(two(), 4, "a2");
    expect(c.clips.map((x) => [x.id, x.inS, x.outS])).toEqual([
      ["a", 0, 4],
      ["a2", 4, 10],
      ["b", 0, 6],
    ]);
    expect(totalDuration(c)).toBe(16);
  });

  it("não divide colado na borda (pedaço menor que o mínimo)", () => {
    const c = two();
    expect(splitAt(c, MIN_CLIP_S / 2, "x")).toBe(c);
    expect(splitAt(c, 10 - MIN_CLIP_S / 2, "x")).toBe(c);
  });

  it("dividir um clipe já cortado respeita o trecho da origem", () => {
    const c = splitAt(trimClip(two(), "b", { inS: 1, outS: 5 }), 12, "b2"); // b começa em 10 na linha do tempo
    expect(c.clips.slice(1).map((x) => [x.inS, x.outS])).toEqual([
      [1, 3],
      [3, 5],
    ]);
  });

  it("corte fica dentro do vídeo e nunca menor que o mínimo", () => {
    let c = trimClip(two(), "a", { inS: -5, outS: 50 });
    expect(c.clips[0]).toMatchObject({ inS: 0, outS: 10 });
    c = trimClip(c, "a", { inS: 9.95 });
    expect(c.clips[0]!.outS - c.clips[0]!.inS).toBeGreaterThanOrEqual(MIN_CLIP_S - 1e-9);
    c = trimClip(c, "a", { outS: 0 });
    expect(c.clips[0]!.outS - c.clips[0]!.inS).toBeGreaterThanOrEqual(MIN_CLIP_S - 1e-9);
  });

  it("mover, duplicar e excluir", () => {
    let c = moveClip(two(), "b", 0);
    expect(c.clips.map((x) => x.id)).toEqual(["b", "a"]);
    c = duplicateClip(c, "b", "b2");
    expect(c.clips.map((x) => x.id)).toEqual(["b", "b2", "a"]);
    expect(c.clips[1]).toMatchObject({ mediaId: "m2", inS: 0, outS: 6 });
    c = removeClip(c, "b");
    expect(c.clips.map((x) => x.id)).toEqual(["b2", "a"]);
    expect(removeClip(c, "nada")).toBe(c);
  });

  it("ajustes limitados às faixas válidas", () => {
    const c = updateClip(two(), "a", { volume: 9, zoom: 0.2, offsetX: -4, offsetY: 0.5, muted: true });
    expect(c.clips[0]).toMatchObject({ volume: 2, zoom: 1, offsetX: -1, offsetY: 0.5, muted: true });
  });
});

describe("música de fundo", () => {
  const withMusic = (patch = {}) => updateMusic({ ...two(), music: makeMusic("mu", "trilha.mp3", 30) }, patch);

  it("toca da posição escolhida até o fim do vídeo (ou da música)", () => {
    const c = withMusic({ startAtS: 2, inS: 5, outS: 10 }); // 5 s de música a partir de 2 s → 2–7
    expect(musicWindow(c)).toEqual({ from: 2, to: 7 });
    expect(musicSourceTime(c, 1)).toBeNull();
    expect(musicSourceTime(c, 3)).toBe(6);
    expect(musicSourceTime(c, 7)).toBeNull();
    expect(musicWindow(withMusic({ startAtS: 0 }))).toEqual({ from: 0, to: 16 }); // vídeo acaba antes da música
  });

  it("fade de entrada e saída em rampa linear, multiplicado pelo volume", () => {
    const c = withMusic({ volume: 1, fadeInS: 2, fadeOutS: 4 }); // janela 0–16
    expect(musicGainAt(c, 0)).toBe(0);
    expect(musicGainAt(c, 1)).toBeCloseTo(0.5);
    expect(musicGainAt(c, 8)).toBe(1);
    expect(musicGainAt(c, 14)).toBeCloseTo(0.5);
    expect(musicGainAt(updateMusic(c, { volume: 0.5 }), 8)).toBeCloseTo(0.5);
  });

  it("fades maiores que a janela são reduzidos sem se sobrepor", () => {
    const c = withMusic({ volume: 1, outS: 2, fadeInS: 3, fadeOutS: 3 }); // janela de 2 s
    expect(musicGainAt(c, 1)).toBeCloseTo(1, 5);
    expect(musicGainAt(c, 0.5)).toBeCloseTo(0.5, 5);
  });
});

describe("validação e normalização", () => {
  const src = { durationS: 10, hasAudio: true, width: 1080, height: 1920 };

  it("projeto vazio, mídia ausente e música sem áudio bloqueiam", () => {
    expect(validateStudio(EMPTY_STUDIO, {})[0]).toMatchObject({ code: "empty", blocking: true });
    const issues = validateStudio({ ...two(), music: makeMusic("mu", null, 20) }, { m1: src, m2: null, mu: { ...src, hasAudio: false } });
    expect(issues.filter((i) => i.blocking).map((i) => i.code)).toEqual(["missing_m2", "music_no_audio"]);
    expect(validateStudio(two(), { m1: src, m2: { ...src, durationS: 6 } })).toEqual([]);
  });

  it("normalize descarta clipes inválidos/duplicados e corrige faixas", () => {
    const n = normalizeStudio({
      clips: [
        { id: "a", mediaId: "m1", sourceDurationS: 10, inS: -1, outS: 99, volume: 5, zoom: 9 },
        { id: "a", mediaId: "m1", sourceDurationS: 10 }, // id repetido
        { id: "c", mediaId: "", sourceDurationS: 10 }, // sem mídia
        { id: "d", mediaId: "m2", sourceDurationS: 10, inS: 5, outS: 5.05 }, // curto demais
      ],
      music: { mediaId: "mu", sourceDurationS: 20, fadeOutS: 99 },
    });
    expect(n.clips).toHaveLength(1);
    expect(n.clips[0]).toMatchObject({ inS: 0, outS: 10, volume: 2, zoom: 3, muted: false });
    expect(n.music).toMatchObject({ inS: 0, outS: 20, fadeOutS: 10, volume: 0.6 });
    expect(normalizeStudio(null)).toEqual(EMPTY_STUDIO);
    expect(studioMediaIds(n)).toEqual(["m1", "mu"]);
  });
});

describe("desfazer e refazer", () => {
  it("volta e avança estados; nova ação descarta o refazer", () => {
    let h = startHistory(two());
    h = pushHistory(h, splitAt(h.present, 4, "a2"));
    h = pushHistory(h, removeClip(h.present, "b"));
    expect(h.present.clips.map((c) => c.id)).toEqual(["a", "a2"]);
    h = undoHistory(h);
    expect(h.present.clips.map((c) => c.id)).toEqual(["a", "a2", "b"]);
    h = undoHistory(h);
    expect(h.present.clips.map((c) => c.id)).toEqual(["a", "b"]);
    expect(undoHistory(h)).toBe(h);
    h = redoHistory(h);
    expect(h.present.clips).toHaveLength(3);
    h = pushHistory(h, moveClip(h.present, "b", 0));
    expect(h.future).toEqual([]);
    expect(redoHistory(h)).toBe(h);
  });

  it("limite de histórico", () => {
    let h = startHistory(0);
    for (let i = 1; i <= 5; i++) h = pushHistory(h, i, 3);
    expect(h.past).toEqual([2, 3, 4]);
  });
});

describe("exportação interrompida", () => {
  it("só considera interrompido o estado 'rendering' antigo (ou sem início registrado)", () => {
    const now = Date.parse("2026-12-04T12:00:00Z");
    expect(isStaleStudioRender("rendering", "2026-12-04T11:30:00Z", now)).toBe(false);
    expect(isStaleStudioRender("rendering", "2026-12-04T10:59:00Z", now)).toBe(true);
    expect(isStaleStudioRender("rendering", null, now)).toBe(true);
    expect(isStaleStudioRender("processing", "2026-12-01T00:00:00Z", now)).toBe(false);
    expect(isStaleStudioRender("draft", null, now)).toBe(false);
  });
});

describe("tamanho estimado da exportação", () => {
  it("segue as taxas medidas e aponta o limite de 50 MB", () => {
    const MB = 1048576;
    // medido: 3 min em 1080p alta = 85,9 MB; 1 min em 720p alta = 13,9 MB
    expect(estimateStudioExportBytes(180, 1920, "high") / MB).toBeGreaterThan(85.9);
    expect(estimateStudioExportBytes(180, 1920, "high") / MB).toBeLessThan(85.9 * 1.15);
    expect(estimateStudioExportBytes(60, 1280, "high") / MB).toBeGreaterThan(13.9);
    expect(estimateStudioExportBytes(180, 1280, "medium")).toBeLessThan(50 * MB);
    const max = maxStudioSecondsFor(50 * MB, 1920, "high");
    expect(max).toBeGreaterThan(90);
    expect(max).toBeLessThan(110);
    expect(estimateStudioExportBytes(max, 1920, "high")).toBeLessThanOrEqual(50 * MB);
  });
});
