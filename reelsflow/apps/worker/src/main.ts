import pg from "pg";
import { ConnectorRegistry, MockConnector, simulatedAccountsEnabled } from "@reelsflow/connectors";
import { FacebookConnector, GraphClient, InstagramConnector, TokenCipher, ZernioClient, ZernioConnector } from "@reelsflow/connectors/server";
import { PgCredentialProvider } from "./publishing/credentials";
import { PgMockStore } from "./publishing/store";
import { loadConfig } from "./config";
import { createLogger } from "./log";
import { SupabaseStorage } from "./storage";
import { S3Storage } from "./s3";
import { RoutedStorage } from "./routed-storage";
import { runLoop } from "./worker";
import { mediaUrlWithEgress } from "./egress";

const config = loadConfig();
const log = createLogger({ service: "reelsflow-worker", worker_id: config.WORKER_ID });
const db = new pg.Pool({ connectionString: config.DATABASE_URL, max: config.WORKER_CONCURRENCY + 2 });
// S3 ligado: roteia por workspace (mig 56) — o Supabase continua servindo quem ainda não migrou.
const supabaseStorage = new SupabaseStorage(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY);
const storage =
  config.STORAGE_DRIVER === "s3"
    ? new RoutedStorage(supabaseStorage, new S3Storage({ endpoint: config.S3_ENDPOINT!, region: config.S3_REGION, bucket: config.S3_BUCKET, accessKeyId: config.S3_ACCESS_KEY_ID!, secretAccessKey: config.S3_SECRET_ACCESS_KEY! }), db)
    : supabaseStorage;
const controller = new AbortController();
const graph = new GraphClient({ version: process.env.META_GRAPH_VERSION });
const connectors = new ConnectorRegistry().register(new InstagramConnector(graph)).register(new FacebookConnector(graph));
// Contas simuladas: só com ENABLE_SIMULATED_ACCOUNTS=true (padrão desligado).
if (simulatedAccountsEnabled(process.env.ENABLE_SIMULATED_ACCOUNTS)) connectors.register(new MockConnector(new PgMockStore(db)));
// Zernio: só com ZERNIO_API_KEY (somente servidor). Sem ela, contas via Zernio aguardam na fila.
const zernio = process.env.ZERNIO_API_KEY ? ZernioClient.fromEnv() : null;
if (zernio) connectors.register(new ZernioConnector(zernio));
else log.warn("ZERNIO_API_KEY not configured; publications through Zernio will wait");
let cipher: TokenCipher | null = null;
try {
  cipher = TokenCipher.fromEnv();
} catch (e) {
  log.warn("token cipher not configured; real publications will wait", { error: String(e) });
}
const credentials = new PgCredentialProvider(db, cipher);
// 2 h: tempo para a Meta baixar e processar o vídeo; a URL expira depois.
const mediaUrl = mediaUrlWithEgress(db, storage, log);

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    log.info("shutdown requested", { signal: sig });
    controller.abort();
  });
}

log.info("worker started", { concurrency: config.WORKER_CONCURRENCY, storage: config.STORAGE_DRIVER });
await runLoop(
  { db, storage, log, connectors, credentials, mediaUrl, instagramTokens: { cipher, graph }, zernio, ffmpeg: { ffprobe: config.FFPROBE_PATH, ffmpeg: config.FFMPEG_PATH }, tmpDir: config.WORKER_TMP_DIR },
  { workerId: config.WORKER_ID, concurrency: config.WORKER_CONCURRENCY, leaseSeconds: config.WORKER_LEASE_SECONDS, pollMs: config.WORKER_POLL_MS },
  controller.signal,
);
await db.end();
log.info("worker stopped");
