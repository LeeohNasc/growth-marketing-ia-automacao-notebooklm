/**
 * Ponto de entrada do worker como Supabase Edge Function (Deno).
 * Um "tick" por invocação (disparada a cada minuto pelo pg_cron). Sem ffmpeg:
 * análise por leitura de faixas do MP4/MOV, miniatura gerada no navegador.
 *
 * O driver de banco (postgres.js) é injetado pelo chamador para que o bundle
 * não dependa de como o runtime resolve pacotes npm.
 */
import { mediaUrlWithEgress } from "./egress";
import { ConnectorRegistry, MockConnector } from "@reelsflow/connectors";
import { FacebookConnector, GraphClient, InstagramConnector, TokenCipher, ZernioClient, ZernioConnector } from "@reelsflow/connectors/server";
import { POSTGRES_JS_OPTIONS, postgresJsDb } from "./db";
import { createLogger } from "./log";
import { PgCredentialProvider } from "./publishing/credentials";
import { PgMockStore } from "./publishing/store";
import { SupabaseStorage } from "./storage";
import { S3Storage } from "./s3";
import { RoutedStorage } from "./routed-storage";
import { ResendSender } from "./notify/email";
import { tick, type WorkerDeps, type WorkerOptions } from "./worker";

export type EdgeEnv = {
  databaseUrl: string;
  supabaseUrl: string;
  serviceRoleKey: string;
  tokenEncryptionKey?: string;
  graphVersion?: string;
  /** Chave da Zernio (segredo da Edge Function). Sem ela, contas via Zernio aguardam na fila. */
  zernioApiKey?: string;
  /** Conector simulado: só com true explícito (padrão desligado). */
  simulatedAccounts?: boolean;
  /** Avisos por e-mail via Resend: só ativos com chave E remetente verificado. */
  resendApiKey?: string;
  emailFrom?: string;
  appUrl?: string;
  /** S3/R2 (preparado): com os quatro valores, o armazenamento passa a ser roteado por workspace (mig 56). */
  s3?: { endpoint: string; region?: string; bucket?: string; accessKeyId: string; secretAccessKey: string };
  /** Publicações/mídias processadas em paralelo por execução (1–10; padrão 3). Ver docs/ESCALA_10K.md. */
  concurrency?: number;
  /** Espera máxima pela confirmação da Zernio/Meta dentro de uma tentativa (0–40000 ms; padrão 40000).
   *  Ao esgotar, o item volta à fila SEM gastar tentativa e é consultado de novo (nunca recriado). */
  pollBudgetMs?: number;
  /** Repete lotes na mesma execução enquanto houver trabalho, até este tempo (0–90000 ms; padrão 0 = um lote). */
  tickBudgetMs?: number;
};

const clampInt = (v: number | undefined, min: number, max: number, dflt: number) =>
  Number.isInteger(v) && (v as number) >= min ? Math.min(v as number, max) : dflt;
/** Espera pela confirmação do provedor: 0–40000 ms; inválido ou ausente → 40000 (comportamento anterior). */
export const edgePollBudget = (v: number | undefined) => clampInt(v, 0, 40_000, 40_000);
/** Orçamento de lotes por execução: 0–90000 ms; inválido ou ausente → 0 (um lote, comportamento anterior). */
export const edgeTickBudget = (v: number | undefined) => clampInt(v, 0, 90_000, 0);

