/** Registro das fontes da Creative Library (sem dependências: usado por textos, legendas e Card Editorial). */
/**
 * Biblioteca de fontes (Creative Library V1.0): 15 famílias OFL 1.1 servidas pelo app, todas com os acentos do
 * português conferidos glifo a glifo (arquivos e licenças em apps/web/public/fonts/studio/LICENSES.md).
 * Compartilhada pelos textos e legendas do Editor de vídeo, do Auto Clips, da Tela Dividida e pelo Card Editorial.
 */
export const FONT_CATEGORIES = [
  { id: "sans", label: "Sem serifa" },
  { id: "impact", label: "Impacto" },
  { id: "serif", label: "Serifada" },
  { id: "hand", label: "Manuscrita" },
] as const;
export type FontCategory = (typeof FONT_CATEGORIES)[number]["id"];

export const STUDIO_FONTS = {
  inter: { family: "Inter", label: "Inter", weights: [400, 700, 900], category: "sans" },
  montserrat: { family: "Montserrat", label: "Montserrat", weights: [400, 700, 900], category: "sans" },
  poppins: { family: "Poppins", label: "Poppins", weights: [400, 700, 900], category: "sans" },
  nunito: { family: "Nunito", label: "Nunito", weights: [400, 700, 900], category: "sans" },
  bebas: { family: "Bebas Neue", label: "Bebas Neue", weights: [400], category: "impact" },
  anton: { family: "Anton", label: "Anton", weights: [400], category: "impact" },
  oswald: { family: "Oswald", label: "Oswald", weights: [400, 700], category: "impact" },
  archivo_black: { family: "Archivo Black", label: "Archivo Black", weights: [400], category: "impact" },
  bungee: { family: "Bungee", label: "Bungee", weights: [400], category: "impact" },
  bangers: { family: "Bangers", label: "Bangers", weights: [400], category: "impact" },
  playfair: { family: "Playfair Display", label: "Playfair Display", weights: [400, 700, 900], category: "serif" },
  crimson: { family: "Crimson Pro", label: "Crimson Pro", weights: [400, 700, 900], category: "serif" },
  caveat: { family: "Caveat", label: "Caveat", weights: [400, 700], category: "hand" },
  great_vibes: { family: "Great Vibes", label: "Great Vibes", weights: [400], category: "hand" },
  pacifico: { family: "Pacifico", label: "Pacifico", weights: [400], category: "hand" },
} as const satisfies Record<string, { family: string; label: string; weights: readonly number[]; category: FontCategory }>;
export type StudioFontId = keyof typeof STUDIO_FONTS;
export const STUDIO_FONT_IDS = Object.keys(STUDIO_FONTS) as StudioFontId[];
