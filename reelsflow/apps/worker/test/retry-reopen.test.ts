import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { ConnectorRegistry, MockConnector } from "@reelsflow/connectors";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { silentLogger } from "../src/log";
import { completeCampaigns } from "../src/publishing/automations";
import { PgMockStore } from "../src/publishing/store";
import { LocalStorage } from "../src/storage";
import { tick, type WorkerDeps } from "../src/worker";
import { makeDb } from "./db";

/**
 * B1 (migration 31): "Tentar novamente" numa campanha que o worker já concluiu precisa voltar a publicar,
 * com o worker e a fila reais, sem reenviar o que já saiu e sem duplicar nada.
 */
const db = makeDb(6);
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
const tmp = mkdtempSync(path.join(os.tmpdir(), "rf-retry-"));
const connectors = new ConnectorRegistry().register(new MockConnector(new PgMockStore(db)));
const deps: WorkerDeps = { db, storage: new LocalStorage(tmp), log: silentLogger, ffmpeg: { ffprobe: "ffprobe", ffmpeg: "ffmpeg" }, tmpDir: tmp, connectors };
const run = () => tick(deps, { workerId: "w-retry", concurrency: 4, leaseSeconds: 60, pollMs: 50, maintenanceEveryMs: 1e9, reconcileMinAgeSeconds: 0 }, { lastMaintenance: Date.now() });

const q = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as Record<string, any>[];
const uid = () => crypto.randomUUID().slice(0, 8);
let owner: string, editor: string, viewer: string, outsider: string, ws: string;

async function newUser(tag: string) {
  return (await q("insert into auth.users (email, email_confirmed_at) values ($1, now()) returning id", [`${tag}-${uid()}@t.local`]))[0]!.id as string;
}
async function account(behavior: string) {
  return (
    await q(
      `insert into public.social_accounts (workspace_id, platform, external_account_id, display_name, min_spacing_minutes, settings)
       values ($1, 'mock', $2, 'Sim', 0, jsonb_build_object('mock_behavior', $3::text)) returning id`,
      [ws, `ext-${uid()}`, behavior],
    )
  )[0]!.id as string;
}
async function readyMedia() {
  const id = (
    await q(
      `insert into public.media_assets (workspace_id, uploaded_by, name, original_filename, storage_path, mime_type, size_bytes, sha256, status)
       values ($1, $2, 'clip', 'clip.mp4', $3, 'video/mp4', 10, $4, 'uploading') returning id`,
      [ws, owner, `${ws}/${uid()}/original.mp4`, "c".repeat(64)],
    )
  )[0]!.id as string;
  for (const s of ["uploaded", "processing", "ready"]) await q("update public.media_assets set status = $2 where id = $1", [id, s]);
  return id;
}
/** Campanha ativa com uma publicação vencida por conta (mesmo vídeo, mesmo horário: multiperfil). */
async function multiProfileCampaign(accounts: string[], over: { status?: string; editorial?: string } = {}) {
  const camp = (
    await q(
      `insert into public.campaigns (workspace_id, name, status, editorial_status, timezone, weekdays, times, start_date, created_by)
       values ($1, 'Retry', $2, $3, 'America/Sao_Paulo', '{1,2,3,4,5,6,7}', '{09:00}', current_date, $4) returning id`,
      [ws, over.status ?? "active", over.editorial ?? "approved", owner],
    )
  )[0]!.id as string;
  const m = await readyMedia();
  const cm = (await q("insert into public.campaign_media (campaign_id, workspace_id, media_asset_id) values ($1,$2,$3) returning id", [camp, ws, m]))[0]!.id;
  const jobs: string[] = [];
  for (const acc of accounts) {
    const t = (await q("insert into public.campaign_targets (campaign_id, workspace_id, social_account_id) values ($1,$2,$3) returning id", [camp, ws, acc]))[0]!.id;
    const at = new Date(Date.now() - 1000).toISOString();
    const id = (
      await q(
        `insert into public.publication_jobs (workspace_id, campaign_id, campaign_media_id, target_id, social_account_id, media_asset_id,
                                              local_date, local_time, timezone, scheduled_at, status, next_attempt_at)
         values ($1,$2,$3,$4,$5,$6, current_date, '09:00', 'America/Sao_Paulo', $7, 'draft', $7) returning id`,
        [ws, camp, cm, t, acc, m, at],
      )
    )[0]!.id as string;
    if ((over.status ?? "active") !== "draft") await q("update public.publication_jobs set status = 'scheduled' where id = $1", [id]);
    jobs.push(id);
  }
  return { camp, jobs };
}
/** Chama reschedule_job como o usuário (mesmo caminho do botão "Tentar novamente"). */
async function retryAs(user: string, job: string, inMinutes = 3) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('request.jwt.claim.sub', $1, true)", [user]);
    await c.query("select public.reschedule_job($1, now() + make_interval(mins => $2))", [job, inMinutes]);
    await c.query("commit");
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}
const pgCode = async (p: Promise<unknown>) => p.then(() => "ok", (e: { code?: string }) => e.code ?? "?");
/** O horário reagendado chega (como se 3 minutos tivessem passado). */
const arrive = (job: string) => q("update public.publication_jobs set scheduled_at = now() - interval '1 second', next_attempt_at = now() - interval '1 second' where id = $1", [job]);
const job = async (id: string) => (await q("select * from public.publication_jobs where id = $1", [id]))[0]!;
const camp = async (id: string) => (await q("select * from public.campaigns where id = $1", [id]))[0]!;
const posts = async (acc: string) => (await q("select 1 from public.mock_remote_posts where social_account_id = $1", [acc])).length;

