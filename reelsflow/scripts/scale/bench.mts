// Mede consultas críticas com N clientes sintéticos (banco efêmero). Uso: tsx bench.ts <N>
import pg from "pg";
import { claimPublications } from "../../apps/worker/src/publishing/scheduler.ts";
import { claimJobs } from "../../apps/worker/src/queue.ts";
const N = Number(process.argv[2]);
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 60 });
const pct = (a: number[], p: number) => a.sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];
async function timeit(label: string, runs: number, conc: number, fn: (i: number) => Promise<unknown>) {
  const t: number[] = []; let i = 0;
  await Promise.all(Array.from({ length: conc }, async () => {
    while (i < runs) { const k = i++; const s = performance.now(); await fn(k); t.push(performance.now() - s); }
  }));
  return { label, runs, conc, p50: +pct(t, 0.5).toFixed(1), p95: +pct(t, 0.95).toFixed(1), max: +Math.max(...t).toFixed(1) };
}
const md5uuid = async (s: string) => (await pool.query("select md5($1)::uuid u", [s])).rows[0].u as string;
async function asUser(uid: string, sql: string, params: unknown[]) {
  const c = await pool.connect();
  try {
    await c.query("begin"); await c.query("set local role authenticated");
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid, role: "authenticated" })]);
    const r = await c.query(sql, params); await c.query("rollback"); return r;
  } finally { c.release(); }
}
const out: unknown[] = [];
const pick = () => 1 + Math.floor(Math.random() * N);
// 1) Biblioteca (RLS) — 50 usuários simultâneos
out.push(await timeit("Biblioteca (RLS, 50 itens)", 400, 50, async () => {
  const i = pick(); const r = await asUser(await md5uuid("u" + i), "select id, name, size_bytes from public.media_assets where workspace_id = $1 and deleted_at is null order by created_at desc limit 50", [await md5uuid("w" + i)]);
  if (r.rowCount !== 20) throw new Error("isolamento: viu " + r.rowCount + " itens");
}));
out.push(await timeit("Biblioteca sem concorrência", 100, 1, async () => {
  const i = pick(); await asUser(await md5uuid("u" + i), "select id from public.media_assets where workspace_id = $1 and deleted_at is null order by created_at desc limit 50", [await md5uuid("w" + i)]);
}));
// 2) Isolamento: usuário i tenta ler workspace j
const iso = await asUser(await md5uuid("u1"), "select count(*)::int n from public.media_assets where workspace_id = $1", [await md5uuid("w2")]);
out.push({ label: "Isolamento (usuário 1 lê workspace 2)", linhas: iso.rows[0].n });
// 3) Calendário do mês (RLS)
out.push(await timeit("Calendário (RLS, 60 dias)", 400, 50, async () => {
  const i = pick(); await asUser(await md5uuid("u" + i), "select id, status, scheduled_at from public.publication_jobs where workspace_id = $1 and scheduled_at between now() - interval '30 days' and now() + interval '30 days' order by scheduled_at", [await md5uuid("w" + i)]);
}));
// 4) Capacidade de armazenamento
out.push(await timeit("storage_capacity()", 300, 30, async () => {
  const i = pick(); await asUser(await md5uuid("u" + i), "select public.storage_capacity($1)", [await md5uuid("w" + i)]);
}));
// 5) Fila de publicação: 8 workers concorrentes reivindicam até esvaziar as devidas (N*2)
const db = { query: (s: string, p?: unknown[]) => pool.query(s, p) } as any;
const seen = new Set<string>(); let dup = 0; const s0 = performance.now(); let calls = 0;
await Promise.all(Array.from({ length: 8 }, async (_, w) => {
  for (;;) { calls++; const r = await claimPublications(db, "bench-" + w, 25, 300); if (!r.length) break; for (const j of r) { if (seen.has(j.id)) dup++; seen.add(j.id); } }
}));
const pubMs = performance.now() - s0;
const perAccount = (await pool.query("select max(n)::int m from (select social_account_id, count(*) n from public.publication_jobs where status='preparing' group by 1) x")).rows[0].m;
out.push({ label: "Fila de publicação (8 workers)", devidas: N * 2, reivindicadas: seen.size, duplicadas: dup, max_por_conta: perAccount, ms_total: Math.round(pubMs), ms_por_lote: +(pubMs / calls * 8).toFixed(1) });
// 6) Fila de mídia: N jobs enfileirados, 8 workers
await pool.query("insert into public.media_jobs (workspace_id, media_asset_id, kind, status, run_after) select md5('w'||i)::uuid, md5('m'||i||'-1')::uuid, 'probe', 'queued', now() - interval '1 second' from generate_series(1,$1::int) i", [N]);
const seenM = new Set<string>(); let dupM = 0; const m0 = performance.now();
await Promise.all(Array.from({ length: 8 }, async (_, w) => {
  for (;;) { const r = await claimJobs(db, "bench-" + w, 25, 300); if (!r.length) break; for (const j of r) { if (seenM.has(j.id)) dupM++; seenM.add(j.id); } }
}));
out.push({ label: "Fila de mídia (8 workers)", enfileirados: N, reivindicados: seenM.size, duplicados: dupM, ms_total: Math.round(performance.now() - m0) });
// tamanho do banco
out.push({ label: "Banco", tamanho: (await pool.query("select pg_size_pretty(pg_database_size(current_database())) s")).rows[0].s });
console.log(JSON.stringify({ N, out }, null, 1));
// devolve as reivindicações para a próxima rodada
await pool.query("update public.publication_jobs set status='queued', lease_owner=null, lease_expires_at=null where status='preparing'");
await pool.query("delete from public.media_jobs where kind='probe' and status='running'");
await pool.end();
