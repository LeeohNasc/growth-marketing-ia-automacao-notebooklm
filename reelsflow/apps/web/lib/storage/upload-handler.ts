import "server-only";
import { MAX_SINGLE_PUT_BYTES, SINGLE_PUT_TYPES, putTarget, recordS3Object, storageConfig, workspaceOf, type StorageConfig, type UserClient } from "@/lib/storage/object-store";
import { S3Objects } from "@reelsflow/s3";

/** Tamanho das partes do envio multipart (mínimo do S3: 5 MiB, exceto a última). */
export const PART_SIZE = 8 * 1024 * 1024;
const MAX_PARTS_PER_SIGN = 100;
const hits = new Map<string, number[]>();
/** Reserva local (por instância): só se a função do banco ainda não existir (mig 57 não aplicada). */
function localRateLimited(userId: string): boolean {
  const now = Date.now();
  const recent = (hits.get(userId) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(userId, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > 120; // igual ao limite por minuto do banco (mig 58)
}
/**
 * Limite global e persistente (mig 57): 120/min e 1.500/h por usuário (mig 58; eram 600 e 6.000 na 57), contados no banco com auth.uid() da sessão,
 * valendo para todas as instâncias. Função ausente → reserva local. Outro erro do banco → recusa (503): sem o banco
 * a rota não autoriza envio de qualquer forma.
 */
async function rateLimited(supabase: UserClient, userId: string): Promise<Res | null> {
  const { data, error } = await supabase.rpc("storage_rate_check");
  if (error) {
    const missing = error.code === "PGRST202" || error.code === "42883";
    if (missing) return localRateLimited(userId) ? err(429, "rate_limited") : null;
    return err(503, "rate_check_unavailable");
  }
  const r = data as { allowed?: boolean; retry_after?: number } | null;
  return r?.allowed === false ? { status: 429, body: { error: "rate_limited", retryAfter: Math.max(1, Number(r.retry_after ?? 1)) } } : null;
}
export const __resetUploadRateLimit = () => hits.clear();

type Res = { status: number; body: Record<string, unknown> };
const err = (status: number, error: string): Res => ({ status, body: { error } });
const partLength = (total: number, n: number) => Math.max(0, Math.min(PART_SIZE, total - (n - 1) * PART_SIZE));
const partCount = (total: number) => Math.max(1, Math.ceil(total / PART_SIZE));
// Validade das URLs assinadas de envio (arquivo ≤ 50 MB; a expiração vale para o início da requisição).
const PUT_TTL_S = 300;
const PART_TTL_S = 900;
const str = (v: unknown, max = 600) => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);

/**
 * Núcleo das rotas de envio para S3/R2. Autorização em todas as ações: sessão + `storage_put_target(path)` (o mesmo
 * que as políticas de INSERT do storage.objects). Tamanho e tipo vão assinados nas URLs; a conclusão relê as partes no
 * provedor (não confia na lista do navegador) e confere o tamanho final com o registrado em begin_media_upload.
 */
export async function handleStorageUpload(supabase: UserClient, userId: string | null, body: unknown, cfg: StorageConfig = storageConfig(), fetchImpl?: typeof fetch): Promise<Res> {
  if (cfg.driver !== "s3") return err(404, "disabled");
  if (!userId) return err(401, "unauthenticated");
  const limited = await rateLimited(supabase, userId);
  if (limited) return limited;
  const b = (body ?? {}) as Record<string, unknown>;
  const action = str(b.action, 20);
  const path = str(b.path);
  if (!action || !path || !workspaceOf(path)) return err(400, "invalid");
  const objects = new S3Objects(cfg.s3, fetchImpl);

  if (action === "copy") {
    const from = str(b.from);
    const t = await putTarget(supabase, path);
    if (!from || !t || t.kind !== "card_source") return err(403, "forbidden");
    if (t.backend === "supabase") return { status: 200, body: { mode: "supabase" } };
    if (workspaceOf(from) !== t.workspace_id) return err(403, "forbidden");
    if ((await objects.size(from)) === null) return err(404, "missing"); // ainda no Supabase: o navegador reenvia
    await objects.copyObject(from, path);
    return { status: 200, body: { mode: "s3", ok: true } };
  }

  const t = await putTarget(supabase, path);
  if (!t) return err(403, "forbidden");
  if (t.backend === "supabase") return { status: 200, body: { mode: "supabase" } };

  if (action === "put") {
    const size = Number(b.size);
    const mime = str(b.mime, 60);
    if (!Number.isInteger(size) || size <= 0 || size > MAX_SINGLE_PUT_BYTES) return err(413, "too_large");
    if (!mime || !SINGLE_PUT_TYPES.includes(mime)) return err(415, "bad_type");
    if (t.kind === "thumbnail" && (mime !== "image/jpeg" || size > 2 * 1024 * 1024)) return err(415, "bad_type");
    if (t.kind === "original" && (size !== t.size_bytes || (t.mime && mime !== t.mime))) return err(409, "size_mismatch");
    return { status: 200, body: { mode: "s3", url: objects.presignPut(path, size, mime, PUT_TTL_S), headers: { "content-type": mime } } };
  }
  if (action === "confirm") {
    if (t.kind !== "original") return { status: 200, body: { mode: "s3", ok: true } };
    const r = await recordS3Object(objects, path, t.size_bytes);
    return r.ok ? { status: 200, body: { mode: "s3", ok: true, size: r.size } } : err(r.reason === "server" ? 503 : 409, r.reason);
  }

  // multipart: só para o original pré-registrado
  if (t.kind !== "original" || !t.size_bytes) return err(403, "forbidden");
  const total = t.size_bytes;
  if (action === "mp_create") {
    const uploadId = await objects.createMultipart(path, t.mime ?? "application/octet-stream");
    return { status: 200, body: { mode: "s3", uploadId, partSize: PART_SIZE, parts: partCount(total) } };
  }
  const uploadId = str(b.uploadId, 1024);
  if (!uploadId) return err(400, "invalid");
  if (action === "mp_sign") {
    const nums = Array.isArray(b.parts) ? b.parts : [];
    if (!nums.length || nums.length > MAX_PARTS_PER_SIGN) return err(400, "invalid");
    const max = partCount(total);
    const urls: Record<number, string> = {};
    for (const raw of nums) {
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1 || n > max) return err(400, "invalid_part");
      urls[n] = objects.presignPart(path, uploadId, n, PART_TTL_S, partLength(total, n));
    }
    return { status: 200, body: { mode: "s3", urls } };
  }
  if (action === "mp_list") {
    const parts = await objects.listParts(path, uploadId).catch(() => null);
    if (!parts) return err(404, "no_upload");
    return { status: 200, body: { mode: "s3", parts: parts.map((p) => ({ partNumber: p.partNumber, size: p.size })) } };
  }
  if (action === "mp_complete") {
    const parts = await objects.listParts(path, uploadId).catch(() => null);
    if (!parts) return err(404, "no_upload");
    const n = partCount(total);
    const sorted = [...parts].sort((a, b2) => a.partNumber - b2.partNumber);
    const okParts = sorted.length === n && sorted.every((p, i) => p.partNumber === i + 1 && p.size === partLength(total, i + 1));
    if (!okParts) return err(409, "incomplete");
    await objects.completeMultipart(path, uploadId, sorted);
    const r = await recordS3Object(objects, path, total);
    return r.ok ? { status: 200, body: { mode: "s3", ok: true, size: r.size } } : err(r.reason === "server" ? 503 : 409, r.reason);
  }
  if (action === "mp_abort") {
    await objects.abortMultipart(path, uploadId);
    return { status: 200, body: { mode: "s3", ok: true } };
  }
  return err(400, "invalid");
}
