/**
 * Formatos de data/hora padronizados (pt-BR). Listas e tabelas usam "dd/mm/aaaa, hh:mm" no fuso do workspace;
 * telas de calendário mantêm formatos próprios (dia da semana, mês por extenso), que são parte do layout.
 */
export const dateTimeFormat = (timeZone?: string) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone });
export const dateFormat = (timeZone?: string) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone });

/** Data e hora de um ISO; nulo/ inválido → "—" (nunca "Invalid Date"). */
export function formatDateTime(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : dateTimeFormat(timeZone).format(d);
}

/** Só a data de um ISO; nulo/ inválido → "—". */
export function formatDate(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : dateFormat(timeZone).format(d);
}
