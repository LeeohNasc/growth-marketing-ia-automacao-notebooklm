/**
 * Creative Experience V6.0 — objetivos de uso (opcionais) e atalhos personalizados.
 * Não são "8 sistemas": é só uma ORDEM de atalhos sobre as MESMAS telas existentes. Cada atalho aponta para uma rota
 * que já existe e exige a mesma permissão da tela; o filtro por papel/plano é feito aqui (e a tela continua conferindo
 * no servidor). Nada aqui libera recurso, muda cota ou inventa métrica.
 */
import { can, type WorkspaceRole } from "../roles";

export const USER_GOALS = ["clipper", "dark_channel", "social_media", "agency", "podcaster", "influencer", "youtuber", "infoproducer"] as const;
export type UserGoal = (typeof USER_GOALS)[number];

export const GOAL_LABEL: Record<UserGoal, string> = {
  clipper: "Clipador profissional",
  dark_channel: "Criador de canal dark",
  social_media: "Social media",
  agency: "Agência de marketing",
  podcaster: "Podcaster",
  influencer: "Influenciador digital",
  youtuber: "YouTuber",
  infoproducer: "Infoprodutor",
};
export const GOAL_HINT: Record<UserGoal, string> = {
  clipper: "Cortes automáticos, edição e exportação em lote",
  dark_channel: "Produção em massa, identidade visual e agendamento",
  social_media: "Calendário, campanhas, publicações e resultados",
  agency: "Workspaces, marcas, equipe e planejamento",
  podcaster: "Biblioteca, cortes de episódios e legendas",
  influencer: "Criação rápida, edição e agendamento",
  youtuber: "Reaproveitar vídeos e criar Shorts",
  infoproducer: "Conteúdo educativo, identidade visual e campanhas",
};

export type ShortcutId =
  | "auto_clips" | "studio" | "batch_export" | "bulk_edit" | "upload" | "library" | "brand" | "quick_post" | "plan_batch"
  | "calendar" | "campaigns" | "queue" | "analytics" | "team" | "new_workspace" | "switch_workspace" | "captions" | "templates";

export type ShortcutIcon = "scissors" | "clapperboard" | "layers" | "upload" | "folder" | "palette" | "send" | "calendar" | "megaphone" | "list" | "chart" | "users" | "building" | "captions" | "template";

export type Shortcut = {
  id: ShortcutId;
  /** relativo a /w/<slug>/; começando com "/" é absoluto (telas da conta) */
  path: string;
  label: string;
  hint: string;
  icon: ShortcutIcon;
  /** mesma permissão que a tela exige */
  needs: "viewWorkspace" | "editContent" | "approveContent" | "manageMembers";
};

