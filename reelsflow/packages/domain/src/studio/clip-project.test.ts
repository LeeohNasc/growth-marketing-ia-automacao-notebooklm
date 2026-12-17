import { describe, expect, it } from "vitest";
import { buildClipProject } from "./clip-project";
import { captionsOnTimeline } from "./captions";
import { totalDuration } from "./timeline";

const M = "00000000-0000-4000-8000-000000000001";
const segs = [
  { s: 0, e: 4, t: "Antes do corte." },
  { s: 10, e: 14, t: "Começo do clipe aqui." },
  { s: 14, e: 19, t: "Meio do clipe com mais fala." },
  { s: 19, e: 25, t: "Final do clipe." },
  { s: 40, e: 44, t: "Depois do corte." },
];

describe("Auto Clips → projeto do Studio", () => {
  it("um clipe com o trecho, 9:16 por padrão, enquadramento manual", () => {
    const p = buildClipProject({ candidate: { startS: 10, endS: 25, title: "  Título   do corte " }, mediaId: M, sourceDurationS: 60, offsetX: -0.5 });
    expect(p.title).toBe("Título do corte");
    expect(p.config.clips).toHaveLength(1);
    expect(p.config.clips[0]).toMatchObject({ mediaId: M, inS: 10, outS: 25, offsetX: -0.5, zoom: 1, sourceDurationS: 60 });
    expect(p.config.format).toBeUndefined();
    expect(totalDuration(p.config)).toBe(15);
    expect(p.captions).toBeNull();
  });
  it("limita ao tamanho da mídia e aceita outros formatos", () => {
    const p = buildClipProject({ candidate: { startS: 50, endS: 80, title: "x" }, mediaId: M, sourceDurationS: 60, format: "1:1" });
    expect(p.config.clips[0]).toMatchObject({ inS: 50, outS: 60 });
    expect(p.config.format).toBe("1:1");
  });
  it("legendas só do trecho, que aparecem no tempo do clipe (0 = início do corte)", () => {
    const p = buildClipProject({ candidate: { startS: 10, endS: 25, title: "x" }, mediaId: M, sourceDurationS: 60, captions: { segments: segs, language: "pt", preset: "bold" } });
    expect(p.captions).not.toBeNull();
    expect(p.captions!.style.preset).toBe("bold");
    const cues = p.captions!.tracks[M]!.cues;
    expect(cues.every((c) => c.e > 10 && c.s < 25)).toBe(true);
    const tl = captionsOnTimeline(p.config, p.captions!);
    expect(tl[0]!.start).toBeCloseTo(0, 3);
    expect(tl.at(-1)!.end).toBeLessThanOrEqual(15.001);
    expect(tl.map((c) => c.t).join(" ")).not.toMatch(/Antes|Depois/);
  });
  it("sem fala no trecho: sem legendas", () => {
    const p = buildClipProject({ candidate: { startS: 30, endS: 38, title: "x" }, mediaId: M, sourceDurationS: 60, captions: { segments: segs, language: "pt", preset: "classic" } });
    expect(p.captions).toBeNull();
  });
});

describe("Auto Clips — destinos", () => {
  it("define formato do quadro e altura da legenda por destino", async () => {
    const { buildClipProject, CLIP_DESTINATION_SPEC } = await import("./clip-project");
    const base = { candidate: { startS: 0, endS: 10, title: "t" }, mediaId: "00000000-0000-4000-8000-000000000001", sourceDurationS: 20, captions: { segments: [{ s: 0, e: 4, t: "olá mundo" }], language: "pt" as const, preset: "bold" as const } };
    const tk = buildClipProject({ ...base, destination: "tiktok" });
    expect(tk.config.format).toBeUndefined(); // 9:16 não é gravado
    expect(tk.captions!.style.y).toBe(CLIP_DESTINATION_SPEC.tiktok.captionY);
    const feed = buildClipProject({ ...base, destination: "feed" });
    expect(feed.config.format).toBe("4:5");
    expect(feed.captions!.style.y).toBe(0.8);
  });
});
