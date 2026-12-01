/**
 * Callback de exclusão de dados da Meta — lógica pura (só APIs web: Request, Response, crypto.subtle),
 * para rodar igual na Edge Function (Deno) e nos testes (Node).
 *
 * Contrato da Meta: POST application/x-www-form-urlencoded com `signed_request` = "<assinatura>.<payload>"
 * em base64url, assinatura = HMAC-SHA256(payload codificado, app secret). Resposta JSON com
 * { url, confirmation_code } — a URL é montada pelo app (domínio público), aqui só o código.
 *
 * Nunca registra o signed_request, o segredo nem o id do usuário: os logs têm só o resultado.
 */
export type DeletionDeps = {
  /** Segredo do app da Meta (segredo da Edge Function). Ausente = 503 not_configured. */
  appSecret: string | undefined;
  /** Executa public.meta_data_deletion(user_id) e devolve o código de confirmação. */
  deleteForUser: (metaUserId: string) => Promise<string | null>;
  log?: (entry: Record<string, unknown>) => void;
};

const MAX_BODY = 16 * 1024;

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

function b64urlToBytes(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*={0,2}$/.test(s)) return null;
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=");
  try {
    const bin = atob(b64);
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!;
  return d === 0;
}

/** Valida o signed_request; devolve o user_id da Meta ou null. */
export async function verifySignedRequest(signed: string, appSecret: string): Promise<string | null> {
  if (!signed || !appSecret || signed.length > MAX_BODY) return null;
  const dot = signed.indexOf(".");
  if (dot <= 0) return null;
  const sig = b64urlToBytes(signed.slice(0, dot));
  const encodedPayload = signed.slice(dot + 1);
  const payloadBytes = b64urlToBytes(encodedPayload);
  if (!sig || !payloadBytes) return null;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(encodedPayload)));
  if (!timingSafeEqual(sig, expected)) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(payloadBytes)) as { algorithm?: unknown; user_id?: unknown };
    if (String(payload.algorithm).toUpperCase() !== "HMAC-SHA256") return null;
    const id = typeof payload.user_id === "string" || typeof payload.user_id === "number" ? String(payload.user_id) : "";
    return /^[0-9A-Za-z_-]{1,128}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export async function handleDeletionRequest(req: Request, deps: DeletionDeps): Promise<Response> {
  const log = deps.log ?? (() => {});
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });
  if (!deps.appSecret) {
    log({ level: "error", msg: "meta data deletion not configured" });
    return json(503, { error: "not_configured" });
  }
  const length = Number(req.headers.get("content-length") ?? "0");
  if (length > MAX_BODY) return json(413, { error: "payload_too_large" });
  let signed = "";
  try {
    const text = await req.text();
    if (text.length > MAX_BODY) return json(413, { error: "payload_too_large" });
    signed = new URLSearchParams(text).get("signed_request") ?? "";
  } catch {
    return json(400, { error: "invalid_body" });
  }
  const userId = await verifySignedRequest(signed, deps.appSecret);
  if (!userId) {
    log({ level: "warn", msg: "meta data deletion: invalid signed_request" });
    return json(400, { error: "invalid_signed_request" });
  }
  try {
    const code = await deps.deleteForUser(userId);
    if (!code) throw new Error("no confirmation code");
    log({ level: "info", msg: "meta data deletion completed" });
    return json(200, { confirmation_code: code });
  } catch {
    log({ level: "error", msg: "meta data deletion failed" });
    return json(500, { error: "failed" });
  }
}