export const SHORTCUTS: Record<ShortcutId, Shortcut> = {
  auto_clips: { id: "auto_clips", path: "create/clips", label: "Cortes automáticos", hint: "Transforme um vídeo longo em cortes verticais com legenda.", icon: "scissors", needs: "editContent" },
  studio: { id: "studio", path: "create", label: "Editar no Studio", hint: "Abra ou crie um projeto: cortes, texto, cor e áudio.", icon: "clapperboard", needs: "editContent" },
  batch_export: { id: "batch_export", path: "create/export", label: "Exportação em lote", hint: "Gere até 10 vídeos de uma vez, um por vez, com o seu kit.", icon: "layers", needs: "editContent" },
  bulk_edit: { id: "bulk_edit", path: "library?view=list", label: "Produção em massa", hint: "Na Biblioteca, selecione vários vídeos e use “Edição em massa”.", icon: "layers", needs: "editContent" },
  upload: { id: "upload", path: "library?enviar=1", label: "Importar vídeos", hint: "Envie MP4 ou MOV para a Biblioteca.", icon: "upload", needs: "editContent" },
  library: { id: "library", path: "library", label: "Biblioteca", hint: "Seus vídeos, imagens e áudios, com busca e tags.", icon: "folder", needs: "viewWorkspace" },
  brand: { id: "brand", path: "brand", label: "Identidade visual", hint: "Kit da marca: logotipo, cores, fontes e legendas.", icon: "palette", needs: "editContent" },
  quick_post: { id: "quick_post", path: "create/quick", label: "Publicação rápida", hint: "Escolha o vídeo, escreva a legenda e agende.", icon: "send", needs: "editContent" },
  plan_batch: { id: "plan_batch", path: "create/batch", label: "Planejar em lote", hint: "Distribua vários vídeos no calendário de uma vez.", icon: "layers", needs: "editContent" },
  calendar: { id: "calendar", path: "calendar", label: "Calendário", hint: "Veja o que está planejado e agendado.", icon: "calendar", needs: "viewWorkspace" },
  campaigns: { id: "campaigns", path: "campaigns", label: "Campanhas", hint: "Agrupe publicações por objetivo ou lançamento.", icon: "megaphone", needs: "viewWorkspace" },
  queue: { id: "queue", path: "queue", label: "Publicações", hint: "Fila, problemas e o que já foi ao ar.", icon: "list", needs: "viewWorkspace" },
  analytics: { id: "analytics", path: "analytics", label: "Resultados", hint: "Métricas reais das contas conectadas.", icon: "chart", needs: "viewWorkspace" },
  team: { id: "team", path: "team", label: "Equipe", hint: "Convide pessoas e defina papéis.", icon: "users", needs: "manageMembers" },
  new_workspace: { id: "new_workspace", path: "/onboarding", label: "Novo workspace", hint: "Um workspace por cliente mantém marcas e contas separadas.", icon: "building", needs: "viewWorkspace" },
  switch_workspace: { id: "switch_workspace", path: "/w", label: "Trocar de workspace", hint: "Alterne entre os clientes que você atende.", icon: "building", needs: "viewWorkspace" },
  captions: { id: "captions", path: "create", label: "Legendas", hint: "No Studio, abra o projeto e use a aba Legendas (importe SRT ou use a transcrição salva).", icon: "captions", needs: "editContent" },
  templates: { id: "templates", path: "templates", label: "Modelos de publicação", hint: "Legendas e hashtags prontas para reutilizar.", icon: "template", needs: "editContent" },
};

/** Ordem de prioridade por objetivo (somente telas existentes). Dica específica opcional por objetivo. */
export const GOAL_SHORTCUTS: Record<UserGoal, { id: ShortcutId; hint?: string; label?: string }[]> = {
  clipper: [{ id: "auto_clips" }, { id: "studio" }, { id: "batch_export" }, { id: "library" }],
  dark_channel: [{ id: "bulk_edit" }, { id: "brand" }, { id: "batch_export" }, { id: "plan_batch" }, { id: "calendar" }],
  social_media: [{ id: "calendar" }, { id: "campaigns" }, { id: "quick_post" }, { id: "queue" }, { id: "analytics" }],
  agency: [{ id: "switch_workspace" }, { id: "new_workspace" }, { id: "brand" }, { id: "team" }, { id: "plan_batch" }, { id: "calendar" }],
  podcaster: [{ id: "upload", hint: "Envie o episódio (até 50 MB por arquivo)." }, { id: "library" }, { id: "auto_clips", label: "Cortes de episódios" }, { id: "captions" }],
  influencer: [{ id: "quick_post", label: "Criação rápida" }, { id: "studio" }, { id: "calendar", label: "Agendamentos" }],
  youtuber: [{ id: "auto_clips", label: "Shorts a partir de vídeos", hint: "Escolha um vídeo longo da Biblioteca e gere cortes 9:16." }, { id: "upload" }, { id: "studio" }, { id: "batch_export" }],
  infoproducer: [{ id: "auto_clips", label: "Reaproveitar aulas", hint: "Transforme aulas e lives em cortes curtos com legenda." }, { id: "brand" }, { id: "campaigns" }, { id: "batch_export" }],
};

/** Atalhos de quem não escolheu objetivo: os mesmos que o Início já mostrava (compatibilidade). */
export const DEFAULT_SHORTCUTS: ShortcutId[] = ["quick_post", "plan_batch", "studio", "library"];

export type ExperienceContext = {
  role: WorkspaceRole;
  /** assentos do plano (null = desconhecido → não mostra Equipe como ação de convite) */
  seats: number | null;
  /** quantos workspaces a pessoa tem */
  workspaceCount: number;
};

export function normalizeGoals(raw: unknown): UserGoal[] {
  if (!Array.isArray(raw)) return [];
  const out: UserGoal[] = [];
  for (const g of raw) if (typeof g === "string" && (USER_GOALS as readonly string[]).includes(g) && !out.includes(g as UserGoal)) out.push(g as UserGoal);
  return out;
}

