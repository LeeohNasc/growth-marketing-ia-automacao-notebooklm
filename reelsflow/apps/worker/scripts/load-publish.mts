/**
 * Carga de publicação com o worker REAL (tick + ZernioConnector) e uma Zernio SIMULADA em memória.
 * Nenhuma chamada sai da máquina. Uso (banco efêmero com as migrations + load-publish.sql):
 *   DATABASE_URL=... K=4 C=10 POLL_MS=1000 TICK_MS=20000 tsx scripts/scale/load-publish.mts
 * Relógio acelerado: itens que voltam à fila com espera ("consultar de novo em 60 s") são liberados a cada 1 s.
 */
import pg from "pg";
import { ConnectorRegistry } from "@reelsflow/connectors";
import { ZernioClient, ZernioConnector } from "@reelsflow/connectors/server";
import { tick, type WorkerDeps } from "../src/worker.ts";
import { silentLogger } from "../src/log.ts";
import { LocalStorage } from "../src/storage.ts";

const env = (k: string, d: number) => Number(process.env[k] ?? d);
const K = env("K", 4), C = env("C", 10), POLL_MS = env("POLL_MS", 1000), TICK_MS = env("TICK_MS", 20000);
const PROC_MIN = env("PROC_MIN_MS", 500), PROC_MAX = env("PROC_MAX_MS", 3000), API_MS = env("API_MS", 30);
const IDEMP = env("IDEMP", 1); // 0 = provedor SEM idempotência (pior caso: cada POST cria um post novo)
const P429 = env("P429", 0.03), P500 = env("P500", 0.02), PLOST = env("PLOST", 0.01);
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: K * 4 + 4 });
const db = { query: (s: string, p?: unknown[]) => pool.query(s, p) } as any;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- Zernio simulada ----------
type Post = { _id: string; externalId: string; accountId: string; profileId: string; readyAt: number; caption: string };
const posts = new Map<string, Post>(), byExt = new Map<string, Post[]>();
await pool.query("create table if not exists public.sim_zernio_posts (id text primary key, external_id text not null, account_id text, profile_id text, ready_at bigint, caption text, creates int not null default 1)");
for (const r of (await pool.query("select * from public.sim_zernio_posts")).rows) {
  const p: Post = { _id: r.id, externalId: r.external_id, accountId: r.account_id, profileId: r.profile_id, readyAt: Number(r.ready_at), caption: r.caption };
  posts.set(p._id, p); byExt.set(p.externalId, [...(byExt.get(p.externalId) ?? []), p]);
}
const stats = { create: 0, http429: 0, http500: 0, lost: 0, isolationViolations: 0, getPost: 0 };
let seq = Number((await pool.query("select count(*) from public.sim_zernio_posts")).rows[0].count) + Date.now() % 100000 * 1000;
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const accProfile = (acc: string) => acc; // conta i → perfil i (verificado contra o banco no fim)
const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
  await sleep(API_MS);
  const u = new URL(String(input)); const path = u.pathname.replace("/api/v1/", ""); const method = init?.method ?? "GET";
  if (method === "GET" && path === "accounts/health") {
    return json(200, { summary: {}, accounts: [...profileOf.keys()].map((id) => ({ accountId: id, platform: "instagram", status: "healthy", canPost: true, tokenValid: true, needsReconnect: false })) });
  }
  if (method === "GET" && path.startsWith("accounts/")) {
    const id = decodeURIComponent(path.slice(9));
    return json(200, { account: { _id: id, platform: "instagram", profileId: profileOf.get(id), isActive: true } });
  }
  if (method === "POST" && path === "posts") {
    const r = Math.random();
    if (r < P429) { stats.http429++; return json(429, { error: "rate limited" }, { "retry-after": "1" }); }
    if (r < P429 + P500) { stats.http500++; return json(500, { error: "upstream" }); }
    const b = JSON.parse(String(init!.body));
    const t = b.platforms[0];
    if (profileOf.get(t.accountId) !== b.profileId) stats.isolationViolations++;
    const existing = IDEMP ? byExt.get(b.externalId) : undefined;
    const post: Post = existing?.[0] ?? { _id: (++seq).toString(16).padStart(24, "0"), externalId: b.externalId, accountId: t.accountId, profileId: b.profileId, readyAt: Date.now() + PROC_MIN + Math.random() * (PROC_MAX - PROC_MIN), caption: b.content };
    if (!existing) {
      posts.set(post._id, post); byExt.set(b.externalId, [...(byExt.get(b.externalId) ?? []), post]); stats.create++;
      await pool.query("insert into public.sim_zernio_posts (id, external_id, account_id, profile_id, ready_at, caption) values ($1,$2,$3,$4,$5,$6)", [post._id, post.externalId, post.accountId, post.profileId, Math.round(post.readyAt), post.caption]);
    }
    if (r < P429 + P500 + PLOST) { stats.lost++; throw new TypeError("fetch failed: socket hang up"); } // criou, mas a resposta se perdeu
    return json(200, { post: view(post) });
  }
  if (method === "GET" && path.startsWith("posts/")) { stats.getPost++; const p = posts.get(decodeURIComponent(path.slice(6))); return p ? json(200, { post: view(p) }) : json(404, { error: "not found" }); }
  if (method === "GET" && path === "posts") { const ext = u.searchParams.get("externalId")!; return json(200, { posts: (byExt.get(ext) ?? []).map(view) }); }
  return json(404, { error: `não simulado ${method} ${path}` });
}) as unknown as typeof fetch;
const view = (p: Post) => {
  const done = Date.now() >= p.readyAt;
  return { _id: p._id, status: done ? "published" : "publishing", externalId: p.externalId,
    platforms: [{ platform: "instagram", accountId: p.accountId, status: done ? "published" : "pending", ...(done ? { platformPostId: "17" + p._id, platformPostUrl: `https://www.instagram.com/reel/${p._id}/` } : {}) }] };
};
const profileOf = new Map<string, string>();
for (const r of (await pool.query("select external_account_id a, provider_profile_id p from public.social_accounts where provider='zernio'")).rows) profileOf.set(r.a, r.p);

