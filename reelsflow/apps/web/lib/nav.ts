import {
  CalendarDays,
  ChartNoAxesColumn,
  Clapperboard,
  CreditCard,
  CircleHelp,
  FolderClosed,
  House,
  Layers,
  ListChecks,
  Megaphone,
  Send,
  Settings,
  Share2,
  Sparkles,
  Users,
  Workflow,
  type LucideIcon,
} from "lucide-react";

/** Uma tela existente dentro de uma área. `path` é relativo a /w/<slug>/ (ex.: "campaigns/new"). */
export type NavSection = { path: string; label: string };

/** Uma área do menu principal. A primeira seção é para onde o item do menu leva. */
export type NavItem = {
  key: string;
  label: string;
  icon: LucideIcon;
  description: string;
  sections: NavSection[];
  /** Grupo do menu lateral: Operação, Criação, Inteligência e Workspace (nessa ordem). */
  group: NavGroup;
  /** Atalho sempre visível logo abaixo do item, para não esconder telas usadas com frequência. */
  shortcut?: { path: string; label: string; icon: LucideIcon };
};

export type NavGroup = "operation" | "creation" | "intelligence" | "workspace";
export const NAV_GROUPS: NavGroup[] = ["operation", "creation", "intelligence", "workspace"];

/**
 * Menu em 4 grupos (missão de UX, dez/2026). Todas as telas continuam nos mesmos endereços (links salvos
 * funcionam); telas relacionadas aparecem como abas dentro da área. Equipe ganhou endereço próprio (/team).
 */
export const NAV_ITEMS: NavItem[] = [
  {
    key: "overview",
    label: "Início",
    icon: House,
    description: "O que precisa da sua ação, próximas publicações e saúde do workspace.",
    group: "operation",
    sections: [
      { path: "overview", label: "Resumo" },
      { path: "notifications", label: "Avisos" },
    ],
  },
  {
    key: "calendar",
    label: "Calendário",
    icon: CalendarDays,
    description: "Planeje, aprove e acompanhe tudo o que vai ao ar.",
    group: "operation",
    sections: [
      { path: "calendar", label: "Calendário" },
      { path: "calendar/feed", label: "Prévia do feed" },
    ],
  },
  {
    key: "campaigns",
    label: "Campanhas",
    icon: Megaphone,
    description: "Campanhas e lotes de publicações, com busca, filtros e arquivadas.",
    group: "operation",
    sections: [{ path: "campaigns", label: "Campanhas e lotes" }],
  },
  {
    key: "queue",
    label: "Publicações",
    icon: ListChecks,
    description: "Tudo o que foi, está indo ou vai ao ar: pendentes, em andamento, publicadas e com falha.",
    group: "operation",
    sections: [
      { path: "queue", label: "Fila" },
      { path: "history", label: "Publicadas" },
    ],
  },
  {
    key: "library",
    label: "Biblioteca",
    icon: FolderClosed,
    description: "Seus vídeos, imagens e áudios, coleções e envios.",
    group: "creation",
    sections: [{ path: "library", label: "Biblioteca" }],
  },
  {
    key: "studio",
    label: "Studio",
    icon: Clapperboard,
    description: "Editor de vídeo, Card Editorial, Tela Dividida, Cortes automáticos e modelos de publicação.",
    group: "creation",
    sections: [
      { path: "create", label: "Projetos" },
      { path: "templates", label: "Modelos de publicação" },
      { path: "brand", label: "Identidade visual" },
      { path: "create/export", label: "Exportação em lote" },
    ],
  },
  {
    key: "compose",
    label: "Criar publicação",
    icon: Send,
    description: "Um vídeo ou imagem, um ou mais perfis, um horário.",
    group: "creation",
    sections: [{ path: "create/quick", label: "Publicação rápida" }],
  },
  {
    key: "batch",
    label: "Planejar em lote",
    icon: Layers,
    description: "Vários conteúdos distribuídos no calendário de uma vez.",
    group: "creation",
    sections: [{ path: "create/batch", label: "Planejar em lote" }],
  },
  {
    key: "analytics",
    label: "Resultados",
    icon: ChartNoAxesColumn,
    description: "Resultados reais das publicações e dos conteúdos nas redes.",
    group: "intelligence",
    sections: [{ path: "analytics", label: "Resultados" }],
  },
  {
    key: "ai",
    label: "Assistente IA",
    icon: Sparkles,
    description: "Assistente de conteúdo, calendário editorial e melhores horários (Beta).",
    group: "intelligence",
    sections: [
      { path: "ai", label: "Assistente" },
      { path: "ai/plan", label: "Calendário editorial" },
      { path: "ai/times", label: "Melhores horários" },
    ],
  },
  {
    key: "accounts",
    label: "Contas sociais",
    icon: Share2,
    description: "Redes sociais conectadas ao workspace.",
    group: "workspace",
    sections: [{ path: "accounts", label: "Contas" }],
  },
  {
    key: "team",
    label: "Equipe",
    icon: Users,
    description: "Membros, papéis e convites deste workspace.",
    group: "workspace",
    sections: [{ path: "team", label: "Equipe" }],
  },
  {
    key: "automations",
    label: "Automações",
    icon: Workflow,
    description: "Regras executadas pelo sistema, com registro de cada execução.",
    group: "workspace",
    sections: [{ path: "automations", label: "Automações" }],
  },
  {
    key: "settings",
    label: "Configurações",
    icon: Settings,
    description: "Nome, fuso horário padrão e zona de risco do workspace.",
    group: "workspace",
    sections: [{ path: "settings", label: "Geral" }],
  },
  {
    key: "billing",
    label: "Plano e faturamento",
    icon: CreditCard,
    description: "Plano, uso, limites e faturas.",
    group: "workspace",
    sections: [{ path: "billing", label: "Plano e faturamento" }],
  },
  {
    key: "help",
    label: "Ajuda",
    icon: CircleHelp,
    description: "Dúvidas comuns, orientações e contato com o suporte.",
    group: "workspace",
    sections: [{ path: "help", label: "Ajuda" }],
  },
];

/** Área e seção de um caminho (/w/<slug>/...). A seção mais específica vence ("campaigns/new" > "campaigns"). */
export function locate(pathname: string, slug: string): { item: NavItem; section: NavSection } | null {
  const base = `/w/${slug}/`;
  if (!pathname.startsWith(base)) return null;
  const rest = pathname.slice(base.length);
  let best: { item: NavItem; section: NavSection } | null = null;
  for (const item of NAV_ITEMS) {
    for (const section of item.sections) {
      if (rest === section.path || rest.startsWith(`${section.path}/`)) {
        if (!best || section.path.length > best.section.path.length) best = { item, section };
      }
    }
  }
  return best;
}

export function findNavItem(key: string) {
  return NAV_ITEMS.find((i) => i.key === key);
}
