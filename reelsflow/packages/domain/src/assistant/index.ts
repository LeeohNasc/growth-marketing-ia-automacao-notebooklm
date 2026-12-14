/**
 * Zellon Assistant — partes determinísticas (sem IA, sem custo): destinos de navegação permitidos, contexto da página,
 * ajuda sobre o produto, escolha do modelo, resumo de conversa e níveis de confirmação.
 * Tudo aqui é usado tanto pelo servidor (atalhos que evitam chamar o modelo) quanto pelas ferramentas.
 */

// ---------------------------------------------------------------------------------------------------------------
// Navegação: só destinos internos conhecidos (o modelo escolhe uma CHAVE; o caminho vem desta tabela).
// ---------------------------------------------------------------------------------------------------------------

export const ASSISTANT_DESTINATIONS = {
  overview: { path: "overview", label: "Início", words: ["inicio", "início", "dashboard", "painel", "resumo", "home"] },
  notifications: { path: "notifications", label: "Avisos", words: ["avisos", "notificacoes", "notificações", "alertas"] },
  calendar: { path: "calendar", label: "Calendário", words: ["calendario", "calendário", "agenda", "agendamentos"] },
  feed: { path: "calendar/feed", label: "Prévia do feed", words: ["previa do feed", "prévia do feed", "feed", "grade"] },
  campaigns: { path: "campaigns", label: "Campanhas e lotes", words: ["campanhas", "campanha", "lotes"] },
  queue: { path: "queue", label: "Fila de publicações", words: ["fila", "publicacoes pendentes", "publicações pendentes", "publicacoes", "publicações", "erros"] },
  history: { path: "history", label: "Publicadas", words: ["publicadas", "historico", "histórico"] },
  library: { path: "library", label: "Biblioteca", words: ["biblioteca", "arquivos", "midias", "mídias", "videos", "vídeos", "uploads"] },
  studio: { path: "create", label: "Studio", words: ["studio", "estudio", "estúdio", "editor de video", "editor de vídeo", "projetos"] },
  templates: { path: "templates", label: "Modelos de publicação", words: ["modelos", "templates"] },
  analytics: { path: "analytics", label: "Resultados", words: ["resultados", "metricas", "métricas", "analytics", "desempenho", "relatorios", "relatórios"] },
  ai: { path: "ai", label: "IA", words: ["assistente", "ia"] },
  ai_plan: { path: "ai/plan", label: "Calendário editorial com IA", words: ["calendario editorial", "calendário editorial", "planejamento editorial"] },
  ai_times: { path: "ai/times", label: "Melhores horários", words: ["melhores horarios", "melhores horários"] },
  accounts: { path: "accounts", label: "Contas conectadas", words: ["conexoes", "conexões", "contas", "conectar", "instagram", "facebook", "tiktok", "youtube", "redes"] },
  settings: { path: "settings", label: "Configurações", words: ["configuracoes", "configurações", "ajustes"] },
  automations: { path: "automations", label: "Automações", words: ["automacoes", "automações", "regras"] },
  billing: { path: "billing", label: "Plano", words: ["plano", "faturamento", "assinatura"] },
  quick: { path: "create/quick", label: "Publicação rápida (Composer)", words: ["composer", "publicacao rapida", "publicação rápida", "novo post", "criar post", "publicar"] },
  batch: { path: "create/batch", label: "Planejar em lote", words: ["planejar em lote", "lote", "varios posts", "vários posts"] },
} as const;

export type AssistantDestination = keyof typeof ASSISTANT_DESTINATIONS;
export const ASSISTANT_DESTINATION_KEYS = Object.keys(ASSISTANT_DESTINATIONS) as AssistantDestination[];

/** Caminho interno seguro para um destino, sempre dentro do workspace atual. */
export function destinationHref(slug: string, key: AssistantDestination): string {
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) throw new Error("slug inválido");
  return `/w/${slug}/${ASSISTANT_DESTINATIONS[key].path}`;
}

const strip = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const NAV_VERBS = /^(?:por favor |pfv )?(?:abr[aei]r?|abre|ir pra|ir para|va para|vai para|quero ir|me leve|me leva|leve me|leva me|mostr[ae]r?|navegar? para|onde (?:vejo|fica|ficam|encontro|esta|estao)|cade|open|go to)\b/;

