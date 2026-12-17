export const CAMPAIGN_STATUS = {
  draft: { label: "Rascunho", variant: "secondary" },
  active: { label: "Ativa", variant: "success" },
  paused: { label: "Pausada", variant: "warning" },
  completed: { label: "Concluída", variant: "outline" },
  archived: { label: "Arquivada", variant: "outline" },
} as const;

/** Rótulo da campanha. "Concluída" só quando algo foi publicado: uma campanha encerrada com tudo cancelado ou com falha
 * (ex.: Publicação rápida cancelada) não é sucesso. `summary` = contagem por situação gravada na conclusão. */
export function campaignStatusView(status: keyof typeof CAMPAIGN_STATUS, summary: unknown): { label: string; variant: (typeof CAMPAIGN_STATUS)[keyof typeof CAMPAIGN_STATUS]["variant"] } {
  if (status === "completed" && summary && typeof summary === "object" && !Array.isArray(summary)) {
    const published = Number((summary as Record<string, unknown>).published ?? 0);
    if (!(published > 0)) return { label: "Encerrada sem publicações", variant: "outline" };
  }
  return CAMPAIGN_STATUS[status];
}

export const NOTIFICATION_LABELS: Record<string, string> = {
  "upload.completed": "Upload concluído",
  "upload.failed": "Upload com falha",
  "campaign.started": "Campanha iniciada",
  "campaign.completed": "Campanha concluída",
  "publication.published": "Publicação realizada",
  "publication.failed": "Publicação com erro",
  "publication.late": "Publicação atrasada enviada para revisão",
  "publication.needs_review": "Publicação requer revisão",
  "account.disconnected": "Conta desconectada",
  "account.token_expiring": "Autorização expirando",
  "queue.low": "Pouco conteúdo na fila",
  "plan.limit_reached": "Limite do plano atingido",
  "system.worker_stalled": "Processamento de publicações interrompido (as vencidas aguardam)",
};

/** Avisos que também podem ir por e-mail (mesma lista do banco: app.email_worthy). */
export const EMAIL_NOTIFICATION_TYPES = [
  "publication.failed",
  "publication.needs_review",
  "publication.late",
  "account.disconnected",
  "account.token_expiring",
  "system.worker_stalled",
  "upload.failed",
  "plan.limit_reached",
] as const;

export const REVIEW_REASONS: Record<string, string> = {
  late: "Passou do horário além da tolerância (ex.: sistema indisponível).",
  uncertain_unresolved: "Não foi possível confirmar na plataforma se foi publicado.",
  reconcile_failed: "Não foi possível consultar a plataforma para confirmar se foi publicado. Verifique na rede antes de tentar de novo.",
  scheduled_time_passed_before_activation: "O horário passou antes da ativação da campanha.",
};

export const ERROR_CLASS_LABELS: Record<string, string> = {
  transient: "Falha temporária da plataforma",
  rate_limited: "Limite de requisições",
  auth: "Autorização da conta",
  permanent: "Rejeitado pela plataforma",
  timeout: "Tempo esgotado",
  unknown: "Erro desconhecido",
  media_unavailable: "Vídeo excluído ou indisponível",
  lease_expired: "Processamento interrompido",
};

/**
 * O que o usuário vê quando uma publicação dá erro: o que aconteceu e o que fazer, sem jargão.
 * O detalhe técnico (classe + mensagem da plataforma) continua disponível em "Detalhes técnicos".
 */
export const FRIENDLY_ERRORS: Record<string, string> = {
  transient: "A rede social falhou por um instante. Vamos tentar de novo automaticamente.",
  rate_limited: "O Instagram pediu para esperar um pouco. Vamos tentar de novo automaticamente.",
  auth: "Não conseguimos publicar. Verifique a conexão da conta em Configurações → Contas.",
  permanent: "O Instagram recusou esta publicação. Confira o vídeo e a legenda e tente de novo.",
  timeout: "A rede social demorou a responder. Vamos confirmar se saiu antes de tentar de novo.",
  unknown: "Não conseguimos publicar. Tente de novo; se continuar, fale com o suporte.",
  media_unavailable: "O vídeo foi excluído ou não está mais disponível. Escolha outro vídeo.",
  lease_expired: "O envio foi interrompido. Vamos retomar automaticamente.",
};
export const friendlyError = (cls: string | null | undefined) => (cls ? (FRIENDLY_ERRORS[cls] ?? FRIENDLY_ERRORS.unknown!) : null);

/** Publicação rápida = campanha de 1 item criada pelo Composer (nome começa com este prefixo; ver create/quick/actions.ts). */
export const QUICK_PREFIX = "Publicação rápida";
export const isQuickPublication = (name: string) => name.startsWith(`${QUICK_PREFIX} ·`);

/** Rótulos para listas de filtro: nomes repetidos (ex.: 2 publicações rápidas do mesmo vídeo no mesmo horário)
 * ganham um sufixo curto e estável do id, para serem distinguíveis. */
export function campaignOptionLabels<T extends { id: string; name: string }>(list: T[]): (T & { label: string })[] {
  const count = new Map<string, number>();
  for (const c of list) count.set(c.name, (count.get(c.name) ?? 0) + 1);
  return list.map((c) => ({ ...c, label: (count.get(c.name) ?? 0) > 1 ? `${c.name} · #${c.id.slice(0, 4)}` : c.name }));
}
