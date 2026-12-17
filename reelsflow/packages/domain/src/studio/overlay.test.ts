import { describe, expect, it } from "vitest";
import { addOverlay, frameLayout, normalizeOverlays, overlayAt, overlayGainAt, removeOverlay, updateOverlay, type StudioOverlay } from "./overlay";
import { normalizeStudio, studioMediaIds, validateStudio, type StudioConfig } from "./timeline";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const base: StudioConfig = { version: 1, clips: [{ id: "c1", mediaId: A, sourceDurationS: 10, inS: 0, outS: 10, volume: 1, muted: false, zoom: 1, offsetX: 0, offsetY: 0 }], music: null };

describe("2ª trilha de vídeo", () => {
  it("adiciona no espaço livre, em tempo absoluto, sem invadir o vizinho e respeitando o fim do vídeo", () => {
    const a = addOverlay(base, { id: "o1", mediaId: B, sourceDurationS: 4, atS: 2 })!;
    expect(a.overlays).toMatchObject([{ id: "o1", startAtS: 2, inS: 0, outS: 4, layout: "pip" }]);
    const b = addOverlay(a, { id: "o2", mediaId: B, sourceDurationS: 20, atS: 3, layout: "split" })!; // 3 s cai dentro de o1 → começa em 6
    expect(b.overlays!.map((o) => [o.id, o.startAtS, o.outS])).toEqual([["o1", 2, 4], ["o2", 6, 4]]);
    expect(addOverlay(b, { id: "o3", mediaId: B, sourceDurationS: 3, atS: 9.8 })).toBeNull(); // sem espaço
    expect(studioMediaIds(b)).toEqual([A, B]);
  });

  it("overlayAt mapeia o instante para o tempo da origem; fora da janela é null", () => {
    const c = updateOverlay(addOverlay(base, { id: "o1", mediaId: B, sourceDurationS: 8, atS: 2 })!, "o1", { inS: 1, outS: 4 });
    expect(overlayAt(c, 1.99)).toBeNull();
    expect(overlayAt(c, 2)!.sourceS).toBeCloseTo(1);
    expect(overlayAt(c, 4.5)!.sourceS).toBeCloseTo(3.5);
    expect(overlayAt(c, 5)).toBeNull();
  });

  it("updateOverlay limita início/fim ao espaço livre; remove", () => {
    let c = addOverlay(base, { id: "o1", mediaId: B, sourceDurationS: 3, atS: 0 })!;
    c = addOverlay(c, { id: "o2", mediaId: B, sourceDurationS: 3, atS: 5 })!;
    c = updateOverlay(c, "o1", { startAtS: 4 }); // encostaria em o2 (5 s): corta o fim
    expect(c.overlays![0]).toMatchObject({ startAtS: 4, outS: 1 });
    c = updateOverlay(c, "o2", { startAtS: 0 }); // não passa para antes do fim de o1
    expect(c.overlays![1]!.startAtS).toBe(5);
    expect(removeOverlay(removeOverlay(c, "o1"), "o2").overlays).toBeUndefined();
  });

  it("normaliza do banco: ordena, remove sobreposições e corta no fim; sobrevive a salvar/carregar", () => {
    const raw = [
      { id: "b", mediaId: B, sourceDurationS: 5, inS: 0, outS: 5, startAtS: 8, layout: "x", size: 9, volume: 5 },
      { id: "a", mediaId: B, sourceDurationS: 5, inS: 0, outS: 5, startAtS: 1 },
      { id: "c", mediaId: B, sourceDurationS: 5, inS: 0, outS: 5, startAtS: 2 }, // dentro de "a" → empurrado para 6, perde 4 s
    ];
    const n = normalizeOverlays(raw, 10);
    expect(n.map((o) => [o.id, o.startAtS, o.inS, o.outS])).toEqual([["a", 1, 0, 5], ["c", 6, 4, 5], ["b", 8, 0, 2]]);
    expect(n[2]).toMatchObject({ layout: "pip", size: 0.9, volume: 2 });
    const cfg = normalizeStudio(JSON.parse(JSON.stringify({ ...base, overlays: n })));
    expect(cfg.overlays).toEqual(n);
  });

  it("geometria: PiP com a proporção da origem dentro do quadro; tela dividida em metades", () => {
    const o = { layout: "pip", x: 0.72, y: 0.22, size: 0.4, side: "bottom" } as StudioOverlay;
    expect(frameLayout(null, 1080, 1920, 16 / 9)).toEqual({ main: { x: 0, y: 0, w: 1080, h: 1920 }, overlay: null });
    expect(frameLayout(o, 1080, 1920, 16 / 9).overlay).toEqual({ x: 562, y: 301, w: 432, h: 243 });
    expect(frameLayout({ ...o, x: 1, y: 1 }, 1080, 1920, 16 / 9).overlay).toMatchObject({ x: 648, y: 1677 });
    expect(frameLayout({ ...o, layout: "split", side: "bottom" }, 1080, 1920, 1)).toEqual({ main: { x: 0, y: 0, w: 1080, h: 960 }, overlay: { x: 0, y: 960, w: 1080, h: 960 } });
    expect(frameLayout({ ...o, layout: "split", side: "left" }, 1920, 1080, 1)).toEqual({ overlay: { x: 0, y: 0, w: 960, h: 1080 }, main: { x: 960, y: 0, w: 960, h: 1080 } });
  });

  it("áudio: volume, mudo e rampa curta nas bordas", () => {
    const o = { inS: 0, outS: 2, volume: 0.8, muted: false } as StudioOverlay;
    expect(overlayGainAt(o, 1)).toBeCloseTo(0.8);
    expect(overlayGainAt(o, 0)).toBe(0);
    expect(overlayGainAt({ ...o, muted: true }, 1)).toBe(0);
  });

  it("validação: origem ausente bloqueia", () => {
    const c = addOverlay(base, { id: "o1", mediaId: B, sourceDurationS: 3, atS: 0 })!;
    const src = { [A]: { durationS: 10, hasAudio: true, width: 1280, height: 720 } };
    expect(validateStudio(c, src).some((i) => i.blocking && i.code === `missing_${B}`)).toBe(true);
    expect(validateStudio(c, { ...src, [B]: { durationS: 3, hasAudio: true, width: 640, height: 360 } }).filter((i) => i.blocking)).toEqual([]);
  });
});
