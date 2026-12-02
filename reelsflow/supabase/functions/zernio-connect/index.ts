// ReelsFlow · conexão de redes sociais pelo próprio cliente, via autorização hospedada pela Zernio.
//
// POST { action: "start", workspace_id, platform }  → { authUrl }   (o app redireciona o navegador)
// POST { action: "finalize", workspace_id }          → { linked, skipped, failed }
//
// Segurança:
// - Desligada por padrão: só responde com ZERNIO_SELF_CONNECT=true (segredo da função).
// - Usuário confirmado no próprio Supabase Auth (/auth/v1/user), não só pelo gateway; só admin ou dono do workspace.
// - O perfil da Zernio é derivado do workspace NO SERVIDOR e as contas vêm da própria Zernio: nada do navegador
//   (profileId, accountId na volta do OAuth) decide o vínculo. A chave da Zernio nunca sai daqui.
// - Vínculo pela função de banco `link_zernio_account` (negada a usuários; aqui roda com a conexão do servidor).
import postgres from "npm:postgres@3.4.9";
import { finalizeZernioConnect, isZernioPlatform, startZernioConnect, ZernioApiError, ZernioClient } from "./connect.bundle.js";

type Env = (name: string) => string | undefined;
/** Mesmo formato de `LinkInput` do pacote (o .bundle.js não carrega tipos). */
type LinkRow = { accountId: string; profileId: string; platform: string; username: string; displayName: string; avatarUrl: string | null };
type Sql = ReturnType<typeof postgres>;
export type Deps = {
  env: Env;
  sql: () => Sql;
  getUserId: (token: string) => Promise<string | null>;
  zernio: () => InstanceType<typeof ZernioClient>;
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

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const userId = token ? await deps.getUserId(token) : null;
  if (!userId) return json(401, { error: "unauthorized" });

  let body: { action?: unknown; workspace_id?: unknown; platform?: unknown };
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "invalid_body" });
  }
  const workspaceId = typeof body.workspace_id === "string" && /^[0-9a-f-]{36}$/i.test(body.workspace_id) ? body.workspace_id : null;
  if (!workspaceId || (body.action !== "start" && body.action !== "finalize")) return json(400, { error: "invalid_request" });

  const sql = deps.sql();
  try {
    const rows = await sql<{ role: string; name: string; slug: string }[]>`
      select m.role::text as role, w.name, w.slug from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
       where m.workspace_id = ${workspaceId} and m.user_id = ${userId} limit 1`;
    const member = rows[0];
    if (!member || !["admin", "owner"].includes(member.role)) return json(403, { error: "forbidden" });
    const workspace = { id: workspaceId, name: member.name };
    const zernio = deps.zernio();

    if (body.action === "start") {
      if (!isZernioPlatform(body.platform)) return json(400, { error: "unsupported_platform" });
      const appUrl = (deps.env("APP_URL") ?? "").replace(/\/$/, "");
      if (!safeAppUrl(appUrl)) return json(503, { error: "app_url_not_configured" });
      const redirectUrl = `${appUrl}/w/${encodeURIComponent(member.slug)}/accounts?zernio=retorno`;
      const { authUrl } = await startZernioConnect(zernio, { workspace, platform: body.platform, redirectUrl });
      return json(200, { authUrl });
    }

    const failed: Array<{ platform: string; username: string; reason: string }> = [];
    const result = await finalizeZernioConnect(zernio, {
      workspace,
      link: async (a: LinkRow) => {
        try {
          const r = await sql<{ id: string }[]>`
            select public.link_zernio_account(${workspaceId}::uuid, ${a.accountId}, ${a.profileId}, ${a.platform}::public.social_platform,
                                              ${a.username}, ${a.displayName}, ${a.avatarUrl}) as id`;
          return r[0]!.id;
        } catch (e) {
          // Ex.: limite de contas do plano. Uma conta recusada não impede as outras.
          failed.push({ platform: a.platform, username: a.username, reason: String((e as Error).message).includes("plan limit") ? "plan_limit" : "link_failed" });
          return "";
        }
      },
    });
    return json(200, { linked: result.linked.filter((l) => l.id), skipped: result.skipped, failed, profileFound: result.profileFound });
  } catch (e) {
    if (e instanceof ZernioApiError) {
      console.error(JSON.stringify({ level: "error", msg: "zernio connect failed", status: e.status, code: e.code, request_id: e.requestId }));
      return json(502, { error: "provider_error", retryable: e.retryable });
    }
    console.error(JSON.stringify({ level: "error", msg: "zernio connect error", error: String(e) }));
    return json(500, { error: "internal_error" });
  } finally {
    await sql.end({ timeout: 2 });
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
    }),
  );
}
