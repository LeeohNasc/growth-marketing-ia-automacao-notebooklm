/** Formato de public.platform_admin_v3 (mig 70). Valores em centavos (BRL) ou micros (USD) conforme o nome. */
export type Money = { n: number; cents: number };
export type Received = { n: number; gross: number; net: number };
export type TriageStatus = "recebido" | "em_analise" | "planejada" | "em_desenvolvimento" | "resolvido" | "arquivado";
export type Priority = "baixa" | "media" | "alta" | "critica";
export type FixedCost = { id: string; vendor: string; description: string; amount_cents: number; currency: "brl" | "usd"; confirmed: boolean; source: string | null; since: string };
export type V3 = {
  generated_at: string;
  period_days: 7 | 30 | 90;
  finance: {
    paying: number;
    received_month_real_cents: number;
    received_period_real: Received;
    received_period_test: Received;
    pending_real: Money;
    overdue_real: Money;
    refunded_period_real: Money;
    test_payments_total: number;
    monthly: { month: string; received_real: number; received_test: number; ai_micros: number }[];
    fixed_costs: FixedCost[];
  };
  clients: {
    active_users_30d: number;
    trialing: number;
    canceled_period: number;
    canceled_period_paying: number;
    cancel_scheduled: number;
    workspaces: {
      id: string;
      name: string;
      plan: string | null;
      paying: boolean;
      bytes: number;
      held: boolean;
      queue_paused: boolean;
      accounts: { id: string; platform: string; status: string; paused: boolean; held: boolean }[];
    }[];
  };
  satisfaction: {
    filters: { category: string | null; stars: number | null };
    n: number;
    avg: number | null;
    satisfied: number;
    distribution: Record<"1" | "2" | "3" | "4" | "5", number>;
    weekly: { week: string; n: number; avg: number | null }[];
    categories: { category: string; n: number; avg: number; positive: number; negative: number }[];
    recent: {
      id: string;
      stars: number;
      category: string | null;
      liked: string | null;
      improve: string | null;
      problem: string | null;
      wish: string | null;
      source: "manual" | "prompt";
      created_at: string;
      status: TriageStatus;
      priority: Priority;
      note: string | null;
    }[];
    triage: Partial<Record<TriageStatus, number>>;
    nps: { n: number; promoters: number; passives: number; detractors: number; score: number | null };
    nps_recent: { id: string; score: number; comment: string; created_at: string }[];
    support: { id: string; kind: string; message: string; created_at: string; status: TriageStatus; priority: Priority }[];
  };
  security: {
    admins_active: number;
    admin_role_changes: { at: string; action: string }[];
    admin_actions: { at: string; action: string; target_type: string; justification: string; before: unknown; after: unknown }[];
    admin_views_24h: number;
    account_deletions_period: number;
    mfa_recent: boolean;
  };
  holds: { id: string; scope: "workspace" | "account" | "provider"; provider: string | null; reason: string; created_at: string; workspace: string | null; platform: string | null; accounts_paused: number }[];
  publications: { processing: { n: number; avg_s: number | null; p95_s: number | null }; held_jobs: number };
  settings: { alert_levels: [number, number, number]; updated_at: string };
};

export const CATEGORY_LABEL: Record<string, string> = {
  facilidade: "Facilidade de utilização",
  design: "Design e interface",
  editor: "Editor de vídeos",
  legendas: "Legendas automáticas",
  ia: "Inteligência artificial",
  agendamento: "Agendamento",
  publicacao: "Publicação automática",
  conexao: "Conexão de redes sociais",
  desempenho: "Desempenho",
  armazenamento: "Armazenamento",
  preco: "Preço e assinatura",
  sugestao: "Sugestão de funcionalidade",
  erro: "Relato de erro",
  outros: "Outros",
};
export const STAR_LABEL = ["Péssima", "Ruim", "Regular", "Boa", "Excelente"] as const;
export const TRIAGE_LABEL: Record<TriageStatus, string> = {
  recebido: "Recebido",
  em_analise: "Em análise",
  planejada: "Melhoria planejada",
  em_desenvolvimento: "Em desenvolvimento",
  resolvido: "Resolvido",
  arquivado: "Arquivado",
};
export const PRIORITY_LABEL: Record<Priority, string> = { baixa: "Baixa", media: "Média", alta: "Alta", critica: "Crítica" };
export const VENDOR_LABEL: Record<string, string> = {
  supabase: "Supabase",
  vercel: "Vercel",
  zernio: "Zernio",
  cloudflare_r2: "Cloudflare R2",
  asaas: "Asaas",
  groq: "Groq",
  resend: "Resend",
  dominio: "Domínio",
  outro: "Outro",
};
export const ACTION_LABEL: Record<string, string> = {
  "hold.create": "Pausa de emergência criada",
  "hold.release": "Pausa de emergência encerrada",
  "feedback.triage": "Feedback classificado",
  "settings.alert_levels": "Limites de alerta alterados",
  "cost.add": "Custo fixo registrado",
  "cost.end": "Custo fixo encerrado",
};

export const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const usdMicros = (micros: number) => (micros / 1_000_000).toLocaleString("pt-BR", { style: "currency", currency: "USD" });
export const money = (cents: number, cur: "brl" | "usd") => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: cur.toUpperCase() });
