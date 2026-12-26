import "server-only";
import { S3Objects, type S3Config } from "@reelsflow/s3";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Armazenamento de mídia do app (bucket `media`). Padrão: Supabase Storage (comportamento atual, inalterado).
 *
 * Ligar o S3 (Cloudflare R2/B2/AWS) exige DUAS coisas: `NEXT_PUBLIC_STORAGE_DRIVER=s3` + `S3_*` completos no app
 * (o navegador usa a variável pública para consultar o servidor antes de enviar) e, por workspace, o estado de
 * `workspaces.storage_backend` (mig 56): supabase → migrating → s3, com reversão s3 → reverting → supabase.
 * Sem a variável, NENHUM código S3 roda: tudo segue pelo Supabase como antes.
 *
 * Segurança: no Supabase, quem assina é o usuário (RLS + concessão de egress da mig 54). No S3, quem assina é o
 * servidor com a chave do bucket. Por isso: leitura só de workspaces visíveis ao usuário pela RLS (`workspaces`),
 * escrita só onde `storage_put_target` (espelho das políticas de INSERT do storage.objects) autoriza, tamanho e tipo
 * assinados na URL, e o vídeo só depois de `egress_reserve` (getPlaybackAction/reserveEgress).
 */
export type StorageConfig = { driver: "supabase" } | { driver: "s3"; s3: S3Config };
export type WorkspaceBackend = "supabase" | "migrating" | "s3" | "reverting";

export function storageConfig(env: NodeJS.ProcessEnv = process.env): StorageConfig {
  const wanted = env.NEXT_PUBLIC_STORAGE_DRIVER ?? env.STORAGE_DRIVER;
  if (wanted !== "s3") return { driver: "supabase" };
  const { S3_ENDPOINT, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = env;
  if (!S3_ENDPOINT || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY || !/^https?:\/\//.test(S3_ENDPOINT)) {
    // Configuração incompleta nunca liga o S3 pela metade: continua no Supabase e avisa nos logs.
    console.error("[storage] driver s3 sem S3_ENDPOINT/S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY válidos; usando Supabase.");
    return { driver: "supabase" };
  }
  return {
    driver: "s3",
    s3: {
      endpoint: S3_ENDPOINT,
      region: env.S3_REGION || "auto",
      bucket: env.S3_BUCKET || "media",
      accessKeyId: S3_ACCESS_KEY_ID,
      secretAccessKey: S3_SECRET_ACCESS_KEY,
      pathStyle: env.S3_PATH_STYLE !== "false",
    },
  };
}

/** Cliente do usuário (RLS). Tipagem mínima para aceitar o cliente gerado e os falsos dos testes. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type UserClient = any;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const WS_PREFIX = new RegExp(`^(${UUID})/`);
export const workspaceOf = (path: string) => (path.includes("..") || path.includes("//") ? null : (WS_PREFIX.exec(path)?.[1] ?? null));
export const readsS3First = (b: WorkspaceBackend) => b === "s3" || b === "migrating";

/** Estado dos workspaces visíveis ao usuário (a RLS esconde os demais: ausentes = sem acesso). */
export async function workspaceBackends(supabase: UserClient, ids: string[]): Promise<Map<string, WorkspaceBackend>> {
  const out = new Map<string, WorkspaceBackend>();
  if (!ids.length) return out;
  const { data } = await supabase.from("workspaces").select("id, storage_backend").in("id", ids);
  for (const r of (data ?? []) as { id: string; storage_backend?: WorkspaceBackend }[]) out.set(r.id, r.storage_backend ?? "supabase");
  return out;
}

async function supabaseSign(supabase: UserClient, paths: string[], expiresIn: number) {
  const out = new Map<string, string>();
  if (!paths.length) return out;
  const { data } = await supabase.storage.from("media").createSignedUrls(paths, expiresIn);
  for (const d of (data ?? []) as { path: string | null; signedUrl: string; error: string | null }[]) if (d.path && d.signedUrl && !d.error) out.set(d.path, d.signedUrl);
  return out;
}

async function mapLimit<T>(items: T[], limit: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (i < items.length) await fn(items[i++]!); }));
}

/**
 * URLs de leitura de curta duração. Supabase: assinadas pelo usuário (RLS decide). S3: pré-assinadas pelo servidor,
 * só para workspaces visíveis ao usuário; durante a migração, o objeto ainda não copiado cai no Supabase (e na
 * reversão, o contrário).
 */
export async function signReadUrls(supabase: UserClient, paths: string[], expiresIn: number, cfg: StorageConfig = storageConfig(), now: Date = new Date()): Promise<Map<string, string>> {
  const unique = [...new Set(paths)];
  if (!unique.length) return new Map();
  if (cfg.driver === "supabase") return supabaseSign(supabase, unique, expiresIn);
  const objects = new S3Objects(cfg.s3);
  const ttl = Math.min(expiresIn, 3600);
  const backends = await workspaceBackends(supabase, [...new Set(unique.map(workspaceOf).filter((x): x is string => Boolean(x)))]);
  const out = new Map<string, string>();
  const viaSupabase: string[] = [];
  const reverting: string[] = [];
  const migrating: string[] = [];
  for (const p of unique) {
    const ws = workspaceOf(p);
    const b = ws ? backends.get(ws) : undefined;
    if (!b) continue; // sem acesso (ou caminho inválido): não assina
    if (b === "s3") out.set(p, objects.presignGet(p, ttl, now));
    else if (b === "migrating") migrating.push(p);
    else if (b === "reverting") reverting.push(p);
    else viaSupabase.push(p);
  }
  await mapLimit(migrating, 8, async (p) => {
    if ((await objects.size(p).catch(() => null)) !== null) out.set(p, objects.presignGet(p, ttl, now));
    else viaSupabase.push(p);
  });
  for (const [k, v] of await supabaseSign(supabase, viaSupabase, expiresIn)) out.set(k, v);
  const rev = await supabaseSign(supabase, reverting, expiresIn);
  for (const p of reverting) out.set(p, rev.get(p) ?? objects.presignGet(p, ttl, now));
  return out;
}

