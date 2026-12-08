"use client";
import { createContext, useContext } from "react";

/** Dados do workspace atual que os cabeçalhos de página precisam (ações globais). Fornecido pelo layout. */
export type Shell = { slug: string; canCreate: boolean; unread: number };

const Ctx = createContext<Shell | null>(null);

export function ShellProvider({ value, children }: { value: Shell; children: React.ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useShell(): Shell | null {
  return useContext(Ctx);
}
