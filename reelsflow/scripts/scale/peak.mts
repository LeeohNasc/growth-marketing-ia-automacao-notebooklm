import pg from "pg";
import { claimPublications } from "../../apps/worker/src/publishing/scheduler.ts";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 20 });
const db = { query: (s: string, p?: unknown[]) => pool.query(s, p) } as any;
const t: number[] = []; let n = 0, dup = 0; const seen = new Set<string>();
await Promise.all(Array.from({ length: 8 }, async (_, w) => { for (;;) { const s = performance.now(); const r = await claimPublications(db, "pk" + w, 25, 300); t.push(performance.now() - s); if (!r.length) break; for (const j of r) { if (seen.has(j.id)) dup++; seen.add(j.id); n++; } } }));
t.sort((a, b) => a - b);
console.log(JSON.stringify({ reivindicadas: n, duplicadas: dup, lotes: t.length, p50: +t[Math.floor(t.length / 2)].toFixed(1), p95: +t[Math.floor(t.length * 0.95)].toFixed(1) }));
await pool.end();