/**
 * Atalho sem IA para pedidos curtos de navegação ("Abra meu calendário", "Onde vejo minhas campanhas?").
 * Devolve null quando não há certeza: aí a mensagem segue para o modelo.
 */
export function resolveNavigation(text: string): AssistantDestination | null {
  const t = strip(text);
  if (!t || t.length > 80 || !NAV_VERBS.test(t)) return null;
  const rest = t.replace(NAV_VERBS, " ");
  let best: { key: AssistantDestination; len: number } | null = null;
  for (const key of ASSISTANT_DESTINATION_KEYS) {
    for (const w of ASSISTANT_DESTINATIONS[key].words) {
      const ww = strip(w);
      if (new RegExp(`(?:^| )${ww}(?: |$)`).test(rest) && (!best || ww.length > best.len)) best = { key, len: ww.length };
    }
  }
  return best?.key ?? null;
}

// ---------------------------------------------------------------------------------------------------------------
// Contexto da página atual
// ---------------------------------------------------------------------------------------------------------------

export type PageContext = { key: string; label: string; hint: string };

const PAGES: { prefix: string; key: string; label: string; hint: string }[] = [
  { prefix: "overview", key: "overview", label: "Início", hint: "indicadores do workspace, próximas publicações e o que precisa de atenção" },
  { prefix: "notifications", key: "notifications", label: "Avisos", hint: "avisos de falhas, contas e limites" },
  { prefix: "calendar/feed", key: "feed", label: "Prévia do feed", hint: "simulação da grade do perfil; itens futuros podem ser reordenados" },
  { prefix: "calendar", key: "calendar", label: "Calendário", hint: "agendamentos por dia; conteúdos planejados e agendados" },
  { prefix: "campaigns", key: "campaigns", label: "Campanhas", hint: "campanhas e lotes: mídias, contas, horários, ativar/pausar" },
  { prefix: "queue", key: "queue", label: "Fila", hint: "publicações pendentes, em andamento, com erro ou em revisão; reagendar e tentar de novo" },
  { prefix: "history", key: "history", label: "Publicadas", hint: "o que já saiu e o que falhou" },
  { prefix: "library", key: "library", label: "Biblioteca", hint: "envio de vídeos e imagens (MP4, MOV, JPEG), verificação automática e organização" },
  { prefix: "create/quick", key: "composer", label: "Composer (Publicação rápida)", hint: "um conteúdo, um ou mais perfis, legenda e horário" },
  { prefix: "create/batch", key: "batch", label: "Planejar em lote", hint: "vários conteúdos distribuídos em um período; fica planejado até aprovar e agendar" },
  { prefix: "create", key: "studio", label: "Studio", hint: "editor de vídeo (cortar, dividir, música), Split e Card Editorial; o arquivo final vai para a Biblioteca" },
  { prefix: "templates", key: "templates", label: "Modelos de publicação", hint: "configurações reutilizáveis de publicação" },
  { prefix: "analytics", key: "analytics", label: "Resultados", hint: "métricas reais das redes e desempenho das publicações" },
  { prefix: "ai", key: "ai", label: "IA", hint: "assistente, calendário editorial e melhores horários" },
  { prefix: "accounts", key: "accounts", label: "Contas conectadas", hint: "conectar, reconectar e pausar redes sociais" },
  { prefix: "settings", key: "settings", label: "Configurações", hint: "ajustes do workspace e membros" },
  { prefix: "automations", key: "automations", label: "Automações", hint: "regras automáticas e seu registro" },
  { prefix: "billing", key: "billing", label: "Plano", hint: "plano e limites" },
];

/** `page` é o caminho depois de /w/<slug>/ (ex.: "calendar/feed"). Desconhecido → genérico. */
export function pageContext(page: string | null | undefined): PageContext {
  const p = (page ?? "").replace(/^\/+|\/+$/g, "").slice(0, 120);
  const hit = PAGES.find((x) => p === x.prefix || p.startsWith(`${x.prefix}/`));
  return hit ? { key: hit.key, label: hit.label, hint: hit.hint } : { key: "other", label: "Zellon AI", hint: "plataforma de agendamento e criação de conteúdo" };
}

