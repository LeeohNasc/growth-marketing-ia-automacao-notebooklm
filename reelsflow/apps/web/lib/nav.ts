import {
  CalendarDays,
  ChartNoAxesColumn,
  Clapperboard,
  Clock3,
  FolderClosed,
  LayoutDashboard,
  LayoutGrid,
  Megaphone,
  Rocket,
  Settings,
  Share2,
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
  /** "main" = trabalho do dia a dia; "studio" = editores; "workspace" = administração (fim da barra lateral). */
  group: "main" | "studio" | "workspace";
};

/**
 * Menu na ordem das referências visuais (docs/design/CRIAFLOW_REFERENCE_SPEC.md). Todas as telas continuam nos
 * mesmos endereços (links salvos funcionam); telas relacionadas aparecem como abas dentro da área.
 * "IA Criativa" (presente nas referências) não existe no produto e por isso não aparece.
 */
export const NAV_ITEMS: NavItem[] = [
  {
    key: "overview",
    label: "Visão geral",
    icon: LayoutDashboard,
    description: "Gerencie suas publicações, resultados e o desempenho das suas redes sociais.",
    group: "main",
    sections: [
      { path: "overview", label: "Resumo" },
      { path: "notifications", label: "Avisos" },
    ],
  },
  {
    key: "create",
    label: "Criar publicação",
    icon: Rocket,
    description: "Escolha o vídeo, personalize por rede e agende.",
    group: "main",
    sections: [
      { path: "create/quick", label: "Publicação rápida" },
      { path: "create/batch", label: "Planejar em lote" },
    ],
  },
  {
    key: "calendar",
    label: "Calendário",
    icon: CalendarDays,
    description: "Planeje e organize seu conteúdo com facilidade.",
    group: "main",
    sections: [
      { path: "calendar", label: "Calendário" },
      { path: "calendar/feed", label: "Prévia do feed" },
    ],
  },
  {
    key: "library",
    label: "Biblioteca",
    icon: FolderClosed,
    description: "Seus vídeos e imagens, coleções e envios.",
    group: "main",
    sections: [{ path: "library", label: "Biblioteca" }],
  },
  {
    key: "campaigns",
    label: "Campanhas",
    icon: Megaphone,
    description: "Sequências de publicações com regras de horário e legenda.",
    group: "main",
    sections: [
      { path: "campaigns", label: "Campanhas" },
      { path: "campaigns/new", label: "Nova campanha" },
    ],
  },
  {
    key: "analytics",
    label: "Analytics",
    icon: ChartNoAxesColumn,
    description: "Resultados reais das publicações e dos conteúdos nas redes.",
    group: "main",
    sections: [{ path: "analytics", label: "Analytics" }],
  },
  {
    key: "queue",
    label: "Fila de publicações",
    icon: Clock3,
    description: "Pendentes, em processamento, publicadas e com falha.",
    group: "main",
    sections: [
      { path: "queue", label: "Fila" },
      { path: "history", label: "Publicadas" },
    ],
  },
  {
    key: "accounts",
    label: "Contas conectadas",
    icon: Share2,
    description: "Redes sociais conectadas ao workspace.",
    group: "main",
    sections: [{ path: "accounts", label: "Contas" }],
  },
  {
    key: "editor",
    label: "Editor de vídeos",
    icon: Clapperboard,
    description: "Tela Dividida e Card Editorial.",
    group: "studio",
    sections: [{ path: "create", label: "Editores" }],
  },
  {
    key: "templates",
    label: "Templates",
    icon: LayoutGrid,
    description: "Padrões de publicação reutilizáveis (legenda, horário, contas).",
    group: "studio",
    sections: [{ path: "templates", label: "Padrões de publicação" }],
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
