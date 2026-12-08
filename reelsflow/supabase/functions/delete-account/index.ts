// Zellon AI · exclusão da própria conta (LGPD). verify_jwt ligado: só usuário autenticado.
// A service role é injetada pelo runtime da Supabase e nunca chega ao navegador nem ao app web.
import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import { apikeyOnlyFetch, resolveKey } from "../_shared/keys.ts";

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  const url = Deno.env.get("SUPABASE_URL")!;
  // Chaves novas (JSON, "default") com fallback para as legadas durante a migração. Só a origem vai para o log.
  let anon: string, service: string;
  try {
    const allowLegacy = Deno.env.get("SUPABASE_KEYS_ALLOW_LEGACY") !== "false";
    const pub = resolveKey((n) => Deno.env.get(n), "publishable", { allowLegacy });
    const sec = resolveKey((n) => Deno.env.get(n), "secret", { allowLegacy });
    anon = pub.key;
    service = sec.key;
    console.log(JSON.stringify({ level: "info", msg: "delete-account key source", publishable: pub.source, secret: sec.source }));
  } catch {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }
  const authHeader = req.headers.get("authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token) return Response.json({ error: "unauthorized" }, { status: 401 });

  // Cliente do próprio usuário: auth.uid() nas RPCs é ele.
  const asUser = createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: auth, error: authError } = await asUser.auth.getUser(token);
  if (authError || !auth.user) return Response.json({ error: "unauthorized" }, { status: 401 });

  const { data: blockers, error: blockersError } = await asUser.rpc("account_deletion_blockers");
  if (blockersError) return Response.json({ error: "check_failed" }, { status: 500 });
  if (Array.isArray(blockers) && blockers.length > 0) {
    return Response.json({ error: "sole_owner", workspaces: blockers.map((b: { workspace_name: string }) => b.workspace_name) }, { status: 409 });
  }

  // Chave nova só em `apikey` (Bearer removido quando é a própria chave sb_); legada segue como antes.
  const adminWith = (key: string) =>
    createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: apikeyOnlyFetch() } });
  let { error } = await adminWith(service).auth.admin.deleteUser(auth.user.id);
  // Chave nova bem formada mas RECUSADA (401/403): com a legada ainda ativa, tenta uma vez com ela.
  // Só quando a legada ainda é permitida (SUPABASE_KEYS_ALLOW_LEGACY != "false").
  const legacy = Deno.env.get("SUPABASE_KEYS_ALLOW_LEGACY") === "false" ? undefined : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const status = (error as { status?: number } | null)?.status;
  if (error && (status === 401 || status === 403) && legacy && legacy !== service) {
    console.error(JSON.stringify({ level: "error", msg: "delete-account: new secret key rejected, retrying with legacy", status }));
    ({ error } = await adminWith(legacy).auth.admin.deleteUser(auth.user.id));
  }
  if (error) {
    console.error(JSON.stringify({ level: "error", msg: "delete-account failed", status: (error as { status?: number }).status ?? null }));
    return Response.json({ error: "delete_failed" }, { status: 500 });
  }
  return Response.json({ deleted: true });
});
