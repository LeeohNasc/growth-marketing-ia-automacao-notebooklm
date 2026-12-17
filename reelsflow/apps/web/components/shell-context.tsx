"use client";
import { createContext, useContext } from "react";

/** Dados do workspace atual que a casca precisa (barra superior, contadores do menu). Fornecido pelo layout. */
export type Shell = {
  slug: string;
  canCreate: boolean;
  unread: number;
  /** Publicações com falha definitiva, aguardando revisão ou com resultado incerto (mesmo critério do Início). */
  problems: number;
  /** Contas que precisam de reconexão ou estão pausadas. */
  accountsAttention: number;
};

const Ctx = createContext<Shell | null>(null);

export function ShellProvider({ value, children }: { value: Shell; children: React.ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useShell(): Shell | null {
  return useContext(Ctx);
}
