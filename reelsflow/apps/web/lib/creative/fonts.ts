/**
 * Creative Library — arquivos das 15 fontes (OFL 1.1, servidas pelo próprio app em /fonts) e carregamento sob demanda.
 * Usado pelos textos e legendas do Editor de vídeo/Auto Clips, pela Tela Dividida e pelo Card Editorial: a prévia e o
 * arquivo final esperam a MESMA fonte carregar e nunca trocam de fonte em silêncio. Cada peso só é baixado quando usado.
 */
import { STUDIO_FONTS, type StudioFontId } from "@reelsflow/domain";
import { ensureCardFonts } from "@/lib/editorial/fonts";

type Face = { url: string; weight: string; format: "truetype" | "woff2" };
const woff = (slug: string, weights: readonly number[]): Face[] => weights.map((w) => ({ url: `/fonts/studio/${slug}-${w}.woff2`, weight: String(w), format: "woff2" }));

export const FONT_FILES: Record<Exclude<StudioFontId, "inter">, Face[]> = {
  montserrat: [{ url: "/fonts/studio/Montserrat-wght.ttf", weight: "100 900", format: "truetype" }],
  bebas: [{ url: "/fonts/studio/BebasNeue-Regular.ttf", weight: "400", format: "truetype" }],
  anton: [{ url: "/fonts/studio/Anton-Regular.ttf", weight: "400", format: "truetype" }],
  playfair: [{ url: "/fonts/studio/PlayfairDisplay-wght.ttf", weight: "400 900", format: "truetype" }],
  poppins: woff("poppins", [400, 700, 900]),
  nunito: woff("nunito", [400, 700, 900]),
  oswald: woff("oswald", [400, 700]),
  archivo_black: woff("archivo-black", [400]),
  bungee: woff("bungee", [400]),
  bangers: woff("bangers", [400]),
  crimson: woff("crimson-pro", [400, 700, 900]),
  caveat: woff("caveat", [400, 700]),
  great_vibes: woff("great-vibes", [400]),
  pacifico: woff("pacifico", [400]),
};

const loading = new Map<string, Promise<void>>();

/** Carrega a família (ou só um peso, se informado). Falha = rejeita; a próxima chamada tenta de novo. */
export function loadFont(id: StudioFontId, weight?: number): Promise<void> {
  if (id === "inter") return ensureCardFonts();
  const faces = FONT_FILES[id].filter((f) => weight === undefined || f.weight.includes(" ") || f.weight === String(weight));
  const list = faces.length ? faces : FONT_FILES[id];
  return Promise.all(
    list.map((f) => {
      let p = loading.get(f.url);
      if (!p) {
        p = (async () => {
          const face = new FontFace(STUDIO_FONTS[id].family, `url(${f.url}) format('${f.format}')`, { weight: f.weight, style: "normal" });
          document.fonts.add(face);
          await face.load();
        })().catch((e) => {
          loading.delete(f.url);
          throw e;
        });
        loading.set(f.url, p);
      }
      return p;
    }),
  ).then(() => undefined);
}

/** Fontes do Card Editorial: Inter (nome, @, reserva de emoji) + a fonte da manchete, se escolhida. */
export async function ensureCardStyleFonts(style: { headlineFont?: StudioFontId } | null | undefined): Promise<void> {
  if (typeof document === "undefined" || typeof FontFace === "undefined") return;
  await ensureCardFonts();
  const id = style?.headlineFont;
  if (id && id !== "inter") {
    await loadFont(id, 400);
    if (!document.fonts.check(`400 40px "${STUDIO_FONTS[id].family}"`, "Ação")) throw new Error(`A fonte ${STUDIO_FONTS[id].label} não está disponível.`);
  }
}
