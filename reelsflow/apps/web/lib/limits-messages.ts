/** Mensagens para erros "plan limit: X" do banco. */
export const PLAN_LIMIT_MESSAGES: Record<string, string> = {
  seats: "O plano atual não permite mais membros. Ajuste o plano em Plano e faturamento.",
  videos: "Limite de vídeos do plano atingido. Exclua vídeos ou ajuste o plano.",
  storage_bytes: "Limite de armazenamento do plano atingido. Exclua arquivos da Biblioteca para liberar espaço.",
  // migration 51: tetos da infraestrutura atual (independentes do plano)
  infra_storage_workspace: "Este espaço de trabalho atingiu o limite de armazenamento da fase beta (200 MB). Exclua vídeos da Biblioteca para liberar espaço.",
  infra_storage_global: "O armazenamento do serviço está cheio no momento. Exclua arquivos que não usa mais ou tente novamente mais tarde.",
  accounts_per_platform: "O plano atual não permite mais contas nesta rede.",
  social_accounts: "O plano atual não permite mais contas conectadas. Desconecte uma conta ou ajuste o plano.",
  publications_month: "Limite de publicações do mês atingido. Ajuste o plano ou agende para o próximo mês.",
  uploads_month: "Limite de envios do mês atingido. Ajuste o plano para enviar mais arquivos.",
  video_processing_minutes_month: "Limite de processamento de vídeo do mês atingido.",
  ai_credits_month: "Os créditos de IA do mês acabaram.",
  reports_exports_month: "Limite de exportação de relatórios do mês atingido.",
};

/** Código do limite ("storage_bytes", "infra_storage_workspace"...) ou null. */
export function planLimitCode(message: string | undefined | null): string | null {
  return message?.match(/plan limit: (\w+)/)?.[1] ?? null;
}

export function planLimitMessage(message: string | undefined | null): string | null {
  const m = message?.match(/plan limit: (\w+)/);
  return m ? (PLAN_LIMIT_MESSAGES[m[1]!] ?? "Limite do plano atingido.") : null;
}
