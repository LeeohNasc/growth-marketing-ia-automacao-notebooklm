import postgres from "npm:postgres@3.4.9";
import { isZernioPlatform, ZernioApiError, ZernioClient } from "./connect.bundle.js";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
type Env = (name: string) => string | undefined;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const externalId = /^[0-9a-f]{24}$/;
type Reservation = { id: string; platform: string; profile_id: string; reconnect_id: string | null };
type Account = { _id: string; profileId: string | { _id: string }; platform: string; isActive?: boolean;
  platformUserId?: string; metadata?: { instagramScopedId?: string; loginMethod?: string };
  username?: string; displayName?: string; profilePicture?: string };
type Legacy = { id: string; provider_profile_id: string; external_account_id: string };

function sessionId(token: string): string | null {
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const id = JSON.parse(atob(payload)).session_id;
    return typeof id === "string" && uuid.test(id) ? id : null;
  } catch {
    return null;
  }
}

function accountMatches(a: Account, profile: string, platform: string, account: string): boolean {
  return a._id === account && a.platform === platform &&
    (typeof a.profileId === "string" ? a.profileId : a.profileId?._id) === profile;
}

function identity(a: Account): string | null {
  const scoped = a.metadata?.instagramScopedId;
  const id = a.platform === "instagram"
    ? scoped ?? (a.metadata?.loginMethod === "facebook_login" ? a.platformUserId : undefined)
    : a.platformUserId;
  return typeof id === "string" && id.length <= 256 && id.trim() === id && id.length > 0 ? id : null;
}
type Sql = ReturnType<typeof postgres>;

type CleanupZernio = {
  listProfiles: (f: { externalId: string }) => Promise<Array<{ _id: string; externalId?: string | null }>>;
  listAccounts: (profileId: string) => Promise<unknown[]>;
  deleteProfile: (id: string, key: string) => Promise<void>;
};
export type CleanupResult = "done" | "kept" | "retry";

/**
 * Limpeza segura do perfil criado por UMA tentativa: só apaga se o perfil foi criado para esta tentativa
 * (externalId = id da tentativa), não está vinculado a nenhuma conta do Zellon (`inUse`) e continua sem contas
 * na Zernio. Qualquer dúvida preserva o perfil ("kept"); falha temporária pede nova tentativa ("retry").
 */
export async function discardAttemptProfile(
  zernio: CleanupZernio, attempt: string, profileId: string | null | undefined, inUse: (profile: string) => Promise<boolean>,
): Promise<CleanupResult> {
  try {
    if (!profileId) return "done";
    if (!externalId.test(profileId)) return "kept";
    const mine = (await zernio.listProfiles({ externalId: attempt })).find(p => p._id === profileId);
    if (!mine) return "done"; // já não existe
    if (mine.externalId !== attempt || await inUse(profileId)) return "kept";
    if ((await zernio.listAccounts(profileId)).length !== 0) return "kept";
    await zernio.deleteProfile(profileId, `zellon-discard-${attempt}`);
    return "done";
  } catch (e) {
    console.error(JSON.stringify({ level: "warn", msg: "zernio profile cleanup deferred", status: (e as { status?: number }).status }));
    return "retry";
  }
}

export type CleanupRun = Record<CleanupResult, number> & { claimed: number; skipped?: "locked" };

/**
 * Fila de limpeza (fora da requisição do usuário): tentativas substituídas, canceladas, expiradas ou com falha.
 * Uma execução por vez em todo o ambiente (arrendamento no banco); cada item é arrendado no banco. Fila vazia: nenhuma
 * chamada à Zernio. Execuções com itens (e todas as do agendador) ficam registradas em app.zernio_cleanup_runs.
 */
