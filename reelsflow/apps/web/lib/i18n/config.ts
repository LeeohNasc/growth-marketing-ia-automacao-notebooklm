/**
 * Idiomas da interface (Fase 1: site, entrada e menu do app). O português do Brasil é a língua de origem e o padrão.
 * Não há detecção automática pelo navegador: só a escolha explícita (cookie) muda o idioma, para que ninguém caia
 * numa interface parcialmente traduzida sem ter pedido. As telas internas ainda não traduzidas continuam em português.
 */
export const LOCALES = ["pt-BR", "en", "es"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "pt-BR";
export const LOCALE_COOKIE = "zellon_locale";

export const isLocale = (v: unknown): v is Locale => typeof v === "string" && (LOCALES as readonly string[]).includes(v);

/** Nome de cada idioma escrito no próprio idioma (padrão dos seletores de idioma). */
export const LOCALE_NAMES: Record<Locale, string> = { "pt-BR": "Português", en: "English", es: "Español" };
export const LOCALE_SHORT: Record<Locale, string> = { "pt-BR": "PT", en: "EN", es: "ES" };
export const OG_LOCALE: Record<Locale, string> = { "pt-BR": "pt_BR", en: "en_US", es: "es_ES" };
