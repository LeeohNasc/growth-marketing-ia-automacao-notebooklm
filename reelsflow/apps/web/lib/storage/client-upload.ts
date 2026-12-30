"use client";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Envios do navegador para o bucket `media`. Sem `NEXT_PUBLIC_STORAGE_DRIVER=s3` (padrão): exatamente o envio direto
 * ao Supabase Storage de antes. Com ela, o servidor decide por workspace (mig 56) e devolve URLs pré-assinadas do
 * S3/R2 — com tamanho e tipo assinados — ou manda seguir pelo Supabase.
 */
export const S3_CAPABLE = process.env.NEXT_PUBLIC_STORAGE_DRIVER === "s3";

type UploadErr = { error: { message: string } | null };

async function api<T = Record<string, unknown>>(body: Record<string, unknown>, fetchImpl: typeof fetch = fetch): Promise<T & { error?: string; mode?: "s3" | "supabase" }> {
  const res = await fetchImpl("/api/storage/upload", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  return res.ok ? json : ({ ...json, error: json.error ?? `http_${res.status}` } as T & { error: string });
}

/** Grava um objeto (miniatura, origem de card, arquivo final pequeno). Mesmo formato de retorno do supabase-js. */
export async function putMediaObject(supabase: SupabaseClient, path: string, blob: Blob, contentType: string): Promise<UploadErr> {
  const viaSupabase = async () => {
    const { error } = await supabase.storage.from("media").upload(path, blob, { contentType, upsert: false });
    return { error: error ? { message: error.message } : null };
  };
  if (!S3_CAPABLE) return viaSupabase();
  const t = await api<{ url?: string; headers?: Record<string, string> }>({ action: "put", path, size: blob.size, mime: contentType });
  if (t.error) return { error: { message: t.error } };
  if (t.mode !== "s3" || !t.url) return viaSupabase();
  const body = blob.type === contentType ? blob : new Blob([blob], { type: contentType });
  const res = await fetch(t.url, { method: "PUT", headers: t.headers, body }).catch(() => null);
  if (!res?.ok) return { error: { message: `put_${res?.status ?? "network"}` } };
  const c = await api({ action: "confirm", path });
  return { error: c.error ? { message: c.error } : null };
}

/** Copia um objeto do mesmo workspace (origem de card). Erro = o chamador reenvia o arquivo. */
export async function copyMediaObject(supabase: SupabaseClient, from: string, to: string): Promise<UploadErr> {
  const viaSupabase = async () => {
    const { error } = await supabase.storage.from("media").copy(from, to);
    return { error: error ? { message: error.message } : null };
  };
  if (!S3_CAPABLE) return viaSupabase();
  const r = await api({ action: "copy", path: to, from });
  if (r.error) return { error: { message: r.error } };
  return r.mode === "s3" ? { error: null } : viaSupabase();
}

// ── Envio multipart retomável (originais) ────────────────────────────────────────────────────────────────────
const KEY = (path: string) => `zellon.mp.${path}`;
export type MultipartOptions = {
  onProgress?: (sent: number, total: number) => void;
  signal?: AbortSignal;
  concurrency?: number;
  retries?: number;
  fetchImpl?: typeof fetch;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  sleep?: (ms: number) => Promise<void>;
};
export class MultipartError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

/**
 * Decide o caminho do original: "supabase" (TUS de sempre) ou inicia/retoma o multipart do S3.
 * Retomar: o uploadId fica salvo por caminho; as partes já aceitas pelo provedor (listadas pelo servidor) são puladas.
 */
export async function multipartTarget(path: string, opts: Pick<MultipartOptions, "fetchImpl" | "storage"> = {}): Promise<{ mode: "supabase" } | { mode: "s3"; uploadId: string; partSize: number; resumed: boolean }> {
  if (!S3_CAPABLE && !opts.fetchImpl) return { mode: "supabase" };
  const store = opts.storage ?? (typeof localStorage === "undefined" ? undefined : localStorage);
  const saved = store?.getItem(KEY(path));
  if (saved) {
    const s = JSON.parse(saved) as { uploadId: string; partSize: number };
    const l = await api<{ parts?: unknown[] }>({ action: "mp_list", path, uploadId: s.uploadId }, opts.fetchImpl);
    if (!l.error && l.mode === "s3") return { mode: "s3", uploadId: s.uploadId, partSize: s.partSize, resumed: true };
    store?.removeItem(KEY(path));
  }
  const c = await api<{ uploadId?: string; partSize?: number }>({ action: "mp_create", path }, opts.fetchImpl);
  if (c.error) throw new MultipartError(c.error);
  if (c.mode !== "s3" || !c.uploadId || !c.partSize) return { mode: "supabase" };
  store?.setItem(KEY(path), JSON.stringify({ uploadId: c.uploadId, partSize: c.partSize }));
  return { mode: "s3", uploadId: c.uploadId, partSize: c.partSize, resumed: false };
}

export async function multipartUpload(file: Blob, path: string, target: { uploadId: string; partSize: number }, opts: MultipartOptions = {}): Promise<{ size: number }> {
  const f = opts.fetchImpl ?? fetch;
  const store = opts.storage ?? (typeof localStorage === "undefined" ? undefined : localStorage);
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const retries = opts.retries ?? 5;
  const total = Math.max(1, Math.ceil(file.size / target.partSize));
  const listed = await api<{ parts?: { partNumber: number; size: number }[] }>({ action: "mp_list", path, uploadId: target.uploadId }, f);
  if (listed.error) throw new MultipartError(listed.error);
  const expected = (n: number) => Math.min(target.partSize, file.size - (n - 1) * target.partSize);
  const done = new Set((listed.parts ?? []).filter((p) => p.size === expected(p.partNumber)).map((p) => p.partNumber));
  let sent = [...done].reduce((s, n) => s + expected(n), 0);
  opts.onProgress?.(sent, file.size);
  const pending = Array.from({ length: total }, (_, i) => i + 1).filter((n) => !done.has(n));

  let urls: Record<number, string> = {};
  const signBatch = async (nums: number[]) => {
    const s = await api<{ urls?: Record<number, string> }>({ action: "mp_sign", path, uploadId: target.uploadId, parts: nums }, f);
    if (s.error || !s.urls) throw new MultipartError(s.error ?? "sign_failed");
    urls = { ...urls, ...s.urls };
  };
  for (let i = 0; i < pending.length; i += 100) await signBatch(pending.slice(i, i + 100));

  let next = 0;
  const worker = async () => {
    while (next < pending.length) {
      const n = pending[next++]!;
      const chunk = file.slice((n - 1) * target.partSize, (n - 1) * target.partSize + expected(n));
      for (let attempt = 0; ; attempt++) {
        if (opts.signal?.aborted) throw new MultipartError("aborted");
        const res = await f(urls[n]!, { method: "PUT", body: chunk, signal: opts.signal }).catch(() => null);
        if (res?.ok) break;
        if (res && res.status === 403 && attempt === 0) { await signBatch([n]); continue; } // URL expirada
        if (attempt >= retries) throw new MultipartError(`part_${n}_${res?.status ?? "network"}`);
        await sleep(Math.min(20_000, 1000 * 2 ** attempt));
      }
      sent += expected(n);
      opts.onProgress?.(sent, file.size);
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.concurrency ?? 3, Math.max(1, pending.length)) }, worker));
  const c = await api<{ size?: number }>({ action: "mp_complete", path, uploadId: target.uploadId }, f);
  if (c.error) throw new MultipartError(c.error);
  store?.removeItem(KEY(path));
  return { size: c.size ?? file.size };
}

export async function multipartAbort(path: string, uploadId: string, opts: Pick<MultipartOptions, "fetchImpl" | "storage"> = {}) {
  const store = opts.storage ?? (typeof localStorage === "undefined" ? undefined : localStorage);
  store?.removeItem(KEY(path));
  await api({ action: "mp_abort", path, uploadId }, opts.fetchImpl).catch(() => undefined);
}
