import { describe, expect, it } from "vitest";
import { applyBrandKit, brandCaptionStyle, brandWatermark, DEFAULT_BRAND_KIT, duplicateKitName, normalizeBrandKit, serializeBrandKit } from "./brand-kit";
import { buildBulkStudio, DEFAULT_BULK_PRESET } from "./bulk";
import { CAPTION_PRESETS, normalizeCaptions } from "./captions";
import { buildClipProject } from "./clip-project";
import { SAFE_ZONES } from "./safe-zones";
import { normalizeText } from "./text";
import { addText, normalizeStudio, type StudioConfig } from "./timeline";

const LOGO = "11111111-2222-4333-8444-555555555555";
const kit = normalizeBrandKit({
  brandName: "  Zellon   Café ",
  logoMediaId: LOGO,
  palette: ["#FF0000", "#00ff00", "red", "#ff0000"],
  fonts: { title: "inter", captions: "inter" },
  caption: { preset: "bold", color: "#ffffff", highlight: "#ff00aa", uppercase: true, size: 0.07 },
  accent: "#FFD400",
  watermark: { enabled: true, position: "tl", size: 0.2, opacity: 0.7 },
  format: "4:5",
  safePlatform: "tiktok",
});

describe("V5.0 — kit de identidade visual", () => {
  it("normaliza: nome limpo, paleta só hex sem repetição, logotipo UUID, valores fora da faixa ajustados", () => {
    expect(kit.brandName).toBe("Zellon Café");
    expect(kit.palette).toEqual(["#ff0000", "#00ff00"]);
    expect(kit.logoMediaId).toBe(LOGO);
    expect(kit.accent).toBe("#ffd400");
    expect(kit.caption.font).toBe("inter");
    expect(normalizeBrandKit({ logoMediaId: "x", watermark: { size: 9, opacity: 0 }, format: "3:2", palette: Array(20).fill(0).map((_, i) => `#0000${String(i).padStart(2, "0")}`) })).toMatchObject({
      logoMediaId: null, watermark: { size: 0.4, opacity: 0.1, enabled: false }, format: "9:16", palette: { length: 8 },
    });
    expect(normalizeBrandKit(null)).toEqual(normalizeBrandKit(serializeBrandKit(DEFAULT_BRAND_KIT)));
    // ida e volta pelo JSON salvo
    expect(normalizeBrandKit(JSON.parse(JSON.stringify(serializeBrandKit(kit))))).toEqual(kit);
  });

  it("legenda do kit: fonte, cores, destaque e equilíbrio; cabe na zona segura da rede", () => {
    const st = brandCaptionStyle(kit);
    expect(st).toMatchObject({ font: "inter", highlight: "#ff00aa", uppercase: true, emphasis: "#ffd400", balance: true });
    const z = SAFE_ZONES.tiktok;
    expect(st.maxWidth).toBeLessThanOrEqual(1 - 2 * Math.max(z.left, z.right) + 1e-9);
    expect(brandCaptionStyle({ ...kit, accent: null }).emphasis).toBeUndefined();
  });

  it("duplicar: nome sem colisão", () => {
    expect(duplicateKitName("Principal", ["Principal"])).toBe("Principal (cópia)");
    expect(duplicateKitName("Principal", ["Principal", "principal (cópia)"])).toBe("Principal (cópia 2)");
  });

  it("aplicar: só o que foi marcado, com lista do que muda; o projeto original não é alterado (cópia)", () => {
    let cfg: StudioConfig = normalizeStudio({ version: 1, clips: [{ id: "c1", mediaId: "99999999-2222-4333-8444-555555555555", sourceDurationS: 10, inS: 0, outS: 10 }], music: null });
    cfg = addText(cfg, normalizeText({ id: "t1", text: "Oi", startS: 0, endS: 2 })!);
    const caps = normalizeCaptions({ version: 1, style: CAPTION_PRESETS.classic, tracks: {} });
    const frozen = JSON.stringify({ cfg, caps });
    const none = applyBrandKit(cfg, caps, kit, { captions: false, watermark: false, texts: false });
    expect(none.changes).toEqual([]);
    expect(none.cfg).toBe(cfg);
    const all = applyBrandKit(cfg, caps, kit, { captions: true, watermark: true, texts: true });
    expect(all.changes.map((c) => c.what)).toEqual(["captions", "watermark", "texts"]);
    expect(all.cfg.watermark).toMatchObject({ mediaId: LOGO, position: "tl", size: 0.2, opacity: 0.7 });
    expect(all.cfg.texts![0]).toMatchObject({ font: "inter", color: "#ff0000", text: "Oi", startS: 0, endS: 2 });
    // altura: a do projeto, só subindo o necessário para sair da área coberta pela interface da rede do kit
    expect(all.caps!.style.y).toBeLessThanOrEqual(caps.style.y);
    expect(all.caps!.style.y).toBeLessThanOrEqual(1 - SAFE_ZONES.tiktok.bottom);
    expect(JSON.stringify({ cfg, caps })).toBe(frozen);
    // reaplicar não muda nada (idempotente)
    expect(applyBrandKit(all.cfg, all.caps, kit, { captions: true, watermark: true, texts: true }).changes).toEqual([]);
    // sem logotipo ou com marca desligada: não mexe na marca-d'água
    expect(brandWatermark({ ...kit, logoMediaId: null })).toBeNull();
    expect(brandWatermark({ ...kit, watermark: { ...kit.watermark, enabled: false } })).toBeNull();
  });

  it("Auto Clips e edição em massa: kit opcional; sem kit o resultado é idêntico ao anterior", () => {
    const base = { candidate: { startS: 0, endS: 5, title: "x" }, mediaId: "m", sourceDurationS: 10, destination: "reels" as const, captions: { segments: [{ s: 0, e: 2, t: "Olá" }], language: "pt" as const, preset: "classic" as const } };
    const plain = buildClipProject(base);
    expect(buildClipProject({ ...base, brand: null })).toEqual(plain);
    const branded = buildClipProject({ ...base, brand: kit });
    expect(branded.captions!.style).toMatchObject({ font: "inter", emphasis: "#ffd400", y: 0.68 });
    // o destino manda na zona segura (Reels), não a rede padrão do kit
    const z = SAFE_ZONES.instagram_reels;
    expect(branded.captions!.style.maxWidth).toBeLessThanOrEqual(1 - 2 * Math.max(z.left, z.right) + 1e-9);
    expect(branded.config.watermark?.mediaId).toBe(LOGO);
    const media = { id: "99999999-2222-4333-8444-555555555555", name: "v", durationS: 10 };
    const b0 = buildBulkStudio(media, DEFAULT_BULK_PRESET, [{ s: 0, e: 2, t: "Olá" }]);
    expect(buildBulkStudio(media, DEFAULT_BULK_PRESET, [{ s: 0, e: 2, t: "Olá" }], null)).toEqual(b0);
    const b1 = buildBulkStudio(media, DEFAULT_BULK_PRESET, [{ s: 0, e: 2, t: "Olá" }], kit);
    expect(b1.captions!.style.font).toBe("inter");
    expect(b1.config.watermark?.mediaId).toBe(LOGO);
  });
});
