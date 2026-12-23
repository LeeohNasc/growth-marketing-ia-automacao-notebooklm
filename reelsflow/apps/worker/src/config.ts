import os from "node:os";
import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  WORKER_ID: z.string().default(`${os.hostname()}-${process.pid}`),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
  WORKER_POLL_MS: z.coerce.number().int().min(250).default(2000),
  WORKER_LEASE_SECONDS: z.coerce.number().int().min(30).default(300),
  FFPROBE_PATH: z.string().default("ffprobe"),
  FFMPEG_PATH: z.string().default("ffmpeg"),
  WORKER_TMP_DIR: z.string().default(os.tmpdir()),
  // Armazenamento: "supabase" (padrão, atual) ou "s3" (R2/B2/S3 — preparado, não ligado em nenhum ambiente).
  STORAGE_DRIVER: z.enum(["supabase", "s3"]).default("supabase"),
  S3_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().default("auto"),
  S3_BUCKET: z.string().default("media"),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
}).refine((c) => c.STORAGE_DRIVER !== "s3" || Boolean(c.S3_ENDPOINT && c.S3_ACCESS_KEY_ID && c.S3_SECRET_ACCESS_KEY), {
  message: "STORAGE_DRIVER=s3 exige S3_ENDPOINT, S3_ACCESS_KEY_ID e S3_SECRET_ACCESS_KEY",
  path: ["S3_ENDPOINT"],
});

export type WorkerConfig = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Configuração do worker inválida: ${missing}`);
  }
  return parsed.data;
}