/** Sugestões rápidas por página (botões do widget). */
export function quickSuggestions(pageKey: string, canEdit: boolean): string[] {
  const base: Record<string, string[]> = {
    overview: ["Resuma o que precisa da minha atenção", "Quais são minhas próximas publicações?", "Alguma conexão expirou?"],
    composer: ["Crie uma legenda para este post", "Sugira hashtags relevantes", "Escreva 3 CTAs curtos"],
    calendar: ["Tenho conflitos de horário nos próximos 7 dias?", "O que está agendado para esta semana?", "Como reagendo uma publicação?"],
    feed: ["Como reordeno o feed?", "O que está agendado para esta semana?"],
    campaigns: ["Liste minhas campanhas e o status", "Alguma campanha está incompleta?", "Crie uma campanha de 15 dias"],
    queue: ["Por que minhas publicações estão falhando?", "Quais publicações estão com erro?", "Explique os erros da fila"],
    library: ["Como envio vídeos?", "Quais formatos são aceitos?", "Prepare cinco posts para esta semana"],
    studio: ["O que dá para fazer no Studio?", "Como corto um vídeo?"],
    analytics: ["Resuma meus resultados dos últimos 30 dias", "Compare com o período anterior"],
    accounts: ["Meu Instagram está conectado?", "Como conecto uma conta?", "Por que não consigo publicar?"],
  };
  const list = base[pageKey] ?? ["Como funciona a Zellon?", "Quais funcionalidades estão disponíveis?", "Abra meu calendário"];
  return canEdit ? list : list.filter((s) => !/^(Crie|Prepare)/.test(s));
}

// ---------------------------------------------------------------------------------------------------------------
// Ajuda do produto (fonte única, conferida contra as telas reais). O modelo consulta por ferramenta.
// ---------------------------------------------------------------------------------------------------------------

export const HELP_TOPICS = {
  visao_geral:
    "Zellon AI agenda e publica vídeos e imagens em redes sociais conectadas. Áreas: Início (resumo e pendências), Calendário (inclui Prévia do feed e Campanhas e lotes), Publicações (Fila e Publicadas), Biblioteca, Studio (projetos de vídeo, Split, Card Editorial e Modelos de publicação), Resultados, IA, Contas conectadas e Configurações. O botão Criar abre Publicação rápida e Planejar em lote.",
  conectar_conta:
    "Contas conectadas → Contas: use 'Conectar primeira conta' ou a opção de conectar a rede. Só administradores conectam novas contas. A autorização do Instagram/Facebook depende da liberação da Meta para a conta; se nenhuma opção de conexão aparecer, a conexão é feita pela equipe do Zellon AI. Conta com 'Autorização expirada' precisa ser reconectada nessa mesma tela.",
  publicar:
    "Criar → Publicação rápida (Composer): 1) escolha um item pronto da Biblioteca ou envie um arquivo; 2) escolha um ou mais perfis em 'Onde publicar'; 3) escreva a legenda (hashtags no próprio texto; o botão 'Criar com IA' ajuda); 4) defina o horário. Nada vai ao ar antes do horário. Membros sem permissão de aprovação deixam o conteúdo como planejado.",
  agendar_varios:
    "Criar → Planejar em lote: escolha vários conteúdos, os perfis e o período (dias da semana e horários). O Zellon AI distribui os horários e mostra uma prévia com conflitos. Tudo fica como PLANEJADO até um administrador aprovar e agendar.",
  campanhas:
    "Calendário → Campanhas e lotes: cada campanha distribui um conjunto de mídias automaticamente (mídias prontas → contas e modelo → calendário gerado → revisar → ativar). Campanhas podem ser pausadas, retomadas ou arquivadas.",
  calendario:
    "Calendário: mostra publicações planejadas e agendadas por dia, com filtros de rede e formato. Clique no horário ou em Detalhes para reagendar. A Prévia do feed simula a grade do perfil; itens futuros podem ser reordenados.",
  fila:
    "Publicações → Fila: tudo o que foi, está indo ou vai ao ar. Mostra erros com explicação, permite reagendar, cancelar e 'Tentar novamente'. Publicações em revisão podem já estar no ar: confira na rede antes de tentar de novo ou use 'Marcar como publicada'.",
  biblioteca:
    "Biblioteca: arraste arquivos ou clique para enviar (MP4, MOV e JPEG, vários de uma vez; duplicados são avisados antes do envio). Cada arquivo passa por verificação automática de compatibilidade com as redes antes de ficar pronto para agendar.",
  studio:
    "Studio (Criar conteúdo): editor de vídeo para cortar, dividir e organizar clipes e adicionar música; Split; e Card Editorial. A prévia segue as mesmas regras do arquivo final, os vídeos de origem nunca são alterados e o arquivo final vai para a Biblioteca, pronto para agendar.",
  resultados:
    "Resultados: métricas reais dos conteúdos nas redes (quando a rede fornece) e desempenho operacional das publicações (publicadas, falhas, atrasos). Nada é estimado.",
  ia:
    "IA: Assistente, Calendário editorial com IA (sugestões para 7, 15 ou 30 dias, nada é agendado sem você) e Melhores horários (calculado só com histórico real). No Composer, 'Criar com IA' gera, melhora, adapta e analisa legendas. No Beta há limites diários de uso.",
  automacoes: "Configurações → Automações: regras executadas pelo sistema; toda execução fica registrada.",
  permissoes:
    "Papéis do workspace: leitor (só consulta), editor (cria e planeja conteúdo), administrador (aprova, agenda, conecta contas) e proprietário.",
} as const;
export type HelpTopic = keyof typeof HELP_TOPICS;
export const HELP_TOPIC_KEYS = Object.keys(HELP_TOPICS) as HelpTopic[];