export async function runCleanup(deps: Pick<Deps, "sql" | "zernio">, limit = 3, source: "request" | "cron" = "request"): Promise<CleanupRun> {
  const out: CleanupRun = { done: 0, kept: 0, retry: 0, claimed: 0 };
  const sql = deps.sql();
  let run: number | null = null;
  let locked = false;
  try {
    [{ locked }] = await sql<{ locked: boolean }[]>`select app.zernio_cleanup_lease(true) as locked`;
    if (!locked) return { ...out, skipped: "locked" };
    if (source === "cron") {
      [{ id: run }] = await sql<{ id: number }[]>`insert into app.zernio_cleanup_runs (source) values ('cron') returning id`;
    }
    const items = await sql<{ id: string; profile_id: string | null }[]>`select id, profile_id from app.claim_zernio_cleanup(${limit})`;
    out.claimed = items.length;
    if (!items.length) return out;
    if (run === null) {
      [{ id: run }] = await sql<{ id: number }[]>`insert into app.zernio_cleanup_runs (source) values ('request') returning id`;
    }
    const zernio = deps.zernio();
    // Órfão comprovado: nenhuma conta do Zellon e nenhuma outra tentativa usa este perfil.
    const inUse = async (profile: string, attempt: string) =>
      (await sql`select 1 from public.social_accounts where provider_profile_id = ${profile}
        union all select 1 from app.zernio_oauth_reservations where profile_id = ${profile} and id <> ${attempt}
          and (status in ('pending', 'abandoned') or cleanup = 'kept') limit 1`).length > 0;
    for (const item of items) {
      const result = await discardAttemptProfile(zernio, item.id, item.profile_id, profile => inUse(profile, item.id));
      await sql`select app.finish_zernio_cleanup(${item.id}, ${result})`;
      out[result]++;
    }
    return out;
  } catch (e) {
    const code = String((e as { code?: string }).code ?? "unexpected").slice(0, 60);
    console.error(JSON.stringify({ level: "warn", msg: "zernio cleanup run failed", code }));
    if (run !== null) {
      await sql`update app.zernio_cleanup_runs set failed = true, error_code = ${code} where id = ${run}`.catch(() => undefined);
    }
    return out;
  } finally {
    if (run !== null) {
      await sql`update app.zernio_cleanup_runs set finished_at = now(), claimed = ${out.claimed}, done = ${out.done},
        kept = ${out.kept}, retry = ${out.retry}, failed = failed or ${out.retry > 0} where id = ${run}`.catch(() => undefined);
      await sql`select app.zernio_cleanup_alerts()`.catch(() => undefined);
    }
    if (locked) await sql`select app.zernio_cleanup_lease(false)`.catch(() => undefined);
    await sql.end({ timeout: 2 });
  }
}
export type Deps = {
  env: Env;
  sql: () => Sql;
  getUserId: (token: string) => Promise<string | null>;
  zernio: () => InstanceType<typeof ZernioClient>;
  /** Executa trabalho depois da resposta (EdgeRuntime.waitUntil). Sem ele, a limpeza fica para a próxima chamada. */
  background?: (work: Promise<unknown>) => void;
};

