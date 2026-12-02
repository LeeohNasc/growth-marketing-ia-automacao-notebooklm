/** Mensagens para erros "plan limit: X" do banco. */
export const PLAN_LIMIT_MESSAGES: Record<string, string> = {
  seats: "O plano atual não permite mais membros. Ajuste o plano em Plano e faturamento.",
  videos: "Limite de vídeos do plano atingido. Exclua vídeos ou ajuste o plano.",
  storage_bytes: "Limite de armazenamento do plano atingido.",
  accounts_per_platform: "O plano atual não permite mais contas nesta rede.",
  social_accounts: "O plano atual não permite mais contas conectadas. Desconecte uma conta ou ajuste o plano.",
  publications_month: "Limite de publicações do mês atingido. Ajuste o plano ou agende para o próximo mês.",
  uploads_month: "Limite de envios do mês atingido. Ajuste o plano para enviar mais arquivos.",
  video_processing_minutes_month: "Limite de processamento de vídeo do mês atingido.",
  ai_credits_month: "Os créditos de IA do mês acabaram.",
  reports_exports_month: "Limite de exportação de relatórios do mês atingido.",
};

export function planLimitMessage(message: string | undefined | null): string | null {
  const m = message?.match(/plan limit: (\w+)/);
  return m ? (PLAN_LIMIT_MESSAGES[m[1]!] ?? "Limite do plano atingido.") : null;
}
