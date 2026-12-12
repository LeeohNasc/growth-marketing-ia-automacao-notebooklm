import {
  CalendarDays,
  ChartNoAxesColumn,
  Clapperboard,
  FolderClosed,
  House,
  ListChecks,
  Megaphone,
  Rocket,
  Settings,
  Share2,
  Sparkles,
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
  /**
   * "main" = as 7 áreas de trabalho (inclui IA); "workspace" = administração (fim da barra lateral);
   * "create" = telas de criação, abertas pelo botão Criar (não aparecem como item do menu, mas têm abas e título).
   */
  group: "main" | "workspace" | "create";
  /** Atalho sempre visível logo abaixo do item (ex.: Campanhas dentro de Calendário), para não esconder telas usadas com frequência. */
  shortcut?: { path: string; label: string; icon: LucideIcon };
};

/**
 * Redesign aprovado (docs/design/REDESIGN.md): 7 áreas de trabalho (IA desde 13/12) + 2 de workspace + botão Criar. Todas as telas
 * continuam nos mesmos endereços (links salvos funcionam); telas relacionadas aparecem como abas dentro da área.
 */
export const NAV_ITEMS: NavItem[] = [
  {
    key: "overview",
    label: "Início",
    icon: House,
    description: "O que precisa da sua ação, próximas publicações e resultados.",
    group: "main",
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
    group: "main",
    sections: [
      { path: "calendar", label: "Calendário" },
      { path: "calendar/feed", label: "Prévia do feed" },
      { path: "campaigns", label: "Campanhas e lotes" },
    ],
    shortcut: { path: "campaigns", label: "Campanhas", icon: Megaphone },
  },
  {
    key: "queue",
    label: "Publicações",
    icon: ListChecks,
    description: "Tudo o que foi, está indo ou vai ao ar: pendentes, em andamento, publicadas e com falha.",
    group: "main",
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
    group: "main",
    sections: [{ path: "library", label: "Biblioteca" }],
  },
  {
    key: "studio",
    label: "Studio",
    icon: Clapperboard,
    description: "Editor de vídeo, Card Editorial, Tela Dividida e modelos de publicação.",
    group: "main",
    sections: [
      { path: "create", label: "Projetos" },
      { path: "templates", label: "Modelos de publicação" },
    ],
  },
  {
    key: "analytics",
    label: "Resultados",
    icon: ChartNoAxesColumn,
    description: "Resultados reais das publicações e dos conteúdos nas redes.",
    group: "main",
    sections: [{ path: "analytics", label: "Resultados" }],
  },
  {
    key: "ai",
    label: "IA",
    icon: Sparkles,
    description: "Assistente de conteúdo, calendário editorial e melhores horários (Beta).",
    group: "main",
    sections: [
      { path: "ai", label: "Assistente" },
      { path: "ai/plan", label: "Calendário editorial" },
      { path: "ai/times", label: "Melhores horários" },
    ],
  },
  {
    key: "accounts",
    label: "Contas conectadas",
    icon: Share2,
    description: "Redes sociais conectadas ao workspace.",
    group: "workspace",
    sections: [{ path: "accounts", label: "Contas" }],
  },
  {
    key: "settings",
    label: "Configurações",
    icon: Settings,
    description: "Workspace, equipe, automações, plano e privacidade.",
    group: "workspace",
    sections: [
      { path: "settings", label: "Geral" },
      { path: "automations", label: "Automações" },
      { path: "billing", label: "Plano e faturamento" },
    ],
  },
  {
    key: "create",
    label: "Criar",
    icon: Rocket,
    description: "Publicação rápida ou planejamento em lote.",
    group: "create",
    sections: [
      { path: "create/quick", label: "Publicação rápida" },
      { path: "create/batch", label: "Planejar em lote" },
    ],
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