export function shortcutAllowed(s: Shortcut, ctx: ExperienceContext): boolean {
  if (!can(ctx.role, s.needs)) return false;
  if (s.id === "team" && !(ctx.seats != null && ctx.seats > 1)) return false; // plano de 1 assento: sem convite
  if (s.id === "switch_workspace" && ctx.workspaceCount < 2) return false;
  return true;
}

export type PersonalShortcut = Shortcut & { goals: UserGoal[] };

/**
 * Junta as listas dos objetivos escolhidos alternando entre eles (o 1º de cada, depois o 2º…), sem repetir telas
 * e só com o que o papel/plano permite. Sem objetivo: os atalhos padrão de sempre.
 */
export function personalizedShortcuts(goals: readonly UserGoal[], ctx: ExperienceContext, max = 6): PersonalShortcut[] {
  type Entry = { id: ShortcutId; label?: string; hint?: string; goal: UserGoal | null };
  const lists: Entry[][] = goals.length ? goals.map((g) => GOAL_SHORTCUTS[g].map((x) => ({ ...x, goal: g }))) : [DEFAULT_SHORTCUTS.map((id) => ({ id, goal: null }))];
  const out: PersonalShortcut[] = [];
  const longest = Math.max(...lists.map((l) => l.length));
  for (let i = 0; i < longest && out.length < max; i++) {
    for (const l of lists) {
      const e = l[i];
      if (!e) continue;
      const base = SHORTCUTS[e.id];
      if (!shortcutAllowed(base, ctx)) continue;
      const existing = out.find((x) => x.id === e.id);
      if (existing) {
        if (e.goal && !existing.goals.includes(e.goal)) existing.goals.push(e.goal);
        continue;
      }
      if (out.length >= max) break;
      // com um único objetivo, usa o rótulo/dica específicos dele; com vários, o rótulo neutro da tela
      const specific = goals.length === 1 ? { label: e.label ?? base.label, hint: e.hint ?? base.hint } : {};
      out.push({ ...base, ...specific, goals: e.goal ? [e.goal] : [] });
    }
  }
  return out;
}

export type JourneyStepId = "import" | "create" | "edit" | "review" | "export" | "schedule" | "analyze";
export type JourneyStep = { id: JourneyStepId; label: string; path: string; hint: string; needs: Shortcut["needs"]; done: boolean | null };

/** Progresso que o banco consegue afirmar; o que não tem sinal confiável fica null (sem marca). */
export type JourneyProgress = { media: boolean; projects: boolean; exported: boolean; scheduled: boolean };

/** Importar → Criar → Editar → Revisar → Exportar → Agendar → Analisar, sobre as telas existentes. */
export function journeySteps(ctx: ExperienceContext, p: JourneyProgress): JourneyStep[] {
  const all: JourneyStep[] = [
    { id: "import", label: "Importar", path: "library?enviar=1", hint: "Envie vídeos para a Biblioteca", needs: "editContent", done: p.media },
    { id: "create", label: "Criar", path: "create/clips", hint: "Cortes automáticos ou um projeto no Studio", needs: "editContent", done: p.projects },
    { id: "edit", label: "Editar", path: "create", hint: "Ajuste no Studio", needs: "editContent", done: null },
    { id: "review", label: "Revisar", path: "calendar?view=list&status=planned", hint: "Planejados aguardando aprovação", needs: "viewWorkspace", done: null },
    { id: "export", label: "Exportar", path: "create/export", hint: "Um ou vários vídeos para a Biblioteca", needs: "editContent", done: p.exported },
    { id: "schedule", label: "Agendar", path: "create/quick", hint: "Publicação rápida (editores criam rascunhos para aprovação)", needs: "editContent", done: p.scheduled },
    { id: "analyze", label: "Analisar", path: "analytics", hint: "Resultados reais das contas", needs: "viewWorkspace", done: null },
  ];
  return all.filter((s) => can(ctx.role, s.needs));
}

/** Rótulo curto dos objetivos para títulos ("Clipador profissional e mais 1"). */
export function goalsSummary(goals: readonly UserGoal[]): string {
  if (!goals.length) return "";
  return goals.length === 1 ? GOAL_LABEL[goals[0]!] : `${GOAL_LABEL[goals[0]!]} e mais ${goals.length - 1}`;
}