/** Volta do OAuth só para o próprio app: https, ou http apenas em localhost (desenvolvimento). */
export function safeAppUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || (u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname));
  } catch {
    return false;
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });
  if ((deps.env("ZERNIO_SELF_CONNECT") ?? "").trim().toLowerCase() !== "true") return json(404, { error: "disabled" });
  if (!deps.env("ZERNIO_API_KEY")) return json(503, { error: "not_configured" });

  let body: { action?: unknown; workspace_id?: unknown; platform?: unknown; reconnect_id?: unknown; attempt?: unknown; account_id?: unknown; canceled?: unknown; reason?: unknown };
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "invalid_body" });
  }
  if (!body || typeof body !== "object") return json(400, { error: "invalid_body" });
  // Prontidão (sem dados de usuário, sem chamar a Zernio): a página só oferece "Conectar" quando a função está ligada,
  // tem a chave e sabe para onde devolver o usuário. Nunca revela valores.
  if (body?.action === "status") {
    return json(200, { ready: safeAppUrl((deps.env("APP_URL") ?? "").replace(/\/$/, "")) });
  }

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const userId = token ? await deps.getUserId(token) : null;
  const session = userId ? sessionId(token) : null;
  if (!userId || !session) return json(401, { error: "unauthorized" });
  const workspaceId = typeof body.workspace_id === "string" && uuid.test(body.workspace_id) ? body.workspace_id : null;
  if (!workspaceId || !["start", "finalize", "end"].includes(body.action as string)) return json(400, { error: "invalid_request" });

  const sql = deps.sql();
  let cleanup = false;
  try {
    const rows = await sql<{ role: string; name: string; slug: string }[]>`
      select m.role::text as role, w.name, w.slug from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
       where m.workspace_id = ${workspaceId} and m.user_id = ${userId} limit 1`;
    const member = rows[0];
    if (!member || !["admin", "owner"].includes(member.role)) return json(403, { error: "forbidden" });
    const zernio = deps.zernio();

    if (body.action === "start") {
      if (!isZernioPlatform(body.platform)) return json(400, { error: "unsupported_platform" });
      const platform = body.platform as "instagram" | "facebook" | "tiktok" | "youtube";
      const reconnectId = body.reconnect_id ?? null;
      if (reconnectId !== null && (typeof reconnectId !== "string" || !uuid.test(reconnectId))) {
        return json(400, { error: "invalid_request" });
      }
      const appUrl = (deps.env("APP_URL") ?? "").replace(/\/$/, "");
      if (!safeAppUrl(appUrl)) return json(503, { error: "app_url_not_configured" });
      const [reservation] = await sql<{ id: string | null }[]>`
        select app.reserve_zernio_oauth(${workspaceId}, ${userId}, ${session},
          ${platform}::public.social_platform, ${reconnectId}) as id`;
      const attempt = reservation?.id;
      if (!attempt) return json(500, { error: "internal_error" });
      cleanup = true; // a tentativa anterior desta rede (se havia) foi substituída e entra na fila de limpeza
      try {
        // A unique, empty profile prevents an authorization from replacing an existing account at the provider.
        const { profile } = await zernio.ensureProfile({
          externalId: attempt, name: `${member.name.slice(0, 78)} · ${attempt.slice(0, 8)}`,
          description: "Conexão Zellon AI",
        });
        // Registra o perfil já: se algo falhar daqui em diante, a limpeza sabe o que remover.
        if (externalId.test(profile._id)) {
          await sql`update app.zernio_oauth_reservations set profile_id = ${profile._id} where id = ${attempt}`;
        }
        if (!externalId.test(profile._id) || (profile.externalId && profile.externalId !== attempt) ||
            (await zernio.listAccounts(profile._id)).length !== 0) {
          throw new Error("invalid_reserved_profile");
        }
        const redirectUrl = `${appUrl}/w/${encodeURIComponent(member.slug)}/accounts?zernio=retorno&attempt=${attempt}`;
        const { authUrl } = await zernio.getConnectUrl(platform, profile._id, { redirectUrl });
        if (new URL(authUrl).protocol !== "https:") throw new Error("insecure_auth_url");
        const live = await sql`select id from app.zernio_oauth_reservations
          where id = ${attempt} and status = 'pending' and expires_at > now()`;
        if (!live.length) return json(409, { error: "invalid_attempt" });
        return json(200, { authUrl, attempt });
      } catch (error) {
        await sql`update app.zernio_oauth_reservations set status = 'failed', ended_at = now(), cleanup = 'pending',
          cleanup_next_at = now() where id = ${attempt} and status in ('pending', 'abandoned')`;
        throw error;
      }
    }

    const attempt = typeof body.attempt === "string" && uuid.test(body.attempt) ? body.attempt : null;
    if (!attempt) return json(409, { error: "invalid_attempt" });
    // Encerramento pelo navegador: "canceled" (definitivo; o perfil vazio entra na limpeza) ou "abandoned"
    // (janela fechada: libera a tela, mas um retorno legítimo ainda conclui até expirar ou ser substituído).
    if (body.action === "end" || body.canceled === true) {
      const reason = body.action === "end" && body.reason === "abandoned" ? "abandoned" : "canceled";
      await sql`select app.end_zernio_oauth(${attempt}, ${workspaceId}, ${userId}, ${session}, ${reason})`;
      cleanup = reason === "canceled";
      return json(200, { linked: [], ended: reason });
    }
    const accountId = body.account_id;
    if (typeof accountId !== "string" || !externalId.test(accountId)) return json(400, { error: "invalid_account" });
    const [reservation] = await sql<Reservation[]>`select id, platform, profile_id, reconnect_id
      from app.zernio_oauth_reservations where id = ${attempt} and workspace_id = ${workspaceId}
      and user_id = ${userId} and session_id = ${session} and expires_at > now() and profile_id is not null
      and status in ('pending', 'abandoned')`;
    if (!reservation) return json(409, { error: "invalid_attempt" });

    const seen = (await zernio.listAccounts(reservation.profile_id)) as Account[];
    const a = seen.find(row => accountMatches(row, reservation.profile_id, reservation.platform, accountId) && row.isActive !== false);
    const stable = a && identity(a);
    if (!a || !stable) return json(409, { error: "account_unverified" });

    // Resolve legacy rows only from their currently stored provider profile and account, without changing their links.
    const legacy = await sql<Legacy[]>`select id, provider_profile_id, external_account_id
      from public.social_accounts where workspace_id = ${workspaceId} and platform = ${reservation.platform}::public.social_platform
      and provider = 'zernio' and zernio_platform_identity is null and (status <> 'disconnected' or id = ${reservation.reconnect_id})`;
    const legacyIds: Array<Legacy & { stable: string }> = [];
    for (const row of legacy) {
      const accounts = (await zernio.listAccounts(row.provider_profile_id)) as Account[];
      const match = accounts.find(candidate => accountMatches(candidate, row.provider_profile_id, reservation.platform, row.external_account_id));
      const key = match && identity(match);
      if (!key) return json(409, { error: "legacy_identity_unverified" });
      legacyIds.push({ ...row, stable: key });
    }

    const username = (a.username ?? "").replace(/^@/, "");
    const name = a.displayName ?? (username ? `@${username}` : reservation.platform);
    const id = await sql.begin(async tx => {
      await tx`select pg_advisory_xact_lock(hashtextextended('rf:accounts:' || ${workspaceId}::text, 0))`;
      const [current] = await tx<Reservation[]>`select id, platform, profile_id, reconnect_id
        from app.zernio_oauth_reservations where id = ${attempt} and workspace_id = ${workspaceId}
        and user_id = ${userId} and session_id = ${session} and expires_at > now()
        and profile_id = ${reservation.profile_id} and status in ('pending', 'abandoned') for update`;
      if (!current) return null;
      const [admin] = await tx`select role from public.workspace_members where workspace_id = ${workspaceId}
        and user_id = ${userId} and role in ('owner','admin') for share`;
      if (!admin) return null;
      for (const row of legacyIds) {
        await tx`update public.social_accounts set zernio_platform_identity = ${row.stable}
          where workspace_id = ${workspaceId} and id = ${row.id} and zernio_platform_identity is null
          and provider_profile_id = ${row.provider_profile_id} and external_account_id = ${row.external_account_id}`;
      }
      const [unresolved] = await tx`select id from public.social_accounts where workspace_id = ${workspaceId}
        and platform = ${current.platform}::public.social_platform and provider = 'zernio'
        and zernio_platform_identity is null and (status <> 'disconnected' or id = ${current.reconnect_id}) limit 1`;
      if (unresolved) throw new Error("legacy_identity_unverified");
      // Do not allow link_zernio_account's upsert to replace another link or change its profile.
      const [collision] = await tx`select id from public.social_accounts where id is distinct from ${current.reconnect_id} and (
        (provider = 'zernio' and platform = ${current.platform}::public.social_platform and zernio_platform_identity = ${stable}
          and (workspace_id = ${workspaceId} or status <> 'disconnected'))
        or (external_account_id = ${accountId} and ((workspace_id = ${workspaceId}
          and platform = ${current.platform}::public.social_platform) or (provider = 'zernio' and status <> 'disconnected'))))
        limit 1`;
      let linked: string;
      if (current.reconnect_id) {
        if (collision) throw new Error("account_conflict");
        const [updated] = await tx<{ id: string }[]>`update public.social_accounts set
          provider_profile_id = ${current.profile_id}, external_account_id = ${accountId}, status = 'active',
          display_name = left(${name}, 120), avatar_url = coalesce(${a.profilePicture ?? null}, avatar_url),
          settings = settings || jsonb_build_object('username', ${username}::text)
          where id = ${current.reconnect_id} and workspace_id = ${workspaceId} and provider = 'zernio'
          and platform = ${current.platform}::public.social_platform and zernio_platform_identity = ${stable} returning id`;
        if (!updated) throw new Error("account_conflict");
        linked = updated.id;
        await tx`select app.audit(${workspaceId}, 'account.connected', 'social_account', ${linked}, '{}'::jsonb)`;
      } else {
        if (collision) throw new Error("account_conflict");
        const [created] = await tx<{ id: string }[]>`select public.link_zernio_account(${workspaceId}::uuid, ${accountId},
          ${current.profile_id}, ${current.platform}::public.social_platform, ${username}, ${name}, ${a.profilePicture ?? null}) as id`;
        linked = created.id;
        await tx`update public.social_accounts set zernio_platform_identity = ${stable} where id = ${linked}`;
      }
      await tx`delete from app.zernio_oauth_reservations where id = ${attempt}`;
      return linked;
    });
    if (!id) return json(409, { error: "invalid_attempt" });
    return json(200, { linked: [{ id, platform: reservation.platform, username }] });
  } catch (e) {
    if (e instanceof ZernioApiError) {
      console.error(JSON.stringify({ level: "error", msg: "zernio connect failed", status: e.status, code: e.code, request_id: e.requestId }));
      return json(502, { error: "provider_error", retryable: e.retryable });
    }
    const error = e as { message?: string; code?: string };
    const definitive = error.message?.includes("plan limit") || error.code === "23505" || error.message === "account_conflict";
    if (definitive && body.action === "finalize" && typeof body.attempt === "string" && uuid.test(body.attempt)) {
      // Recusa definitiva: invalida a tentativa (um retorno repetido não tenta de novo) e agenda a revisão do perfil.
      await sql`update app.zernio_oauth_reservations set status = 'failed', ended_at = now(), cleanup = 'pending',
        cleanup_next_at = now() where id = ${body.attempt} and user_id = ${userId} and status in ('pending', 'abandoned')`
        .catch(() => undefined);
      cleanup = true;
    }
    if (error.code === "54000" && error.message?.includes("rate limited")) return json(429, { error: "rate_limited" });
    if (error.message?.includes("plan limit")) return json(409, { error: "plan_limit" });
    if (error.code === "23505" || error.message === "account_conflict") return json(409, { error: "account_conflict" });
    if (error.message === "legacy_identity_unverified") return json(409, { error: "legacy_identity_unverified" });
    console.error(JSON.stringify({ level: "error", msg: "zernio connect error", code: error.code }));
    return json(500, { error: "internal_error" });
  } finally {
    await sql.end({ timeout: 2 });
    // Limpeza assíncrona: depois da resposta, nunca no caminho do usuário. Também roda de carona em qualquer
    // chamada autenticada, para que tentativas expiradas não acumulem perfis vazios.
    if (deps.background) deps.background(runCleanup(deps, cleanup ? 3 : 1));
  }
}

/** Usuário pelo próprio Auth (não confia só no gateway). Chave pública do projeto, sem privilégio. */
async function authUser(token: string): Promise<string | null> {
  const url = Deno.env.get("SUPABASE_URL");
  const keysRaw = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
  let apikey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  try {
    const k = keysRaw ? (JSON.parse(keysRaw) as Record<string, string>).default : undefined;
    if (k) apikey = k;
  } catch {
    // mantém a chave legada
  }
  if (!url || !apikey) return null;
  const res = await fetch(`${url.replace(/\/$/, "")}/auth/v1/user`, { headers: { apikey, authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
  if (!res.ok) return null;
  const u = (await res.json()) as { id?: string };
  return typeof u.id === "string" ? u.id : null;
}

if (import.meta.main) {
  Deno.serve((req) =>
    handle(req, {
      env: (n) => Deno.env.get(n),
      sql: () => postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1 }),
      getUserId: authUser,
      zernio: () => new ZernioClient({ apiKey: Deno.env.get("ZERNIO_API_KEY")!, baseUrl: Deno.env.get("ZERNIO_BASE_URL") || undefined }),
      background: work => {
        if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work);
      },
    }),
  );
}
