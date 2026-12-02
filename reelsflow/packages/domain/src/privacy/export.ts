/**
 * Exportação de dados pessoais (LGPD, art. 18, V — portabilidade).
 *
 * Módulo puro: não conhece o Supabase. Quem chama injeta um `ExportReader` que lê COM A SESSÃO DO TITULAR
 * (as políticas de RLS limitam o que cada tabela devolve) e um assinador de URLs de mídia.
 *
 * Regras:
 * - Só colunas listadas explicitamente em `EXPORT_SPEC` são pedidas. Nunca: tokens (tabela
 *   `social_account_tokens`), estados OAuth, `token_hash` de convites, e-mails ou ids de outras pessoas,
 *   campos internos do worker (lease, checkpoint) nem tabelas de operação do sistema.
 * - Conteúdo completo só dos workspaces em que o titular é DONO. Nos demais, só a participação (nome e papel):
 *   o conteúdo pertence ao dono do workspace.
 * - Cada tabela tem um teto de linhas; acima dele o arquivo marca `truncated: true` em vez de falhar.
 */

export const EXPORT_FORMAT_VERSION = 1;
export const EXPORT_ROW_LIMIT = 5000;
/** Validade dos links de download das mídias (segundos). */
export const EXPORT_MEDIA_URL_TTL_SECONDS = 24 * 3600;

/** Colunas que nunca podem aparecer no arquivo, em nenhuma tabela. */
export const FORBIDDEN_EXPORT_COLUMNS = [
  "ciphertext",
  "token_hash",
  "code_verifier",
  "lease_owner",
  "lease_expires_at",
  "external_checkpoint",
  "effective_config",
  "worker_id",
  "settings_secret",
] as const;

/** Tabelas que nunca são lidas pela exportação. */
export const FORBIDDEN_EXPORT_TABLES = [
  "social_account_tokens",
  "oauth_states",
  "workspace_invitations",
  "mock_remote_posts",
  "data_deletion_requests",
  "ops_alerts",
  "worker_heartbeats",
  "storage_gc",
  "publication_attempts",
  "media_jobs",
] as const;

export type ExportTable =
  | "social_accounts"
  | "media_assets"
  | "collections"
  | "collection_items"
  | "campaigns"
  | "campaign_targets"
  | "campaign_media"
  | "publication_jobs"
  | "external_publications"
  | "editorial_cards"
  | "publication_templates"
  | "automation_rules"
  | "subscriptions"
  | "usage_records";

/** Conteúdo de um workspace do titular: tabela → colunas (todas filtradas por `workspace_id`). */
export const EXPORT_SPEC: Record<ExportTable, readonly string[]> = {
  social_accounts: ["id", "platform", "provider", "display_name", "avatar_url", "status", "paused", "min_spacing_minutes", "token_expires_at", "created_at", "updated_at"],
  media_assets: ["id", "name", "original_filename", "storage_path", "mime_type", "size_bytes", "sha256", "status", "duration_ms", "width", "height", "default_caption", "default_hashtags", "deleted_at", "created_at", "updated_at"],
  collections: ["id", "name", "created_at", "updated_at"],
  collection_items: ["collection_id", "media_asset_id", "position", "added_at"],
  campaigns: ["id", "name", "status", "mode", "timezone", "weekdays", "times", "start_date", "end_date", "order_strategy", "caption", "hashtags", "max_lateness_minutes", "activated_at", "completed_at", "created_at", "updated_at"],
  campaign_targets: ["id", "campaign_id", "social_account_id", "offset_minutes", "weekdays", "times", "caption_override", "hashtags_override", "enabled", "created_at"],
  campaign_media: ["id", "campaign_id", "media_asset_id", "position", "caption_override", "hashtags_override", "added_at"],
  publication_jobs: ["id", "campaign_id", "social_account_id", "media_asset_id", "local_date", "local_time", "timezone", "scheduled_at", "status", "caption_override", "attempt_count", "last_error_message", "published_at", "created_at", "updated_at"],
  external_publications: ["id", "job_id", "social_account_id", "platform", "external_id", "permalink", "published_at", "source", "created_at"],
  editorial_cards: ["id", "template_type", "title", "page_name", "username", "headline", "caption", "hashtags", "format", "media_kind", "social_account_id", "render_status", "rendered_media_id", "created_at", "updated_at"],
  publication_templates: ["id", "name", "mode", "timezone", "weekdays", "times", "caption", "hashtags", "order_strategy", "max_lateness_minutes", "created_at", "updated_at"],
  automation_rules: ["rule_key", "enabled", "params", "updated_at"],
  subscriptions: ["plan", "status", "limits", "created_at", "updated_at"],
  usage_records: ["metric", "quantity", "period_start", "updated_at"],
};

export type Row = Record<string, unknown>;
export type ReadResult = { rows: Row[]; error?: string };
export type ReadQuery = { table: string; columns: readonly string[]; eq: Record<string, string>; limit: number };

export interface ExportReader {
  /** Lê com a sessão do titular (RLS). Erros viram `error`, nunca exceção. */
  read(q: ReadQuery): Promise<ReadResult>;
  /** URLs temporárias para baixar as mídias; caminhos sem URL ficam de fora. */
  signMedia(paths: string[], ttlSeconds: number): Promise<Record<string, string>>;
}

export type ExportSubject = { id: string; email: string | null; created_at: string | null; last_sign_in_at: string | null };
export type Membership = { workspace_id: string; role: string; workspace_name: string | null; workspace_slug: string | null };

