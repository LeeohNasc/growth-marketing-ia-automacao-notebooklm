/** Textos de cobrança compartilhados (servidor e cliente). Sem segredos. */

export type CatalogPlan = {
  plan: string;
  name: string;
  audience: string | null;
  tier: number;
  version: number;
  limits: Record<string, number>;
  features: Record<string, boolean>;
  prices: Partial<Record<"month" | "year", { amount: number; currency: string }>>;
};

/** Situação da assinatura em linguagem simples. Nunca trata pagamento não confirmado como pago. */
export const PROVIDER_STATUS: Record<string, { label: string; tone: "success" | "warning" | "destructive" | "muted" }> = {
  active: { label: "Ativa", tone: "success" },
  trialing: { label: "Período de teste", tone: "success" },
  past_due: { label: "Pagamento falhou — acesso mantido enquanto tentamos cobrar de novo", tone: "warning" },
  unpaid: { label: "Não paga — plano suspenso", tone: "destructive" },
  canceled: { label: "Cancelada", tone: "muted" },
  incomplete: { label: "Pagamento pendente — ainda não confirmado", tone: "warning" },
  incomplete_expired: { label: "Pagamento não concluído (expirou)", tone: "muted" },
  paused: { label: "Pausada", tone: "muted" },
};

export const BILLING_ERRORS: Record<string, string> = {
  forbidden: "Somente o proprietário ou um administrador deste workspace pode alterar o plano.",
  in_progress: "Já existe um pagamento sendo aberto para este workspace. Aguarde alguns segundos e tente de novo.",
  price_misconfigured: "O preço deste plano está com problema de configuração. Nada foi cobrado. Avise o suporte.",
  plan_unavailable: "Este plano ainda não está disponível para assinatura.",
  unavailable: "A cobrança não está disponível neste ambiente.",
  provider: "Não foi possível falar com o serviço de pagamento agora. Nada foi cobrado; tente novamente.",
  rate_limited: "Muitas tentativas seguidas. Aguarde um minuto.",
  no_subscription: "Este workspace não tem assinatura para gerenciar.",
  portal: "Não foi possível abrir o gerenciamento da assinatura agora. Tente novamente.",
  not_found: "Workspace não encontrado.",
  invalid_document: "CPF ou CNPJ inválido. Confira os números e tente de novo.",
  busy: "Já existe um pagamento sendo aberto para este workspace. Aguarde alguns segundos e tente de novo.",
};

export const LIMIT_LABELS: Record<string, string> = {
  social_accounts: "Contas sociais (todas as redes)",
  accounts_per_platform: "Contas por rede",
  seats: "Membros e convites",
  workspaces: "Workspaces",
  videos: "Vídeos na biblioteca",
  storage_bytes: "Armazenamento",
  max_upload_bytes: "Tamanho máximo por arquivo",
  publications_month: "Publicações no mês",
  uploads_month: "Envios no mês",
  video_processing_minutes_month: "Processamento de vídeo (min/mês)",
  ai_credits_month: "Créditos de IA no mês",
  reports_exports_month: "Exportações de relatório no mês",
  egress_bytes_month: "Tráfego de vídeos no mês (estimado)",
};

export const FEATURE_LABELS: Record<string, string> = {
  editor_advanced: "Editor avançado",
  split_screen: "Split screen",
  auto_captions: "Legendas automáticas",
  analytics_advanced: "Analytics avançado",
  reports_export: "Exportação de relatórios",
  approvals: "Aprovação de conteúdo",
  ai_assistant: "Assistente de IA",
  ai_clips: "Cortes com IA",
  priority_support: "Suporte prioritário",
};

export const formatMoney = (cents: number, currency = "brl") =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: currency.toUpperCase() });
