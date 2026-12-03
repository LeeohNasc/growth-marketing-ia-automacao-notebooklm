import {
  CalendarDays,
  ChartColumn,
  CreditCard,
  FolderOpen,
  House,
  ListChecks,
  Megaphone,
  Settings,
  Share2,
  SquarePen,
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
  /** "main" = trabalho do dia a dia; "workspace" = administração (rodapé da barra lateral). */
  group: "main" | "workspace";
};

/**
 * Menu principal: 10 áreas em 2 grupos. Todas as telas continuam nos mesmos endereços (links salvos
 * funcionam); telas relacionadas aparecem como abas dentro da área.
 */
export const NAV_ITEMS: NavItem[] = [
  {
    key: "overview",
    label: "Visão geral",
    icon: House,
    description: "Próximas publicações, o que já saiu e o que precisa da sua atenção.",
    group: "main",
    sections: [
      { path: "overview", label: "Resumo" },
      { path: "notifications", label: "Avisos" },
    ],
  },
  {
    key: "create",
    label: "Criar publicação",
    icon: SquarePen,
    description: "Publicação rápida, Card Editorial e Tela Dividida.",
    group: "main",
    sections: [
      { path: "create/quick", label: "Publicação rápida" },
      { path: "create", label: "Editores" },
    ],
  },
  {
    key: "calendar",
    label: "Calendário",
    icon: CalendarDays,
    description: "Tudo o que está agendado, saindo agora ou já publicado, por dia.",
    group: "main",
    sections: [{ path: "calendar", label: "Calendário" }],
  },
  {
    key: "library",
    label: "Biblioteca",
    icon: FolderOpen,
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
      { path: "templates", label: "Padrões de publicação" },
    ],
  },
  {
    key: "queue",
    label: "Fila de publicação",
    icon: ListChecks,
    description: "Pendentes, em processamento, publicadas e com falha.",
    group: "main",
    sections: [
      { path: "queue", label: "Fila" },
      { path: "history", label: "Publicadas" },
    ],
  },
  {
    key: "analytics",
    label: "Resultados",
    icon: ChartColumn,
    description: "Como as publicações e os conteúdos estão indo.",
    group: "main",
    sections: [{ path: "analytics", label: "Resultados" }],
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
    key: "billing",
    label: "Assinatura",
    icon: CreditCard,
    description: "Plano, limites e faturamento.",
    group: "workspace",
    sections: [{ path: "billing", label: "Plano e faturamento" }],
  },
  {
    key: "settings",
    label: "Configurações",
    icon: Settings,
    description: "Workspace, equipe, automações e privacidade.",
    group: "workspace",
    sections: [
      { path: "settings", label: "Geral" },
      { path: "automations", label: "Automações" },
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
