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
 * - Leitura paginada (EXPORT_PAGE_SIZE por vez, em ordem estável) até EXPORT_ROW_LIMIT por tabela; acima disso o
 *   arquivo marca `truncated: true` em vez de falhar.
 * - Todo valor passa por `sanitizeForExport` (recursivo): chaves sensíveis removidas em JSON aninhado; tokens,
 *   chaves de API, JWT, parâmetros de URL sensíveis e e-mails de OUTRAS pessoas mascarados em qualquer texto.
 * - Falhas parciais não derrubam o arquivo: ficam na tabela e em `meta.complete/meta.errors`.
 */

export const EXPORT_FORMAT_VERSION = 2;
export const EXPORT_PAGE_SIZE = 1000;
export const EXPORT_ROW_LIMIT = 50_000;
/** Validade dos links de download das mídias (segundos). Links são "ao portador": validade curta. */
export const EXPORT_MEDIA_URL_TTL_SECONDS = 2 * 3600;

/** Ordem estável para paginar cada tabela (chave única ou combinação). */
const ORDER: Record<string, string> = {
  collection_items: "collection_id,media_asset_id",
  automation_rules: "rule_key",
  subscriptions: "created_at",
  usage_records: "metric,period_start",
  notification_preferences: "workspace_id",
  workspace_members: "workspace_id",
};

// ---------------------------------------------------------------------------
// Sanitização recursiva
// ---------------------------------------------------------------------------
const SENSITIVE_KEY = /(token|secret|password|passwd|cipher|api[_-]?key|authorization|cookie|code_verifier|private[_-]?key|signature|credential)/i;
const SAFE_KEYS = new Set(["token_expires_at"]);
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const KEYLIKE = /\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]{8,}|\bwhsec_[A-Za-z0-9]{8,}|\bsb_secret_[A-Za-z0-9_-]{8,}|\bEAA[A-Za-z0-9]{20,}|\bIG[A-Za-z0-9]{40,}|\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/g;
const URL_PARAM = /([?&](?:access_token|refresh_token|token|code|client_secret|signature|sig|X-Amz-Signature|apikey|api_key)=)[^&#\s"']+/gi;

/** Remove chaves sensíveis e mascara segredos e e-mails de terceiros em qualquer profundidade. */
export function sanitizeForExport(value: unknown, subjectEmail: string | null, depth = 0): unknown {
  if (depth > 20) return "[estrutura profunda omitida]";
  if (typeof value === "string") {
    const me = subjectEmail?.toLowerCase() ?? null;
    return value
      .replace(JWT, "[token removido]")
      .replace(KEYLIKE, "[credencial removida]")
      .replace(URL_PARAM, "$1[removido]")
      .replace(EMAIL, (m) => (me && m.toLowerCase() === me ? m : "[e-mail de terceiro removido]"));
  }
  if (Array.isArray(value)) return value.map((v) => sanitizeForExport(v, subjectEmail, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY.test(k) && !SAFE_KEYS.has(k)) continue;
      out[k] = sanitizeForExport(v, subjectEmail, depth + 1);
    }
    return out;
  }
  return value;
}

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
  | "split_projects"
  | "studio_projects"
  | "social_posts"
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
  split_projects: ["id", "title", "config", "top_media_id", "bottom_media_id", "render_status", "render_error", "rendered_media_id", "rendered_at", "created_at", "updated_at"],
  studio_projects: ["id", "title", "config", "render_status", "render_error", "rendered_media_id", "rendered_at", "created_at", "updated_at"],
  social_posts: ["id", "social_account_id", "platform", "platform_post_id", "permalink", "published_at", "origin", "media_asset_id", "views", "reach", "likes", "comments", "shares", "saves", "metrics_updated_at", "created_at"],
  publication_templates: ["id", "name", "mode", "timezone", "weekdays", "times", "caption", "hashtags", "order_strategy", "max_lateness_minutes", "created_at", "updated_at"],
  automation_rules: ["rule_key", "enabled", "params", "updated_at"],
  subscriptions: ["plan", "status", "limits", "created_at", "updated_at"],
  usage_records: ["metric", "quantity", "period_start", "updated_at"],
};