// ---------- worker real ----------
const client = new ZernioClient({ apiKey: "sk_sim", fetchImpl });
const connectors = new ConnectorRegistry().register(new ZernioConnector(client, { pollBudgetMs: POLL_MS, pollIntervalMs: Math.max(100, Math.min(1000, POLL_MS / 4)) }));
const deps: WorkerDeps = { db, storage: new LocalStorage("/tmp"), log: silentLogger, ffmpeg: { ffprobe: "ffprobe", ffmpeg: "ffmpeg" }, tmpDir: "/tmp", connectors,
  mediaUrl: async (p: string) => `https://storage.sim/${p}?token=x`, zernio: client };
const opts = { workerId: "", concurrency: C, leaseSeconds: 120, pollMs: 0, maintenanceEveryMs: 1e12, reconcileMinAgeSeconds: 0 };

const total = Number((await pool.query("select count(*) from public.publication_jobs")).rows[0].count);
const t0 = Date.now(); let invocations = 0, done = false; const timeline: string[] = [];
// "pg_cron": a cada 1 s dispara uma invocação se houver menos de K em andamento (equivale a K execuções sobrepostas).
let running = 0;
async function invocation(n: number) {
  running++; invocations++;
  const state = { lastMaintenance: 0 }; const start = Date.now();
  try {
    let last = await tick(deps, { ...opts, workerId: "inv" + n, maintenanceEveryMs: 0 }, state);
    while (last > 0 && Date.now() - start < TICK_MS) last = await tick(deps, { ...opts, workerId: "inv" + n }, state);
  } catch (e) { console.error("tick erro", String(e)); } finally { running--; }
}
const clock = setInterval(() => { pool.query("update public.publication_jobs set next_attempt_at = now() where status = 'failed_retryable' and next_attempt_at > now()").catch(() => {}); }, 1000);
let n = 0;
while (!done) {
  while (running < K) void invocation(++n);
  await sleep(1000);
  const r = (await pool.query("select status, count(*)::int c from public.publication_jobs group by 1")).rows as { status: string; c: number }[];
  const pub = r.find((x) => x.status === "published")?.c ?? 0;
  if (((Date.now() - t0) / 1000) % 10 < 1) timeline.push(`${Math.round((Date.now() - t0) / 1000)}s: ${pub}/${total}`);
  const pending = r.filter((x) => !["published", "failed_permanent", "cancelled", "needs_review"].includes(x.status)).reduce((a, x) => a + x.c, 0);
  if (pending === 0 || Date.now() - t0 > env("MAX_S", 900) * 1000) done = true;
}
clearInterval(clock);
while (running > 0) await sleep(200);
const secs = (Date.now() - t0) / 1000;
const final = (await pool.query("select status, count(*)::int c from public.publication_jobs group by 1 order by 1")).rows;
// Verificações: 1 post por job, conta/perfil corretos, nenhum job publicado sem post.
const dupPosts = Number((await pool.query("select count(*) from (select external_id from public.sim_zernio_posts group by 1 having count(*) > 1) x")).rows[0].count);
let mismatch = 0;
for (const r of (await pool.query(`select j.id, a.external_account_id acc, a.provider_profile_id prof from public.publication_jobs j join public.social_accounts a on a.id = j.social_account_id where j.status='published'`)).rows) {
  const p = byExt.get(`reelsflow-job-${r.id}`)?.[0];
  if (!p || p.accountId !== r.acc || p.profileId !== r.prof) mismatch++;
}
console.log(JSON.stringify({ config: { IDEMP, K, C, POLL_MS, TICK_MS, PROC_MIN, PROC_MAX, API_MS, P429, P500, PLOST }, total, segundos: +secs.toFixed(1),
  publicacoes_por_minuto: Math.round((final.find((x: any) => x.status === "published")?.c ?? 0) / secs * 60), invocacoes: invocations,
  status_final: final, zernio: { ...stats, posts_criados: posts.size }, posts_duplicados_por_job: dupPosts, job_publicado_em_conta_ou_perfil_errado: mismatch, timeline: timeline.slice(-8) }, null, 1));
await pool.end();
process.exit(0);
