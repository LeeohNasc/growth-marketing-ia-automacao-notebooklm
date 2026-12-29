import { describe, expect, it } from "vitest";
import { boxIntrusion, captionBox, safeZoneIssues, SAFE_PLATFORMS, SAFE_ZONES } from "./safe-zones";
import { CAPTION_PRESETS } from "./captions";
import { makeClip, normalizeStudio } from "./timeline";
import { CLIP_DESTINATION_SPEC, buildClipProject } from "./clip-project";

const base = normalizeStudio({ version: 1, clips: [makeClip("c", "m", 10)], music: null });
const text = (y: number, x = 0.5) => ({ id: "t", text: "Título", startS: 0, endS: 2, x, y, size: 0.06, maxWidth: 0.8, font: "inter", weight: 700, align: "center", color: "#ffffff", stroke: null, shadow: false, box: null, animIn: "none", animOut: "none", animS: 0.3 }) as never;

describe("V4 2.4 — margens de segurança", () => {
  it("as 4 redes têm guia e todas as zonas deixam área útil", () => {
    expect(SAFE_PLATFORMS).toEqual(["instagram_reels", "facebook_reels", "tiktok", "youtube_shorts"]);
    for (const p of SAFE_PLATFORMS) { const z = SAFE_ZONES[p]; expect(z.top + z.bottom).toBeLessThan(0.5); expect(z.left + z.right).toBeLessThan(0.3); }
  });
  it("detecta o lado invadido", () => {
    expect(boxIntrusion({ x: 0.1, y: 0.02, w: 0.3, h: 0.05 }, SAFE_ZONES.tiktok)).toEqual(["top"]);
    expect(boxIntrusion({ x: 0.8, y: 0.85, w: 0.15, h: 0.1 }, SAFE_ZONES.tiktok)).toEqual(["bottom", "right"]);
    expect(boxIntrusion({ x: 0.2, y: 0.4, w: 0.5, h: 0.1 }, SAFE_ZONES.tiktok)).toEqual([]);
  });
  it("texto no topo e marca d'água no canto inferior direito geram alerta; texto central não", () => {
    const cfg = { ...base, texts: [text(0.04)], watermark: { mediaId: "w", position: "br" as const, size: 0.18, opacity: 0.85 } };
    const iss = safeZoneIssues(cfg, null, "instagram_reels");
    expect(iss.map((i) => i.kind).sort()).toEqual(["text", "watermark"]);
    expect(safeZoneIssues({ ...base, texts: [text(0.5)] }, null, "instagram_reels")).toEqual([]);
  });
  it("legenda do Auto Clips com destino fica dentro da área segura (altura e largura); o preset largo sozinho alerta o lado", () => {
    const st = CAPTION_PRESETS.classic;
    expect(safeZoneIssues(base, { ...st, y: CLIP_DESTINATION_SPEC.reels.captionY }, "instagram_reels")[0]!.sides).toEqual(["right"]);
    for (const d of ["reels", "shorts", "tiktok"] as const) {
      const p = buildClipProject({ candidate: { startS: 0, endS: 5, title: "x" }, mediaId: "m", sourceDurationS: 10, destination: d, captions: { segments: [{ s: 0, e: 2, t: "Olá" }], language: "pt", preset: "classic" } });
      expect(safeZoneIssues(base, p.captions!.style, CLIP_DESTINATION_SPEC[d].safe!)).toEqual([]);
    }
    expect(safeZoneIssues(base, { ...st, y: 0.92 }, "tiktok")[0]!.sides).toContain("bottom");
    expect(captionBox(st, 1080, 1920).h).toBeGreaterThan(0);
  });
  it("fora de 9:16 não alerta (o guia é só para vídeo vertical)", () => {
    expect(safeZoneIssues({ ...base, format: "4:5", texts: [text(0.02)] }, null, "tiktok")).toEqual([]);
  });
});

import { fitCaptionToSafeZone } from "./safe-zones";
describe("V4.1 — legenda ajustada à rede", () => {
  it("para cada rede, a legenda ajustada não gera alerta; já ajustada devolve o mesmo objeto", () => {
    const st = { ...CAPTION_PRESETS.bold, y: 0.9 };
    for (const p of SAFE_PLATFORMS) {
      const f = fitCaptionToSafeZone(st, p);
      expect(safeZoneIssues(base, f, p)).toEqual([]);
      expect(fitCaptionToSafeZone(f, p)).toBe(f);
      expect(f.size).toBe(st.size);
    }
  });
});
