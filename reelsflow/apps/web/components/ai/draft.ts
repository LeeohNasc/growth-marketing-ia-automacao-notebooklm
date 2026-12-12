"use client";
/**
 * Passa um rascunho gerado pela IA (ex.: item do calendário editorial) para o Composer, SÓ no navegador da pessoa
 * (sessionStorage, expira em 10 min). O Composer apenas preenche a legenda: escolher mídia, conta e horário e
 * confirmar continua sendo ação da pessoa.
 */
const KEY = "zellon.ai.draft";

export function putAiDraft(text: string) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ text: text.slice(0, 2200), at: Date.now() }));
  } catch {
    /* navegador sem armazenamento: o botão Copiar continua disponível */
  }
}

export function takeAiDraft(): string | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    sessionStorage.removeItem(KEY);
    const { text, at } = JSON.parse(raw) as { text?: unknown; at?: unknown };
    if (typeof text !== "string" || typeof at !== "number" || Date.now() - at > 10 * 60_000) return null;
    return text;
  } catch {
    return null;
  }
}
