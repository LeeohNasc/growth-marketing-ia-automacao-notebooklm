import "server-only";
import { S3Objects, type S3Config } from "@reelsflow/s3";

/**
 * Armazenamento de mídia do app (bucket `media`). Padrão: Supabase Storage (comportamento atual, inalterado).
 * `STORAGE_DRIVER=s3` + `S3_*` completos liga o driver S3 (Cloudflare R2/B2/AWS) — PREPARADO, NÃO LIGADO em nenhum
 * ambiente. Não ligar antes da fase 2 (uploads do navegador por multipart, ver docs/ARMAZENAMENTO_EGRESS.md).
 *
 * Diferença de segurança: no Supabase, quem assina é o usuário (RLS + concessão de egress da mig 54). No S3, quem assina
 * é o servidor com a chave do bucket — então o app só assina caminhos de workspaces dos quais o usuário é membro
 * (checado aqui) e, para vídeo, só depois de `egress_reserve` (já centralizado em getPlaybackAction/reserveEgress).
 */
export type StorageDriver = "supabase" | "s3";

export type StorageConfig = { driver: "supabase" } | { driver: "s3"; s3: S3Config };

export function storageConfig(env: NodeJS.ProcessEnv = process.env): StorageConfig {
  if (env.STORAGE_DRIVER !== "s3") return { driver: "supabase" };
  const { S3_ENDPOINT, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = env;
  if (!S3_ENDPOINT || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY || !/^https?:\/\//.test(S3_ENDPOINT)) {
    // Configuração incompleta nunca liga o S3 pela metade: continua no Supabase e avisa nos logs.
    console.error("[storage] STORAGE_DRIVER=s3 sem S3_ENDPOINT/S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY válidos; usando Supabase.");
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

/** Cliente mínimo do Supabase usado aqui (o do usuário, com RLS). */
type UserClient = {
  storage: { from(bucket: string): { createSignedUrls(paths: string[], expiresIn: number): PromiseLike<{ data: { path: string | null; signedUrl: string; error: string | null }[] | null }> } };
  from(table: "workspace_members"): { select(cols: string): PromiseLike<{ data: { workspace_id: string }[] | null }> };
};

const WS_PREFIX = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\//;

/**
 * URLs de leitura de curta duração. Supabase: assinadas pelo usuário (RLS decide). S3: pré-assinadas pelo servidor, só
 * para caminhos de workspaces do usuário (as linhas de workspace_members visíveis a ele pela RLS).
 */
export async function signReadUrls(
  supabase: UserClient,
  paths: string[],
  expiresIn: number,
  cfg: StorageConfig = storageConfig(),
  now: Date = new Date(),
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = [...new Set(paths)];
  if (!unique.length) return out;
  if (cfg.driver === "supabase") {
    const { data } = await supabase.storage.from("media").createSignedUrls(unique, expiresIn);
    for (const d of data ?? []) if (d.path && d.signedUrl && !d.error) out.set(d.path, d.signedUrl);
    return out;
  }
  const { data: rows } = await supabase.from("workspace_members").select("workspace_id");
  const mine = new Set((rows ?? []).map((r) => r.workspace_id));
  const objects = new S3Objects(cfg.s3);
  for (const p of unique) {
    const ws = WS_PREFIX.exec(p)?.[1];
    if (!ws || !mine.has(ws) || p.includes("..")) continue;
    out.set(p, objects.presignGet(p, Math.min(expiresIn, 3600), now));
  }
  return out;
}

/** Operações S3 do servidor (multipart, HEAD). null quando o driver é Supabase. */
export function s3Objects(cfg: StorageConfig = storageConfig()): S3Objects | null {
  return cfg.driver === "s3" ? new S3Objects(cfg.s3) : null;
}
