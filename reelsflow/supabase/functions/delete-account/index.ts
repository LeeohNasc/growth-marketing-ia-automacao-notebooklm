// Zellon AI · exclusão da própria conta (LGPD). verify_jwt ligado: só usuário autenticado.
// A chave secreta é injetada pelo runtime da Supabase e nunca chega ao navegador nem ao app web.
//
// Ordem segura (nada é apagado se uma verificação falhar):
//   1. autentica o usuário pelo próprio JWT;
//   2. recusa (409) se ele for o único proprietário de workspace com outros membros  → sole_owner;
//   3. recusa (409) se algum workspace que seria apagado junto tiver assinatura que ainda pode cobrar → active_subscription,
//      ou assinatura "em cancelamento" sem conferência recente com a Stripe → subscription_unconfirmed;
//   3b. assinatura em cancelamento com período pago restante: exige {"acknowledgePaidPeriod": true} no corpo,
//      senão 409 paid_period_ack_required (a pessoa perde o acesso pago restante, sem reembolso automático);
//   4. apaga o usuário (cascatas do banco removem perfil, vínculos e workspaces só dele; o banco revalida 2 e 3
//      dentro da mesma transação e grava app.account_deletions sem dados pessoais).
// Repetição: se a conta já não existe, responde como concluída (idempotente).
// Logs: só códigos e status HTTP — nunca id, e-mail ou nome.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.119.0";
import { apikeyOnlyFetch, resolveKey } from "../_shared/keys.ts";

export type Deps = {
  env: (name: string) => string | undefined;
  /** Fábrica do cliente (injetável nos testes). */
  client?: (url: string, key: string, opts: Parameters<typeof createClient>[2]) => SupabaseClient;
  log?: (entry: Record<string, unknown>) => void;
};

const json = (status: number, body: Record<string, unknown>) => Response.json(body, { status });

type ErrLike = { status?: number; code?: string; message?: string } | null | undefined;
const isUserGone = (e: ErrLike) =>
  !!e && (e.code === "user_not_found" || e.status === 404 || /user .*(not found|does not exist)/i.test(e.message ?? ""));

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const log = deps.log ?? ((e) => console.log(JSON.stringify(e)));
  const make = deps.client ?? ((u, k, o) => createClient(u, k, o));
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });

  const url = deps.env("SUPABASE_URL");
  // Chaves novas (JSON, "default") com fallback para as legadas durante a migração. Só a origem vai para o log.
  let anon: string, service: string;
  const allowLegacy = deps.env("SUPABASE_KEYS_ALLOW_LEGACY") !== "false";
  try {
    if (!url) throw new Error("no url");
    anon = resolveKey(deps.env, "publishable", { allowLegacy }).key;
    service = resolveKey(deps.env, "secret", { allowLegacy }).key;
  } catch {
    log({ level: "error", msg: "delete-account not configured" });
    return json(503, { error: "not_configured" });
  }

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return json(401, { error: "unauthorized" });
  const body = (await req.json().catch(() => null)) as { acknowledgePaidPeriod?: unknown } | null;
  const acknowledged = body?.acknowledgePaidPeriod === true;

  // Cliente do próprio usuário: auth.uid() nas RPCs é ele (RLS e SECURITY DEFINER com auth.uid()).
  const asUser = make(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: auth, error: authError } = await asUser.auth.getUser(token);
  if (isUserGone(authError as ErrLike)) {
    // O JWT é válido mas a conta já foi excluída (ex.: a resposta anterior se perdeu). Nada a fazer.
    log({ level: "info", msg: "delete-account already deleted" });
    return json(200, { deleted: true, already: true });
  }
  if (authError || !auth?.user) return json(401, { error: "unauthorized" });
  const userId = auth.user.id;

  const check = async (): Promise<Response | null> => {
    const { data: owners, error: e1 } = await asUser.rpc("account_deletion_blockers");
    if (e1) return json(503, { error: "check_failed" });
    if (Array.isArray(owners) && owners.length > 0) {
      return json(409, { error: "sole_owner", workspaces: owners.map((b: { workspace_name: string }) => b.workspace_name) });
    }
    const { data: subs, error: e2 } = await asUser.rpc("account_deletion_subscription_blockers");
    if (e2) return json(503, { error: "check_failed" });
    if (Array.isArray(subs) && subs.length > 0) {
      const rows = subs as { workspace_name: string; reason?: string | null }[];
      const unconfirmed = rows.every((b) => b.reason === "subscription_unconfirmed");
      return json(409, {
        error: unconfirmed ? "subscription_unconfirmed" : "active_subscription",
        workspaces: rows.map((b) => b.workspace_name),
      });
    }
    return null;
  };
  const checkPaid = async (): Promise<Response | null> => {
    const { data: paid, error } = await asUser.rpc("account_deletion_paid_periods");
    if (error) return json(503, { error: "check_failed" });
    if (Array.isArray(paid) && paid.length > 0 && !acknowledged) {
      return json(409, {
        error: "paid_period_ack_required",
        workspaces: (paid as { workspace_name: string; paid_until: string | null }[]).map((p) => ({ name: p.workspace_name, paidUntil: p.paid_until })),
      });
    }
    return null;
  };
  const blocked = (await check()) ?? (await checkPaid());
  if (blocked) {
    log({ level: "info", msg: "delete-account blocked", status: blocked.status });
    return blocked;
  }

  // Chave nova só em `apikey` (Bearer removido quando é a própria chave sb_); legada segue como antes.
  const adminWith = (key: string) =>
    make(url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: apikeyOnlyFetch() } });
  let { error } = await adminWith(service).auth.admin.deleteUser(userId);
  // Chave nova bem formada mas RECUSADA (401/403): com a legada ainda ativa, tenta uma vez com ela.
  const legacy = allowLegacy ? deps.env("SUPABASE_SERVICE_ROLE_KEY") : undefined;
  const status = (error as ErrLike)?.status;
  if (error && (status === 401 || status === 403) && legacy && legacy !== service) {
    log({ level: "error", msg: "delete-account: new secret key rejected, retrying with legacy", status });
    ({ error } = await adminWith(legacy).auth.admin.deleteUser(userId));
  }
  if (error && isUserGone(error as ErrLike)) {
    log({ level: "info", msg: "delete-account already deleted" });
    return json(200, { deleted: true, already: true });
  }
  if (error) {
    // O banco recusou (ex.: alguém entrou no workspace ou a assinatura foi reativada entre a verificação e a
    // exclusão). A transação foi desfeita: nada foi apagado. Reverifica para devolver o motivo compreensível.
    log({ level: "error", msg: "delete-account failed", status: (error as ErrLike)?.status ?? null });
    const reason = await check().catch(() => null);
    return reason ?? json(500, { error: "delete_failed" });
  }
  log({ level: "info", msg: "delete-account done" });
  return json(200, { deleted: true });
}

if (import.meta.main) {
  Deno.serve((req) => handle(req, { env: (n) => Deno.env.get(n) }));
}
