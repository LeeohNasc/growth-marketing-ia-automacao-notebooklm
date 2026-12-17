/**
 * SOMENTE TESTE LOCAL. Roda o mesmo laço do worker, mas com a análise de mídia no modo da Edge Function
 * de produção (`probeMode: "remote"`: leitura das faixas do MP4 por URL assinada, sem ffmpeg e sem gerar
 * miniatura no servidor). Serve para homologar o caminho que produção usa, contra um Supabase LOCAL.
 * Publicações reais ficam desligadas: sem chave de criptografia, sem Zernio, sem contas simuladas.
 *
 * uso: DATABASE_URL=… SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… pnpm exec tsx scripts/local-edge-like.ts
 */
import pg from "pg";
import { ConnectorRegistry } from "@reelsflow/connectors";
import { GraphClient } from "@reelsflow/connectors/server";
import { loadConfig } from "../src/config";
import { createLogger } from "../src/log";
import { PgCredentialProvider } from "../src/publishing/credentials";
import { SupabaseStorage } from "../src/storage";
import { runLoop } from "../src/worker";

const config = loadConfig();
if (!/127\.0\.0\.1|localhost/.test(config.DATABASE_URL) || !/127\.0\.0\.1|localhost/.test(config.SUPABASE_URL)) {
  throw new Error("local-edge-like: use somente com Supabase local");
}
const log = createLogger({ service: "reelsflow-worker-local-edge", worker_id: "local-edge-like" });
const db = new pg.Pool({ connectionString: config.DATABASE_URL, max: 5 });
const storage = new SupabaseStorage(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY);
const graph = new GraphClient({});
const controller = new AbortController();
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => controller.abort());
log.info("local edge-like worker started");
await runLoop(
  {
    db,
    storage,
    log,
    connectors: new ConnectorRegistry(),
    credentials: new PgCredentialProvider(db, null),
    mediaUrl: (p: string, ttl?: number) => storage.signedUrl(p, ttl ?? 600),
    instagramTokens: { cipher: null, graph },
    zernio: null,
    ffmpeg: { ffprobe: "ffprobe-desligado", ffmpeg: "ffmpeg-desligado" },
    tmpDir: "/tmp",
    probeMode: "remote",
  },
  { workerId: "local-edge-like", concurrency: 2, leaseSeconds: 120, pollMs: 1000 },
  controller.signal,
);
await db.end();
