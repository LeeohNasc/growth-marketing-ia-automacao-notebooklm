import "server-only";
import type { S3Objects } from "@reelsflow/s3";
import { putTarget, recordS3Object, s3Objects, type UserClient } from "@/lib/storage/object-store";

/**
 * Destino S3/R2 da importação por link (Long Video Engine): o mesmo papel do TUS do Supabase, em partes de tamanho
 * fixo (multipart). O estado salvo do motor guarda `s3:<uploadId>` no lugar da URL do TUS. A retomada confere no
 * provedor as partes contíguas já aceitas (a verdade é o provedor, não o estado salvo).
 */
export const S3_REF = "s3:";

/** S3 quando o workspace grava no S3 (mig 56) e o app tem o driver ligado; senão null (TUS de sempre). */
export async function s3ImportObjects(sb: UserClient, path: string): Promise<S3Objects | null> {
  const objects = s3Objects();
  if (!objects) return null;
  const t = await putTarget(sb, path);
  return t?.backend === "s3" && t.kind === "original" ? objects : null;
}

export async function s3Offset(objects: S3Objects, path: string, uploadId: string, chunk: number): Promise<number | null> {
  const parts = await objects.listParts(path, uploadId).catch(() => null);
  if (!parts) return null;
  let off = 0;
  const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i]!.partNumber !== i + 1) break;
    off += sorted[i]!.size;
    if (sorted[i]!.size !== chunk) break; // só a última pode ser menor
  }
  return off;
}

export async function s3Append(objects: S3Objects, path: string, uploadId: string, offset: number, body: Uint8Array, chunk: number): Promise<boolean> {
  if (offset % chunk !== 0) return false;
  await objects.uploadPart(path, uploadId, offset / chunk + 1, body);
  return true;
}

export async function s3Finish(objects: S3Objects, path: string, uploadId: string, size: number): Promise<boolean> {
  const parts = await objects.listParts(path, uploadId).catch(() => null);
  if (!parts?.length) return (await recordS3Object(objects, path, size)).ok; // já concluído numa execução anterior
  await objects.completeMultipart(path, uploadId, parts);
  return (await recordS3Object(objects, path, size)).ok;
}