export type TableDump = { rows: Row[]; truncated: boolean; error?: string };
export type PersonalDataExport = {
  meta: {
    format_version: number;
    generated_at: string;
    legal_basis: string;
    notes: string[];
  };
  subject: ExportSubject;
  profile: TableDump;
  memberships: Membership[];
  own_notifications: TableDump;
  own_notification_preferences: TableDump;
  own_audit_entries: TableDump;
  owned_workspaces: Array<{
    workspace: Row | null;
    member_roles: Array<{ role: string; is_you: boolean }>;
    tables: Record<ExportTable, TableDump>;
    media_download_urls: Record<string, string>;
  }>;
};

function assertSafe(table: string, columns: readonly string[]) {
  if ((FORBIDDEN_EXPORT_TABLES as readonly string[]).includes(table)) throw new Error(`export: tabela proibida ${table}`);
  for (const c of columns) {
    if ((FORBIDDEN_EXPORT_COLUMNS as readonly string[]).includes(c) || /token|secret|password|cipher/i.test(c.replace(/^token_expires_at$/, ""))) {
      throw new Error(`export: coluna proibida ${table}.${c}`);
    }
  }
}

async function dump(reader: ExportReader, table: string, columns: readonly string[], eq: Record<string, string>): Promise<TableDump> {
  assertSafe(table, columns);
  // Pede uma linha a mais para saber se passou do teto sem uma contagem separada.
  const r = await reader.read({ table, columns, eq, limit: EXPORT_ROW_LIMIT + 1 });
  if (r.error) return { rows: [], truncated: false, error: r.error };
  return { rows: r.rows.slice(0, EXPORT_ROW_LIMIT), truncated: r.rows.length > EXPORT_ROW_LIMIT };
}

/** Monta o arquivo de dados do titular. Não lança por falha de uma tabela: registra o erro naquela tabela. */
export async function buildPersonalDataExport(reader: ExportReader, subject: ExportSubject, now = new Date()): Promise<PersonalDataExport> {
  const me = { user_id: subject.id };
  const [profile, own_notifications, own_notification_preferences, own_audit_entries, membersRes] = await Promise.all([
    dump(reader, "profiles", ["id", "display_name", "locale", "default_timezone", "created_at", "updated_at"], { id: subject.id }),
    dump(reader, "notifications", ["id", "workspace_id", "type", "payload", "read_at", "created_at"], me),
    dump(reader, "notification_preferences", ["workspace_id", "email_enabled", "muted_types", "updated_at"], me),
    // Só registros visíveis ao titular (RLS: admin ou dono do workspace) e feitos por ele.
    dump(reader, "audit_logs", ["id", "workspace_id", "action", "entity", "entity_id", "created_at"], { actor_id: subject.id }),
    dump(reader, "workspace_members", ["workspace_id", "role", "created_at"], me),
  ]);

  const memberships: Membership[] = [];
  for (const m of membersRes.rows) {
    const ws = await reader.read({ table: "workspaces", columns: ["id", "name", "slug"], eq: { id: String(m.workspace_id) }, limit: 1 });
    memberships.push({ workspace_id: String(m.workspace_id), role: String(m.role), workspace_name: (ws.rows[0]?.name as string) ?? null, workspace_slug: (ws.rows[0]?.slug as string) ?? null });
  }

  const owned_workspaces: PersonalDataExport["owned_workspaces"] = [];
  for (const m of memberships.filter((x) => x.role === "owner")) {
    const scope = { workspace_id: m.workspace_id };
    const wsRow = await reader.read({ table: "workspaces", columns: ["id", "name", "slug", "default_timezone", "settings", "created_at", "updated_at"], eq: { id: m.workspace_id }, limit: 1 });
    const roles = await reader.read({ table: "workspace_members", columns: ["user_id", "role"], eq: scope, limit: EXPORT_ROW_LIMIT });
    const tables = {} as Record<ExportTable, TableDump>;
    for (const [table, columns] of Object.entries(EXPORT_SPEC) as Array<[ExportTable, readonly string[]]>) {
      tables[table] = await dump(reader, table, columns, scope);
    }
    const paths = tables.media_assets.rows.filter((r) => !r.deleted_at && typeof r.storage_path === "string").map((r) => r.storage_path as string);
    const media_download_urls = paths.length ? await reader.signMedia(paths, EXPORT_MEDIA_URL_TTL_SECONDS) : {};
    owned_workspaces.push({
      workspace: wsRow.rows[0] ?? null,
      // Papéis da equipe sem identificar as outras pessoas (os dados delas não são do titular).
      member_roles: roles.rows.map((r) => ({ role: String(r.role), is_you: r.user_id === subject.id })),
      tables,
      media_download_urls,
    });
  }

  return {
    meta: {
      format_version: EXPORT_FORMAT_VERSION,
      generated_at: now.toISOString(),
      legal_basis: "LGPD (Lei 13.709/2018), art. 18, V: portabilidade dos dados do titular.",
      notes: [
        "Conteúdo completo apenas dos workspaces em que você é dono; nos demais, só a sua participação.",
        `Os links de download dos vídeos expiram em ${EXPORT_MEDIA_URL_TTL_SECONDS / 3600} horas.`,
        "Tokens de acesso às redes sociais não são exportados.",
        `Cada tabela traz no máximo ${EXPORT_ROW_LIMIT} linhas; "truncated: true" indica que havia mais.`,
      ],
    },
    subject,
    profile,
    memberships,
    own_notifications,
    own_notification_preferences,
    own_audit_entries,
    owned_workspaces,
  };
}
