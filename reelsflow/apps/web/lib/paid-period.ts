/** Período pago restante de uma assinatura já cancelada (exibido antes da exclusão de conta). */
export type PaidPeriod = { name: string; paidUntil: string | null };

export function formatPaidUntil(iso: string | null): string {
  if (!iso) return "o fim do período contratado";
  return new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Sao_Paulo" }).format(new Date(iso));
}