beforeAll(async () => {
  [owner, editor, viewer, outsider] = (await Promise.all(["o", "e", "v", "x"].map(newUser))) as [string, string, string, string];
  ws = (await q("insert into public.workspaces (name, slug, created_by) values ('Retry', $1, $2) returning id", [`retry-${uid()}`, owner]))[0]!.id;
  await q("insert into public.workspace_members (workspace_id, user_id, role) values ($1,$2,'owner'),($1,$3,'editor'),($1,$4,'viewer')", [ws, owner, editor, viewer]);
  const other = (await q("insert into public.workspaces (name, slug, created_by) values ('Outro', $1, $2) returning id", [`outro-${uid()}`, outsider]))[0]!.id;
  await q("insert into public.workspace_members (workspace_id, user_id, role) values ($1,$2,'owner')", [other, outsider]);
});
beforeEach(async () => {
  await q("delete from public.publication_jobs");
  await q("update public.media_jobs set status = 'cancelled' where status in ('queued','running')");
});
afterAll(async () => {
  await pool.end();
  await db.end();
  rmSync(tmp, { recursive: true, force: true });
});

/** Falha parcial real: um perfil publica, o outro falha de vez, e o worker conclui a campanha. */
async function partialFailure() {
  const ok = await account("success");
  const bad = await account("permanent");
  const c = await multiProfileCampaign([ok, bad]);
  await run();
  expect((await job(c.jobs[0]!)).status).toBe("published");
  expect((await job(c.jobs[1]!)).status).toBe("failed_permanent");
  expect(await completeCampaigns(db)).toBeGreaterThanOrEqual(1);
  expect((await camp(c.camp)).status).toBe("completed");
  return { ...c, ok, bad };
}

