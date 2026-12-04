"use client";
import { ThemeProvider as NextThemesProvider } from "next-themes";
import type * as React from "react";

/** Tema: claro, escuro ou do sistema (padrão). A escolha fica salva no navegador (next-themes → localStorage). */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemesProvider attribute="class" defaultTheme="system" enableSystem storageKey="criaflow-theme" disableTransitionOnChange>
      {children}
    </NextThemesProvider>
  );
}