// ---------------------------------------------------------------------------------------------------------------
// Economia: modelo por complexidade e conversa compacta
// ---------------------------------------------------------------------------------------------------------------

const SMART = /\b(campanha|planej|calendario editorial|estrateg|diagnost|por que|porque minhas|analis|compar|organiz)/;

/** Modelo econômico por padrão; o mais capaz só para planejamento, diagnóstico e análise. */
export function assistantTier(text: string): "fast" | "smart" {
  return SMART.test(strip(text)) ? "smart" : "fast";
}

export type ChatTurn = { role: "user" | "assistant"; text: string };

/**
 * Mantém as últimas `keep` mensagens e condensa as anteriores num resumo determinístico (só os pedidos do usuário,
 * encurtados) — sem chamar o modelo. Respostas antigas do assistente são cortadas: a última fica com até
 * `lastAssistantChars` caracteres e as anteriores com até `olderAssistantChars` (o histórico vai em TODA chamada e
 * em todo passo com ferramenta; respostas longas eram a segunda maior fonte de tokens).
 */
export function compactConversation(
  turns: ChatTurn[],
  keep = 6,
  opts: { lastAssistantChars?: number; olderAssistantChars?: number } = {},
): { recent: ChatTurn[]; summary: string | null } {
  const lastMax = opts.lastAssistantChars ?? 700;
  const olderMax = opts.olderAssistantChars ?? 240;
  const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n).trimEnd()}…` : t);
  const kept = turns.length <= keep ? turns : turns.slice(-keep);
  const lastAssistant = kept.map((t) => t.role).lastIndexOf("assistant");
  const recent = kept.map((t, i) => (t.role === "assistant" ? { ...t, text: clip(t.text, i === lastAssistant ? lastMax : olderMax) } : t));
  if (turns.length <= keep) return { recent, summary: null };
  const old = turns.slice(0, turns.length - keep);
  const asks = old
    .filter((t) => t.role === "user")
    .map((t) => t.text.replace(/\s+/g, " ").trim().slice(0, 120))
    .filter(Boolean)
    .slice(-6);
  return { recent, summary: asks.length ? `Pedidos anteriores do usuário: ${asks.map((a) => `"${a}"`).join("; ")}` : null };
}

// ---------------------------------------------------------------------------------------------------------------
// Ações (V3): níveis de confirmação
// ---------------------------------------------------------------------------------------------------------------

export const ASSISTANT_ACTION_KINDS = [
  "create_campaign",
  "update_captions",
  "reschedule",
  "campaign_pause",
  "campaign_resume",
  "campaign_archive",
  "schedule_campaign",
  "retry_jobs",
  "cancel_jobs",
] as const;
export type AssistantActionKind = (typeof ASSISTANT_ACTION_KINDS)[number];

/** Mesmo mapa do banco (app.ai_action_min_level). B = cria/altera dados; C = afeta publicação real ou é irreversível. */
export const ACTION_MIN_LEVEL: Record<AssistantActionKind, "B" | "C"> = {
  create_campaign: "B",
  update_captions: "B",
  reschedule: "B",
  campaign_pause: "B",
  campaign_resume: "C",
  campaign_archive: "C",
  schedule_campaign: "C",
  retry_jobs: "C",
  cancel_jobs: "C",
};

export const CONFIRM_PHRASE = "CONFIRMAR";

// ---------------------------------------------------------------------------------------------------------------
// Calendário: conflitos por espaçamento mínimo da conta
// ---------------------------------------------------------------------------------------------------------------

export type SlotJob = { id: string; accountId: string; scheduledAt: string };

/** Pares de publicações da mesma conta mais próximas que o espaçamento mínimo (minutos) da conta. */
export function findConflicts(jobs: SlotJob[], spacingMinutes: Record<string, number>, max = 20): { a: string; b: string; accountId: string; minutes: number }[] {
  const byAcc = new Map<string, SlotJob[]>();
  for (const j of jobs) byAcc.set(j.accountId, [...(byAcc.get(j.accountId) ?? []), j]);
  const out: { a: string; b: string; accountId: string; minutes: number }[] = [];
  for (const [acc, list] of byAcc) {
    const gap = Math.max(1, spacingMinutes[acc] ?? 0);
    const sorted = [...list].sort((x, y) => Date.parse(x.scheduledAt) - Date.parse(y.scheduledAt));
    for (let i = 1; i < sorted.length; i++) {
      const minutes = (Date.parse(sorted[i]!.scheduledAt) - Date.parse(sorted[i - 1]!.scheduledAt)) / 60_000;
      if (minutes < gap) out.push({ a: sorted[i - 1]!.id, b: sorted[i]!.id, accountId: acc, minutes: Math.round(minutes) });
      if (out.length >= max) return out;
    }
  }
  return out;
}

// ---------- escopo de ferramentas (economia de tokens) ----------
// Cada definição de ferramenta vai em TODA chamada ao modelo. Escrita pura não precisa de nenhuma; perguntas só das de
// leitura; ferramentas de preparo de ação só entram quando o pedido (ou a conversa recente) fala em mudar algo.
// Regra conservadora: na dúvida entre "nenhuma" e "leitura", usa leitura.
const ACTION_RE =
  /\b(paus|retom|arquiv|agend|reagend|cancel|tent(e|ar|a) de novo|reenvi|cri(e|ar|a) (uma |a )?campanha|prepar|organiz|distribu|mova|mover|mude|mudar|alter|atualiz|troqu|trocar|aprov|schedul|reschedul|pause|resume|archive|retry|create (a |the )?campaign|update|move|change|programa|reprogram|crea(r)? (una |la )?campa|actualiz|archiv|reintent|cambi|confirm)/;
const WRITE_RE = /\b(escrev|redija|crie (uma |um )?(legenda|texto|copy|cta)|legenda|hashtag|cta\b|caption|write|escrib|redact|descripci|ideias? de|ideas? (for|para|de)|titulo|roteiro|copy\b|bio\b)/;
const DATA_RE =
  /\b(minha|minhas|meu|meus|fila|campanha|conta|contas|agendad|calendari|metric|resultado|rascunho|biblioteca|publicac|falh|my |queue|campaign|account|draft|scheduled|calendar|results|library|mis |mi |cola|cuenta|borrador|resultados|publicaci)/;

export type AssistantToolScope = "none" | "read" | "all";

export function assistantToolScope(text: string, recentAssistant = ""): AssistantToolScope {
  const t = strip(text);
  if (ACTION_RE.test(t)) return "all";
  // Continuação de uma proposta ("sim", "pode", "ok") depois de o assistente ter oferecido preparar algo.
  if (/\b(prepar|proposta|confirm)/.test(strip(recentAssistant)) && /^(sim|pode|ok|isso|claro|yes|si|vale|go)\b/.test(t)) return "all";
  if (WRITE_RE.test(t) && !DATA_RE.test(t)) return "none";
  return "read";
}


// Grupos de ferramentas por intenção. Cada definição de ferramenta viaja em TODA chamada e em todo passo: mandar só
// as do assunto do pedido é a maior economia de tokens. Sem assunto reconhecido, volta ao conjunto do escopo.
const READ_GROUPS: [RegExp, string[]][] = [
  [/\b(conta|contas|conex|conect|perfil|perfis|account|cuenta|token|reconect)/, ["get_connections"]],
  [/\b(campanh|campaign|campa|lote)/, ["get_campaigns"]],
  [/\b(fila|falh|erro|revis|tentativ|queue|fail|error|cola|fallo|pendente|travad|presa)/, ["get_queue", "get_job_attempts"]],
  [/\b(calend|agend|proxim|semana|conflit|horario|dia livre|calendar|schedul|programad|semana que vem)/, ["get_calendar"]],
  [/\b(metric|resultado|desempenho|alcance|engaj|curtid|visualiz|result|rendimiento|performance|melhor horario)/, ["get_metrics"]],
  [/\b(bibliotec|video|videos|conteudo|midia|library|biblioteca|contenido)/, ["get_library"]],
  [/\b(como (funciona|faco|uso|publico|conecto|agendo|crio)|ajuda|onde fica|how (do|does|can)|help|como (se )?usa|tutorial)/, ["get_help"]],
  [/\b(abr(a|e|ir)|leve|me leve|ir para|va para|open|go to|navegue|mostre a tela)/, ["navigate"]],
];
const ACTION_GROUPS: [RegExp, string[]][] = [
  [/\b(legenda|caption|descripci|texto da public|copy da public)/, ["get_queue", "prepare_caption_updates"]],
  [/\b(reagend|reprogram|reschedul|mude (o )?horario|mudar (o )?horario|mova|mover|trocar (o )?horario|outro horario|adiar|antecip)/, ["get_queue", "get_calendar", "prepare_reschedule"]],
  [/\b(paus|retom|arquiv|pause|resume|archive|reanud|despaus)/, ["get_campaigns", "prepare_campaign_status"]],
  [/\b(aprov|approve|agende (o|a|esse|este|esta|essa) (lote|conteudo|campanha|planejad)|agendar (o|a) (lote|conteudo|campanha))/, ["get_campaigns", "get_calendar", "prepare_schedule_campaign"]],
  [/\b(tent(e|ar|a) de novo|tentar novamente|reenvi|retry|reintent|refaz)/, ["get_queue", "get_job_attempts", "prepare_retry_jobs"]],
  [/\b(cancel)/, ["get_queue", "prepare_cancel_jobs"]],
  [/\b(cri(e|ar|a)\b.*(campanha|lote|calendario)|planej|organiz|distribu|monte|create .*campaign|plan |crea(r)? .*campa|nueva campa)/, ["get_library", "get_connections", "get_calendar", "prepare_campaign"]],
];

/**
 * Ferramentas a enviar para este pedido, dentro do escopo já decidido por `assistantToolScope`.
 * `null` = sem assunto reconhecido (usa todas as do escopo). Nunca acrescenta ferramentas fora do escopo.
 */
export function assistantToolSet(text: string, scope: AssistantToolScope): string[] | null {
  if (scope === "none") return [];
  const t = strip(text);
  const pick = (groups: [RegExp, string[]][]) => groups.filter(([re]) => re.test(t)).flatMap(([, names]) => names);
  if (scope === "all") {
    const act = pick(ACTION_GROUPS);
    if (!act.length) return null;
    return [...new Set([...act, ...pick(READ_GROUPS)])];
  }
  const read = pick(READ_GROUPS);
  return read.length ? [...new Set(read)] : null;
}
