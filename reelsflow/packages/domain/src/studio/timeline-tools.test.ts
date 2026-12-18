import { describe, expect, it } from "vitest";
import { adjacentTimelinePoint, normalizeTimelineMarkers, snapLayerStart, snapTimelineTime } from "./timeline-tools";

describe("assistência da linha do tempo", () => {
  it("encaixa no alvo mais próximo dentro da tolerância visual", () => {
    expect(snapTimelineTime(2.06, [1, 2, 2.2], 100)).toBe(2);
    expect(snapTimelineTime(2.12, [2], 100)).toBe(2.12);
    expect(snapTimelineTime(2.2, [2], 8)).toBe(2);
    expect(snapTimelineTime(2.4, [2], 8)).toBe(2.4);
  });
  it("permite desativar e ignora valores inválidos", () => {
    expect(snapTimelineTime(2.06, [2], 100, false)).toBe(2.06);
    expect(snapTimelineTime(2.06, [NaN, Infinity, -2], 100)).toBe(2.06);
    expect(snapTimelineTime(2.06, [2], 0)).toBe(2.06);
  });
  it("encaixa qualquer extremidade da camada sem mudar sua duração", () => {
    expect(snapLayerStart(1.94, 1, [2], 100, true)).toBe(2);
    expect(snapLayerStart(1.94, 1, [3], 100, true)).toBe(2);
    expect(snapLayerStart(1.94, 1, [3], 100, false)).toBe(1.94);
    expect(snapLayerStart(0.01, 1, [0.95], 100, true)).toBe(0.01); // não encaixa numa posição negativa
    expect(snapLayerStart(2, 1, [2, 3.04], 100, true)).toBe(2);
  });
  it("normaliza marcadores locais: válidos, únicos, ordenados e limitados", () => {
    expect(normalizeTimelineMarkers([5, NaN, 2.0001, 2, -1, null, "3", Infinity, 0])).toEqual([0, 2, 5]);
    expect(normalizeTimelineMarkers(Array.from({length: 200}, (_, i) => i))).toHaveLength(100);
    expect(normalizeTimelineMarkers(null)).toEqual([]);
  });
  it("salta para o corte ou marcador vizinho sem repetir o ponto atual", () => {
    expect(adjacentTimelinePoint(2.0001, [0, 2, 6, 4], 1)).toBe(4);
    expect(adjacentTimelinePoint(4, [0, 2, 6, 4], -1)).toBe(2);
    expect(adjacentTimelinePoint(0, [0, 4], -1)).toBeNull();
    expect(adjacentTimelinePoint(4, [0, 4], 1)).toBeNull();
  });
});