/** Paralelismo por execução: inteiro entre 1 e 10; inválido ou ausente → 3. */
export function edgeConcurrency(v: number | undefined): number {
  return Number.isInteger(v) && (v as number) >= 1 ? Math.min(v as number, 10) : 3;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PostgresFactory = (url: string, opts: any) => any;

export async function runEdgeTick(env: EdgeEnv, postgres: PostgresFactory, invocationId: string) {
  const log = createLogger({ service: "reelsflow-worker-edge", invocation: invocationId }, (l) => console.log(l));
  const db = postgresJsDb(postgres(env.databaseUrl, { ...POSTGRES_JS_OPTIONS, max: 4 }));
  const supabaseStorage = new SupabaseStorage(env.supabaseUrl, env.serviceRoleKey);
  const storage = env.s3?.endpoint && env.s3.accessKeyId && env.s3.secretAccessKey
    ? new RoutedStorage(supabaseStorage, new S3Storage({ endpoint: env.s3.endpoint, region: env.s3.region ?? "auto", bucket: env.s3.bucket ?? "media", accessKeyId: env.s3.accessKeyId, secretAccessKey: env.s3.secretAccessKey }), db)
    : supabaseStorage;
  const graph = new GraphClient({ version: env.graphVersion });
  // Edge Function tem limite de tempo por execução: espera curta pelo processamento do vídeo;
  // se a Meta ainda estiver processando, o próximo tick (1 min) retoma o mesmo container.
  const connectors = new ConnectorRegistry()
    .register(new InstagramConnector(graph, { pollIntervalMs: Math.min(10_000, Math.max(1_000, edgePollBudget(env.pollBudgetMs))), pollBudgetMs: edgePollBudget(env.pollBudgetMs) }))
    .register(new FacebookConnector(graph));
  if (env.simulatedAccounts === true) connectors.register(new MockConnector(new PgMockStore(db)));
  const zernio = env.zernioApiKey ? new ZernioClient({ apiKey: env.zernioApiKey }) : null;
  // Espera curta (limite de tempo da Edge Function); se a Zernio ainda estiver publicando,
  // o próximo tick (1 min) consulta o MESMO post, sem gastar tentativa.
  if (zernio) connectors.register(new ZernioConnector(zernio, { pollBudgetMs: edgePollBudget(env.pollBudgetMs), pollIntervalMs: Math.min(10_000, Math.max(1_000, edgePollBudget(env.pollBudgetMs))) }));
  let cipher: TokenCipher | null = null;
  if (env.tokenEncryptionKey) {
    try {
      cipher = TokenCipher.fromEnv({ TOKEN_ENCRYPTION_KEY: env.tokenEncryptionKey });
    } catch (e) {
      log.warn("token cipher invalid; real publications will wait", { error: String(e) });
    }
  }
  const opts: WorkerOptions = {
    workerId: "edge-worker",
    concurrency: edgeConcurrency(env.concurrency),
    // Lease curto: se a função for encerrada pelo limite de tempo, o reaper devolve o job logo.
    leaseSeconds: 120,
    pollMs: 0,
    maintenanceEveryMs: 0,
  };
  const started = Date.now();
  try {
    const deps: WorkerDeps = {
        db,
        storage,
        log,
        connectors,
        credentials: new PgCredentialProvider(db, cipher),
        instagramTokens: { cipher, graph },
        zernio,
        mediaUrl: mediaUrlWithEgress(db, storage, log),
        ffmpeg: { ffprobe: "ffprobe", ffmpeg: "ffmpeg" },
        tmpDir: "/tmp",
        probeMode: "remote",
        email: { sender: env.resendApiKey && env.emailFrom ? new ResendSender({ apiKey: env.resendApiKey, from: env.emailFrom }) : null, appUrl: env.appUrl ?? null },
      };
    const state = { lastMaintenance: 0 };
    let last = await tick(deps, opts, state);
    let processed = last;
    let passes = 1;
    // Lotes adicionais só enquanto houver trabalho e dentro do orçamento; manutenção só no 1º lote.
    const budget = edgeTickBudget(env.tickBudgetMs);
    while (budget > 0 && last > 0 && Date.now() - started < budget) {
      last = await tick(deps, { ...opts, maintenanceEveryMs: Number.MAX_SAFE_INTEGER }, state);
      processed += last;
      passes++;
    }
    // Só a PRESENÇA da chave (booleano): o valor nunca vai para logs.
    log.info("tick done", { processed, passes, concurrency: opts.concurrency, ms: Date.now() - started, zernio_configured: zernio !== null, email_configured: Boolean(env.resendApiKey && env.emailFrom) });
    return { processed, ms: Date.now() - started };
  } finally {
    await db.end();
  }
}