describe("B1 — retentativa em campanha concluída", () => {
  it("failed_permanent → retentativa: completed → active → completed, sem reenviar o que já saiu", async () => {
    const c = await partialFailure();
    const published = await job(c.jobs[0]!);
    await q("update public.social_accounts set settings = settings || '{\"mock_behavior\":\"success\"}' where id = $1", [c.bad]);

    await retryAs(editor, c.jobs[1]!);
    const reopened = await camp(c.camp);
    expect(reopened.status).toBe("active");
    expect(reopened.completed_at).toBeNull();
    expect(await job(c.jobs[1]!)).toMatchObject({ status: "scheduled", attempt_count: 0, last_error_class: null });

    await arrive(c.jobs[1]!);
    await run();
    expect((await job(c.jobs[1]!)).status).toBe("published");
    // a publicação que já tinha saído não foi tocada nem reenviada
    const again = await job(c.jobs[0]!);
    expect(again).toMatchObject({ status: "published", attempt_count: 1 });
    expect(again.published_at).toEqual(published.published_at);
    expect(await posts(c.ok)).toBe(1);
    expect(await posts(c.bad)).toBe(1);
    expect((await q("select 1 from public.publication_jobs where campaign_id = $1", [c.camp])).length).toBe(2);

    expect(await completeCampaigns(db)).toBeGreaterThanOrEqual(1);
    const done = await camp(c.camp);
    expect(done.status).toBe("completed");
    expect(done.completed_at).not.toBeNull();
    const audit = await q("select diff as details from public.audit_logs where entity_id = $1 and action = 'job.rescheduled' order by id", [c.jobs[1]]);
    expect(audit.at(-1)?.details).toMatchObject({ campaign_reopened: true });
  });

  it("duas retentativas simultâneas: nenhuma duplicata, uma única publicação", async () => {
    const c = await partialFailure();
    await q("update public.social_accounts set settings = settings || '{\"mock_behavior\":\"success\"}' where id = $1", [c.bad]);
    const codes = await Promise.all([pgCode(retryAs(editor, c.jobs[1]!)), pgCode(retryAs(owner, c.jobs[1]!))]);
    expect(codes).toEqual(["ok", "ok"]); // a 2ª só move o horário da mesma publicação
    expect((await q("select 1 from public.publication_jobs where campaign_id = $1", [c.camp])).length).toBe(2);
    expect((await camp(c.camp)).status).toBe("active");
    await arrive(c.jobs[1]!);
    await run();
    await run();
    expect((await job(c.jobs[1]!)).status).toBe("published");
    expect(await posts(c.bad)).toBe(1);
    expect(await posts(c.ok)).toBe(1);
  });

  it("publicação já publicada não pode ser reenviada e não reabre a campanha", async () => {
    const c = await partialFailure();
    expect(await pgCode(retryAs(editor, c.jobs[0]!))).toBe("P0001");
    expect((await camp(c.camp)).status).toBe("completed");
  });

  it("permissões: leitor e pessoa de outro workspace não reabrem nada", async () => {
    const c = await partialFailure();
    expect(await pgCode(retryAs(viewer, c.jobs[1]!))).toBe("42501");
    expect(await pgCode(retryAs(outsider, c.jobs[1]!))).toBe("42501");
    expect((await camp(c.camp)).status).toBe("completed");
    expect((await job(c.jobs[1]!)).status).toBe("failed_permanent");
  });

  it("campanha cancelada (arquivada) não é reaberta", async () => {
    const c = await partialFailure();
    const cl = await pool.connect();
    try {
      await cl.query("begin");
      await cl.query("select set_config('request.jwt.claim.sub', $1, true)", [editor]);
      await cl.query("select public.set_campaign_status($1, 'archive')", [c.camp]);
      await cl.query("commit");
    } finally {
      cl.release();
    }
    expect(await pgCode(retryAs(editor, c.jobs[1]!))).toBe("P0001");
    // mesmo que uma publicação falha tivesse sobrado numa campanha arquivada, ela não volta
    await q("alter table public.publication_jobs disable trigger user");
    await q("update public.publication_jobs set status = 'failed_permanent' where id = $1", [c.jobs[1]]);
    await q("alter table public.publication_jobs enable trigger user");
    expect(await pgCode(retryAs(editor, c.jobs[1]!))).toBe("P0001");
    expect((await camp(c.camp)).status).toBe("archived");
    await run();
    expect(await posts(c.bad)).toBe(0);
  });

  it("conteúdo planejado continua em rascunho ao ser reagendado e o worker não o publica", async () => {
    const acc = await account("success");
    const c = await multiProfileCampaign([acc], { status: "draft", editorial: "planned" });
    await retryAs(editor, c.jobs[0]!, 30);
    expect((await job(c.jobs[0]!)).status).toBe("draft");
    expect((await camp(c.camp)).status).toBe("draft");
    await arrive(c.jobs[0]!);
    await run();
    expect((await job(c.jobs[0]!)).status).toBe("draft");
    expect(await posts(acc)).toBe(0);
  });

  it("campanha ainda ativa: retentativa não muda a campanha", async () => {
    const ok = await account("success");
    const bad = await account("permanent");
    const c = await multiProfileCampaign([ok, bad]);
    await run(); // sem completeCampaigns: a campanha continua ativa
    await retryAs(editor, c.jobs[1]!);
    expect((await camp(c.camp)).status).toBe("active");
    const audit = await q("select diff from public.audit_logs where entity_id = $1 and action = 'job.rescheduled' order by id", [c.jobs[1]]);
    expect(audit.at(-1)?.diff).toMatchObject({ campaign_reopened: false });
  });
});

