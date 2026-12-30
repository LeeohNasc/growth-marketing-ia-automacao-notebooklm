import { afterAll, describe, expect, it } from "vitest";
import { claimJobs } from "../src/queue";
import { claimPublications } from "../src/publishing/scheduler";
import { makeDb } from "./db";

/**
 * Regressão (28/12/2026): "update ... where id in (select ... limit N for update skip locked)" podia
 * ignorar o LIMIT quando o planejador escolhia nested loop semi join (a subconsulta era reexecutada por
 * linha). Medido: limite 10 reivindicou 2.000 publicações. Gatilho: estatísticas com quase tudo publicado e um
 * pico de itens que vira fila antes do próximo ANALYZE (situação normal num horário de pico).
 */
const db = makeDb(1);
const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows;
afterAll(async () => {
  await db.end();
});

describe("reivindicação respeita o limite com qualquer plano", () => {
  it("publicações e mídias: no máximo N por chamada", async () => {
    // Formato do caso real: muitos clientes, cada um com 1 conta, 1 mídia e 1 publicação vencida.
    const tag = (await q("select substr(md5(random()::text), 1, 8) t"))[0].t as string;
    await q("set session_replication_role = replica");
    try {
      await q(`insert into public.workspaces (id, name, slug) select md5($1 || 'w' || i)::uuid, 'Limite ' || i, 'lim-' || $1 || '-' || i from generate_series(1, 1500) i`, [tag]);
      await q(`insert into public.social_accounts (id, workspace_id, platform, external_account_id, display_name, status, min_spacing_minutes)
               select md5($1 || 'a' || i)::uuid, md5($1 || 'w' || i)::uuid, 'mock', 'lim-' || $1 || '-' || i, 'Conta', 'active', 0 from generate_series(1, 1500) i`, [tag]);
      await q(`insert into public.media_assets (id, workspace_id, name, original_filename, storage_path, mime_type, size_bytes, sha256, status)
               select md5($1 || 'm' || i)::uuid, md5($1 || 'w' || i)::uuid, 'v', 'v.mp4', $1 || '/' || i || '/original.mp4', 'video/mp4', 10, repeat('a', 64), 'ready' from generate_series(1, 1500) i`, [tag]);
      await q(`insert into public.publication_jobs (workspace_id, social_account_id, media_asset_id, local_date, local_time, timezone, scheduled_at, next_attempt_at, status)
               select md5($1 || 'w' || i)::uuid, md5($1 || 'a' || i)::uuid, md5($1 || 'm' || i)::uuid, current_date, '09:00', 'America/Sao_Paulo', now() - interval '1 minute', now() - interval '1 minute', 'published' from generate_series(1, 1500) i`, [tag]);
      await q(`insert into public.media_jobs (workspace_id, media_asset_id, kind, status, run_after)
               select md5($1 || 'w' || i)::uuid, md5($1 || 'm' || i)::uuid, 'probe', 'succeeded', now() - interval '1 second' from generate_series(1, 1500) i`, [tag]);
      // Gatilho real: estatísticas dizem "quase tudo concluído"; um pico vira fila antes do próximo ANALYZE.
      await q("analyze public.publication_jobs; analyze public.media_jobs");
      await q(`update public.publication_jobs set status = 'queued' where workspace_id in (select id from public.workspaces where slug like 'lim-' || $1 || '-%')`, [tag]);
      await q(`update public.media_jobs set status = 'queued' where workspace_id in (select id from public.workspaces where slug like 'lim-' || $1 || '-%')`, [tag]);
    } finally {
      await q("set session_replication_role = origin");
    }
    const mine = `workspace_id in (select id from public.workspaces where slug like 'lim-${tag}-%')`;

    const pubs = await claimPublications(db, "lim", 5, 60);
    expect(pubs).toHaveLength(5);
    expect((await q(`select count(*)::int c from public.publication_jobs where ${mine} and status = 'preparing'`))[0].c).toBe(5);

    const jobs = await claimJobs(db, "lim", 5, 60);
    expect(jobs.length).toBeLessThanOrEqual(5);
    expect((await q(`select count(*)::int c from public.media_jobs where ${mine} and status = 'running'`))[0].c).toBe(jobs.length);
  });
});