/** Bytes de um objeto do workspace (transcrição). null = inexistente ou sem acesso. */
export async function readObjectBytes(supabase: UserClient, path: string, cfg: StorageConfig = storageConfig()): Promise<ArrayBuffer | null> {
  const fromSupabase = async () => {
    const { data, error } = await supabase.storage.from("media").download(path);
    return error || !data ? null : ((await (data as Blob).arrayBuffer()) as ArrayBuffer);
  };
  if (cfg.driver === "supabase") return fromSupabase();
  const ws = workspaceOf(path);
  const b = ws ? (await workspaceBackends(supabase, [ws])).get(ws) : undefined;
  if (!b) return null;
  const objects = new S3Objects(cfg.s3);
  if (b === "supabase") return fromSupabase();
  if (b === "reverting") return (await fromSupabase()) ?? objects.getObject(path);
  return (await objects.getObject(path)) ?? (b === "migrating" ? fromSupabase() : null);
}

export type PutTarget = { workspace_id: string; backend: "supabase" | "s3"; kind: "original" | "thumbnail" | "card_source"; media_id?: string; size_bytes: number | null; mime: string | null };

/** Destino autorizado de uma escrita (null = proibido). */
export async function putTarget(supabase: UserClient, path: string): Promise<PutTarget | null> {
  if (!workspaceOf(path)) return null;
  const { data, error } = await supabase.rpc("storage_put_target", { p_path: path });
  return error ? null : ((data as PutTarget | null) ?? null);
}

/** Confere o objeto gravado no S3 (HEAD) e registra o recibo usado por complete_media_upload. */
export async function recordS3Object(objects: S3Objects, path: string, expectedSize: number | null): Promise<{ ok: true; size: number } | { ok: false; reason: "missing" | "size" | "server" }> {
  const size = await objects.size(path);
  if (size === null) return { ok: false, reason: "missing" };
  if (expectedSize !== null && size !== expectedSize) return { ok: false, reason: "size" };
  const admin = createAdminClient();
  if (!admin) return { ok: false, reason: "server" };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (admin as any).rpc("storage_record_object", { p_path: path, p_size: size });
  return error ? { ok: false, reason: "server" } : { ok: true, size };
}

export const MAX_SINGLE_PUT_BYTES = 50 * 1024 * 1024; // mesmo limite por arquivo do bucket `media`
export const SINGLE_PUT_TYPES = ["video/mp4", "video/quicktime", "video/webm", "image/jpeg", "image/png", "image/webp", "audio/mpeg", "audio/mp4"];

/** Escrita feita pelo SERVIDOR em nome do usuário (importação): mesma autorização da escrita direta. */
export async function putObjectServer(supabase: UserClient, path: string, body: Uint8Array, mime: string, cfg: StorageConfig = storageConfig()): Promise<{ error: { message: string } | null }> {
  if (cfg.driver === "supabase") {
    const { error } = await supabase.storage.from("media").upload(path, body, { contentType: mime, upsert: false });
    return { error: error ? { message: error.message } : null };
  }
  const t = await putTarget(supabase, path);
  if (!t) return { error: { message: "forbidden" } };
  if (t.backend === "supabase") {
    const { error } = await supabase.storage.from("media").upload(path, body, { contentType: mime, upsert: false });
    return { error: error ? { message: error.message } : null };
  }
  if (body.byteLength > MAX_SINGLE_PUT_BYTES) return { error: { message: "too_large" } };
  const objects = new S3Objects(cfg.s3);
  await objects.putObject(path, body, mime);
  if (t.kind === "original") {
    const r = await recordS3Object(objects, path, t.size_bytes);
    if (!r.ok) return { error: { message: r.reason } };
  }
  return { error: null };
}

/** Nomes dos objetos sob `{ws}/{media}` (importação: espera a miniatura). */
export async function listNames(supabase: UserClient, prefix: string, cfg: StorageConfig = storageConfig()): Promise<string[]> {
  const fromSupabase = async () => (((await supabase.storage.from("media").list(prefix)).data ?? []) as { name: string }[]).map((f) => f.name);
  if (cfg.driver === "supabase") return fromSupabase();
  const ws = workspaceOf(prefix + "/");
  const b = ws ? (await workspaceBackends(supabase, [ws])).get(ws) : undefined;
  if (!b) return [];
  if (b === "supabase") return fromSupabase();
  const s3 = (await new S3Objects(cfg.s3).list(prefix + "/")).map((k) => k.slice(prefix.length + 1)).filter((k) => k && !k.includes("/"));
  return b === "s3" ? s3 : [...new Set([...s3, ...(await fromSupabase())])];
}

/** Operações S3 do servidor (multipart, HEAD). null quando o driver é Supabase. */
export function s3Objects(cfg: StorageConfig = storageConfig()): S3Objects | null {
  return cfg.driver === "s3" ? new S3Objects(cfg.s3) : null;
}
