"use client";
import { createContext, useContext } from "react";
import { DEFAULT_LOCALE, messagesFor, type Locale, type Messages } from "@/lib/i18n";

const I18nContext = createContext<Locale>(DEFAULT_LOCALE);

/** O servidor decide o idioma (cookie) e o repassa; os dicionários são importados aqui, sem serializar funções. */
export function I18nProvider({ locale, children }: { locale: Locale; children: React.ReactNode }) {
  return <I18nContext.Provider value={locale}>{children}</I18nContext.Provider>;
}

export function useI18n(): { locale: Locale; t: Messages } {
  const locale = useContext(I18nContext);
  return { locale, t: messagesFor(locale) };
}
