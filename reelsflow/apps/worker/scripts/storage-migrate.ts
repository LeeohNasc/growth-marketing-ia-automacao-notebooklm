/**
 * Migração/reversão do armazenamento de UM workspace (Supabase ⇄ S3/R2). Padrão: simulação (lista o que copiaria).
 *   tsx scripts/storage-migrate.ts --workspace <uuid> --mode migrate|revert [--apply] [--settle-ms 30000]
 * Espera o cache de estado (15 s) expirar, repete passadas até não haver objeto novo e só muda o estado final
 * sem envios pendentes no workspace (senão deixa em migrating/reverting e informa o motivo).
 * Variáveis: DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, S3_ENDPOINT, S3_BUCKET, S3_REGION,
 * S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY e STORAGE_MIGRATE_CONFIRM=<ref do projeto Supabase> (trava contra projeto errado).
 * Nunca apaga nada da origem. Copiar do Supabase gera egress uma vez (≈ volume do workspace).
 */
import os from "node:os";
import pg from "pg";
import { SupabaseStorage } from "../src/storage";
import { S3Storage } from "../src/s3";
import { migrateWorkspace } from "../src/storage-migrate";

const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };
const workspaceId = arg("workspace") ?? "";
const mode = arg("mode") as "migrate" | "revert";
const apply = process.argv.includes("--apply");
const env = process.env;
const ref = new URL(env.SUPABASE_URL ?? "http://x").hostname.split(".")[0];
if (!["migrate", "revert"].includes(mode)) throw new Error("--mode migrate|revert");
if (apply && env.STORAGE_MIGRATE_CONFIRM !== ref) throw new Error(`defina STORAGE_MIGRATE_CONFIRM=${ref} para confirmar o projeto`);
for (const k of ["DATABASE_URL", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "S3_ENDPOINT", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]) if (!env[k]) throw new Error(`${k} ausente`);
const db = new pg.Pool({ connectionString: env.DATABASE_URL, max: 4 });
const supabase = new SupabaseStorage(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!);
const s3 = new S3Storage({ endpoint: env.S3_ENDPOINT!, region: env.S3_REGION || "auto", bucket: env.S3_BUCKET || "media", accessKeyId: env.S3_ACCESS_KEY_ID!, secretAccessKey: env.S3_SECRET_ACCESS_KEY! });
const r = await migrateWorkspace({ db, supabase, s3, from: supabase, to: s3, workspaceId, direction: "to_s3", mode, tmpDir: os.tmpdir(), dryRun: !apply, log: console.log, settleMs: Number(arg("settle-ms") ?? 30_000) });
console.log(JSON.stringify({ apply, mode, workspaceId, objects: r.planned.length, verified: r.verified, skipped: r.skipped, failed: r.failed, bytes: r.bytes, state: r.state, passes: r.passes, blocked: r.blocked, failures: r.failures.slice(0, 20) }, null, 2));
await db.end();