export type Row = Record<string, unknown>;
export type ReadResult = { rows: Row[]; error?: string };
export type ReadQuery = { table: string; columns: readonly string[]; eq: Record<string, string>; limit: number; offset?: number; order?: string };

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
    /** false se alguma tabela falhou ou foi truncada, ou se algum link de mídia não foi gerado. */
    complete: boolean;
    errors: string[];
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
  const order = ORDER[table] ?? (columns.includes("id") ? "id" : columns[0]!);
  const rows: Row[] = [];
  // Páginas em ordem estável; pede uma linha além do teto para saber se passou dele.
  for (let offset = 0; offset <= EXPORT_ROW_LIMIT; offset += EXPORT_PAGE_SIZE) {
    const r = await reader.read({ table, columns, eq, limit: EXPORT_PAGE_SIZE, offset, order });
    if (r.error) return { rows: rows.slice(0, EXPORT_ROW_LIMIT), truncated: rows.length > 0, error: r.error };
    rows.push(...r.rows);
    if (r.rows.length < EXPORT_PAGE_SIZE) break;
  }
  return { rows: rows.slice(0, EXPORT_ROW_LIMIT), truncated: rows.length > EXPORT_ROW_LIMIT };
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
  const errors: string[] = [];
  for (const m of memberships.filter((x) => x.role === "owner")) {
    const scope = { workspace_id: m.workspace_id };
    const wsRow = await reader.read({ table: "workspaces", columns: ["id", "name", "slug", "default_timezone", "settings", "created_at", "updated_at"], eq: { id: m.workspace_id }, limit: 1 });
    const roles = await reader.read({ table: "workspace_members", columns: ["user_id", "role"], eq: scope, limit: EXPORT_ROW_LIMIT });
    const tables = {} as Record<ExportTable, TableDump>;
    for (const [table, columns] of Object.entries(EXPORT_SPEC) as Array<[ExportTable, readonly string[]]>) {
      tables[table] = await dump(reader, table, columns, scope);
    }
    const paths = tables.media_assets.rows.filter((r) => !r.deleted_at && typeof r.storage_path === "string").map((r) => r.storage_path as string);
    let media_download_urls: Record<string, string> = {};
    try {
      media_download_urls = paths.length ? await reader.signMedia(paths, EXPORT_MEDIA_URL_TTL_SECONDS) : {};
    } catch {
      media_download_urls = {};
    }
    const missing = paths.filter((p) => !media_download_urls[p]).length;
    if (missing) errors.push(`${m.workspace_name ?? m.workspace_id}: ${missing} link(s) de mídia não gerado(s)`);
    owned_workspaces.push({
      workspace: wsRow.rows[0] ?? null,
      // Papéis da equipe sem identificar as outras pessoas (os dados delas não são do titular).
      member_roles: roles.rows.map((r) => ({ role: String(r.role), is_you: r.user_id === subject.id })),
      tables,
      media_download_urls,
    });
  }

  const note = (label: string, d: TableDump) => {
    if (d.error) errors.push(`${label}: não foi possível ler (${d.error.slice(0, 120)})`);
    else if (d.truncated) errors.push(`${label}: mais de ${EXPORT_ROW_LIMIT} linhas; arquivo parcial`);
  };
  note("perfil", profile);
  note("notificações", own_notifications);
  note("preferências", own_notification_preferences);
  note("auditoria", own_audit_entries);
  note("participações", membersRes);
  for (const w of owned_workspaces) for (const [t, d] of Object.entries(w.tables)) note(`${String(w.workspace?.name ?? "workspace")}/${t}`, d);

  const file: PersonalDataExport = {
    meta: {
      format_version: EXPORT_FORMAT_VERSION,
      generated_at: now.toISOString(),
      legal_basis: "LGPD (Lei 13.709/2018), art. 18, V: portabilidade dos dados do titular.",
      complete: errors.length === 0,
      errors,
      notes: [
        "Conteúdo completo apenas dos workspaces em que você é dono; nos demais, só a sua participação.",
        `Os links de download dos vídeos expiram em ${EXPORT_MEDIA_URL_TTL_SECONDS / 3600} horas.`,
        "Os links são de acesso direto: não os compartilhe. Gere uma nova exportação para obter links novos.",
        "Tokens, chaves de acesso e e-mails de outras pessoas não são exportados (mascarados quando aparecem em textos).",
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
  // Sanitização final de TODO o conteúdo vindo do banco (meta e subject são gerados aqui). Os links assinados
  // de mídia são gerados pelo próprio app e PRECISAM do parâmetro token: ficam fora da sanitização.
  const clean = sanitizeForExport({ profile, memberships, own_notifications, own_notification_preferences, own_audit_entries, owned_workspaces }, subject.email) as Pick<
    PersonalDataExport,
    "profile" | "memberships" | "own_notifications" | "own_notification_preferences" | "own_audit_entries" | "owned_workspaces"
  >;
  clean.owned_workspaces.forEach((w, i) => (w.media_download_urls = owned_workspaces[i]!.media_download_urls));
  return { ...file, ...clean };
}