/**
 * Corrida (auditoria de 12/12): o worker escolhe as campanhas sem pendências e, num comando separado, as conclui.
 * Uma retentativa no meio disso deixava a publicação "Agendada" numa campanha concluída — que o worker não promove.
 */
describe("corrida: retentativa × conclusão da campanha pelo worker", () => {
  /** Campanha ativa com todas as publicações terminadas (uma publicada, uma com falha definitiva). */
  async function allTerminal() {
    const ok = await account("success");
    const bad = await account("permanent");
    const c = await multiProfileCampaign([ok, bad]);
    await run();
    expect((await job(c.jobs[1]!)).status).toBe("failed_permanent");
    expect((await camp(c.camp)).status).toBe("active");
    await q("update public.social_accounts set settings = settings || '{\"mock_behavior\":\"success\"}' where id = $1", [bad]);
    return { ...c, ok, bad };
  }

  it("retentativa confirmada entre a escolha e a conclusão: a campanha continua ativa e a publicação sai", async () => {
    const c = await allTerminal();
    let n = 0;
    // Depois da 1ª consulta do worker (a escolha das campanhas), a pessoa clica em "Tentar novamente".
    const racing: typeof db = { query: async (t: string, v?: unknown[]) => { const r = await db.query(t, v); if (++n === 1) await retryAs(editor, c.jobs[1]!); return r; } } as never;
    await completeCampaigns(racing);
    expect((await job(c.jobs[1]!)).status).toBe("scheduled");
    expect((await camp(c.camp)).status).toBe("active");
    await arrive(c.jobs[1]!);
    await run();
    expect((await job(c.jobs[1]!)).status).toBe("published");
    expect(await posts(c.bad)).toBe(1);
    expect(await posts(c.ok)).toBe(1);
  });

  it("retentativa em andamento (transação aberta) enquanto o worker conclui: a campanha não é concluída", async () => {
    const c = await allTerminal();
    const cl = await pool.connect();
    try {
      await cl.query("begin");
      await cl.query("select set_config('request.jwt.claim.sub', $1, true)", [editor]);
      await cl.query("select public.reschedule_job($1, now() + interval '3 minutes')", [c.jobs[1]]);
      const worker = completeCampaigns(db);
      await new Promise((r) => setTimeout(r, 400)); // o worker fica esperando a trava da campanha
      await cl.query("commit");
      await worker;
    } finally {
      cl.release();
    }
    expect((await job(c.jobs[1]!)).status).toBe("scheduled");
    expect((await camp(c.camp)).status).toBe("active");
  });

  it("sem corrida: campanha com tudo terminado continua sendo concluída, com resumo", async () => {
    const c = await allTerminal();
    expect(await completeCampaigns(db)).toBeGreaterThanOrEqual(1);
    const k = await camp(c.camp);
    expect(k.status).toBe("completed");
    expect(k.summary).toMatchObject({ published: 1, failed_permanent: 1 });
  });

  it("rollback da migration 34 (função removida): o worker volta ao caminho anterior sem quebrar", async () => {
    const sql = readFileSync(path.join(__dirname, "../../../supabase/migrations/20261212000034_complete_campaign_atomic.sql"), "utf8");
    const c = await allTerminal();
    await q(readFileSync(path.join(__dirname, "../../../docs/rollback/20261212000034_down.sql"), "utf8"));
    try {
      expect(await completeCampaigns(db)).toBeGreaterThanOrEqual(1);
      expect((await camp(c.camp)).status).toBe("completed");
    } finally {
      await q(sql);
    }
  });
});
