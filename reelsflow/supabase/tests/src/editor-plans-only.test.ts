import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DENIED, addMember, asUser, createUser, createWorkspaceAs, expectPgError, pool, uniqueEmail } from "./helpers";

afterAll(async () => {
  await pool.end();
});

const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

/**
 * Migration 33 — "editor só planeja", testado como chamada direta à API (token do usuário no banco), sem o app.
 * Editor: planeja, reagenda horário, troca ordem, pausa, arquiva, cancela e faz retentativa (B1).
 * Só admin/owner: aprovar, agendar (ativar/retomar) e incluir publicações já agendadas numa campanha em andamento.
 */
describe("Editor só planeja — banco", () => {
  let owner: string, admin: string, editor: string, viewer: string, outsider: string, ws: string, account: string;

  beforeAll(async () => {
    owner = await createUser({ email: uniqueEmail("eo-o") });
    admin = await createUser({ email: uniqueEmail("eo-a") });
    editor = await createUser({ email: uniqueEmail("eo-e") });
    viewer = await createUser({ email: uniqueEmail("eo-v") });
    outsider = await createUser({ email: uniqueEmail("eo-x") });
    ws = (await createWorkspaceAs(owner, "Editor planeja")).id;
    await addMember(ws, admin, "admin");
    await addMember(ws, editor, "editor");
    await addMember(ws, viewer, "viewer");
    await createWorkspaceAs(outsider, "Outro");
    await pool.query("insert into public.subscriptions (workspace_id, plan) values ($1, 'agency') on conflict (workspace_id) do update set plan = 'agency'", [ws]);
    account = await asUser(owner, async (db) => (await db.query<{ id: string }>("select (public.create_simulated_account($1, 'Sim', 'success')).id", [ws])).rows[0]!.id, { commit: true });
  });

  const newMedia = async () =>
    (
      await pool.query<{ id: string }>(
        `insert into public.media_assets (workspace_id, name, original_filename, storage_path, mime_type, size_bytes, sha256, status)
         values ($1, 'v', 'v.mp4', $2, 'video/mp4', 10, $3, 'ready') returning id`,
        [ws, `${ws}/${crypto.randomUUID()}/original.mp4`, "e".repeat(64)],
      )
    ).rows[0]!.id;

  /** Campanha criada por `by` pedindo `editorial`, com 1 alvo, 1 item e 1 publicação em rascunho. */
  async function campaign(by: string, editorial: "planned" | "approved" = "approved") {
    const media = await newMedia();
    return asUser(
      by,
      async (db) => {
        const c = (
          await db.query<{ id: string }>(
            `insert into public.campaigns (workspace_id, name, timezone, weekdays, times, start_date, created_by, editorial_status)
             values ($1, 'C', 'America/Sao_Paulo', '{1,2,3,4,5,6,7}', '{09:00}', current_date, $2, $3) returning id`,
            [ws, by, editorial],
          )
        ).rows[0]!.id;
        const t = (await db.query<{ id: string }>("insert into public.campaign_targets (campaign_id, workspace_id, social_account_id) values ($1,$2,$3) returning id", [c, ws, account])).rows[0]!.id;
        const cm = (await db.query<{ id: string }>("insert into public.campaign_media (campaign_id, workspace_id, media_asset_id, position) values ($1,$2,$3,0) returning id", [c, ws, media])).rows[0]!.id;
        const at = inHours(24);
        await db.query("select * from public.save_campaign_plan($1, $2::jsonb, true)", [
          c,
          JSON.stringify([{ campaign_media_id: cm, target_id: t, scheduled_at: at, local_date: at.slice(0, 10), local_time: "09:00", timezone: "America/Sao_Paulo" }]),
        ]);
        return { id: c, target: t };
      },
      { commit: true },
    );
  }
  const status = (u: string, c: string, action: string) => asUser(u, (db) => db.query("select public.set_campaign_status($1, $2) as s", [c, action]), { commit: true });
  const approve = (u: string, c: string) => asUser(u, (db) => db.query("update public.campaigns set editorial_status = 'approved' where id = $1", [c]), { commit: true });
  const jobs = async (c: string) => (await pool.query("select id, status from public.publication_jobs where campaign_id = $1 order by scheduled_at", [c])).rows as { id: string; status: string }[];
  const camp = async (c: string) => (await pool.query("select status, editorial_status, approved_by from public.campaigns where id = $1", [c])).rows[0];

  it("editor que cria campanha pedindo 'approved' recebe 'planned' (inclusive por chamada direta)", async () => {
    const c = await campaign(editor, "approved");
    expect(await camp(c.id)).toEqual({ status: "draft", editorial_status: "planned", approved_by: null });
  });

  it("editor não aprova nem agenda; não agenda nem o que o admin aprovou", async () => {
    const c = await campaign(editor);
    await expectPgError(approve(editor, c.id), DENIED);
    await expectPgError(status(editor, c.id, "activate"), DENIED);
    await approve(admin, c.id);
    expect((await camp(c.id)).approved_by).toBe(admin);
    await expectPgError(status(editor, c.id, "activate"), DENIED);
    expect((await jobs(c.id)).map((j) => j.status)).toEqual(["draft"]);
    expect((await camp(c.id)).status).toBe("draft");
  });

  it("admin (não dono) e owner aprovam e agendam normalmente", async () => {
    const a = await campaign(editor);
    await approve(admin, a.id);
    expect((await status(admin, a.id, "activate")).rows[0]?.s).toBe("active");
    expect((await jobs(a.id)).map((j) => j.status)).toEqual(["scheduled"]);
    const o = await campaign(owner); // criada por owner: nasce aprovada, como antes
    expect((await camp(o.id)).editorial_status).toBe("approved");
    expect((await status(owner, o.id, "activate")).rows[0]?.s).toBe("active");
  });

  it("editor pausa e arquiva, mas não retoma (retomar volta a publicar)", async () => {
    const c = await campaign(admin);
    await status(admin, c.id, "activate");
    expect((await status(editor, c.id, "pause")).rows[0]?.s).toBe("paused");
    await expectPgError(status(editor, c.id, "resume"), DENIED);
    expect((await camp(c.id)).status).toBe("paused");
    expect((await status(admin, c.id, "resume")).rows[0]?.s).toBe("active");
    await status(editor, c.id, "archive");
    expect((await jobs(c.id)).map((j) => j.status)).toEqual(["cancelled"]);
  });

  it("editor não inclui conteúdo novo numa campanha em andamento (ativa ou pausada)", async () => {
    const c = await campaign(admin);
    await status(admin, c.id, "activate");
    const media = await newMedia();
    const cm = await asUser(editor, async (db) => (await db.query<{ id: string }>("insert into public.campaign_media (campaign_id, workspace_id, media_asset_id, position) values ($1,$2,$3,1) returning id", [c.id, ws, media])).rows[0]!.id, { commit: true });
    const at = inHours(48);
    const plan = JSON.stringify([{ campaign_media_id: cm, target_id: c.target, scheduled_at: at, local_date: at.slice(0, 10), local_time: "09:00", timezone: "America/Sao_Paulo" }]);
    await expectPgError(asUser(editor, (db) => db.query("select * from public.save_campaign_plan($1, $2::jsonb, false)", [c.id, plan])), DENIED);
    await status(editor, c.id, "pause");
    await expectPgError(asUser(editor, (db) => db.query("select * from public.save_campaign_plan($1, $2::jsonb, false)", [c.id, plan])), DENIED);
    expect((await jobs(c.id)).length).toBe(1);
    // admin pode
    await asUser(admin, (db) => db.query("select * from public.save_campaign_plan($1, $2::jsonb, false)", [c.id, plan]), { commit: true });
    expect((await jobs(c.id)).length).toBe(2);
  });

  it("editor ainda reagenda horário, troca a ordem e faz retentativa (B1) do que já foi agendado", async () => {
    const c = await campaign(admin);
    const media = await newMedia();
    const cm = await asUser(admin, async (db) => (await db.query<{ id: string }>("insert into public.campaign_media (campaign_id, workspace_id, media_asset_id, position) values ($1,$2,$3,1) returning id", [c.id, ws, media])).rows[0]!.id, { commit: true });
    const at = inHours(30);
    await asUser(admin, (db) => db.query("select * from public.save_campaign_plan($1, $2::jsonb, false)", [c.id, JSON.stringify([{ campaign_media_id: cm, target_id: c.target, scheduled_at: at, local_date: at.slice(0, 10), local_time: "09:00", timezone: "America/Sao_Paulo" }])]), { commit: true });
    await status(admin, c.id, "activate");
    const [a, b] = await jobs(c.id);
    await asUser(editor, (db) => db.query("select public.reschedule_job($1, $2)", [a!.id, inHours(50)]), { commit: true });
    await asUser(editor, (db) => db.query("select public.swap_job_times($1, $2)", [a!.id, b!.id]), { commit: true });
    expect((await jobs(c.id)).map((j) => j.status)).toEqual(["scheduled", "scheduled"]);
    // falha permanente (simulada pelo processo interno, sem usuário) → retentativa pelo editor
    await pool.query("update public.publication_jobs set status = 'queued' where id = $1", [a!.id]);
    await pool.query("update public.publication_jobs set status = 'preparing' where id = $1", [a!.id]);
    await pool.query("update public.publication_jobs set status = 'failed_permanent' where id = $1", [a!.id]);
    await asUser(editor, (db) => db.query("select public.reschedule_job($1, $2)", [a!.id, inHours(5)]), { commit: true });
    expect((await pool.query("select status from public.publication_jobs where id = $1", [a!.id])).rows[0].status).toBe("scheduled");
  });

  it("migration 35: revisão com checkpoint externo não é reenviada (nem por admin); sem checkpoint, é", async () => {
    const c = await campaign(admin);
    await status(admin, c.id, "activate");
    const [a] = await jobs(c.id);
    await pool.query(
      `update public.publication_jobs set status = 'needs_review', review_reason = 'uncertain_unresolved',
         external_checkpoint = '{"provider":"zernio","zernio_post_id":"p1"}'::jsonb where id = $1`,
      [a!.id],
    );
    for (const u of [editor, owner]) {
      await expectPgError(asUser(u, (db) => db.query("select public.reschedule_job($1, $2)", [a!.id, inHours(5)])), ["P0001"]);
    }
    expect((await pool.query("select status from public.publication_jobs where id = $1", [a!.id])).rows[0].status).toBe("needs_review");
    // resolução manual continua possível
    await asUser(editor, (db) => db.query("select public.confirm_job_published($1, 'https://exemplo/p/9')", [a!.id]), { commit: true });
    expect((await pool.query("select status from public.publication_jobs where id = $1", [a!.id])).rows[0].status).toBe("published");

    const c2 = await campaign(admin);
    await status(admin, c2.id, "activate");
    const [b] = await jobs(c2.id);
    await pool.query("update public.publication_jobs set status = 'needs_review', review_reason = 'late', external_checkpoint = null where id = $1", [b!.id]);
    await asUser(editor, (db) => db.query("select public.reschedule_job($1, $2)", [b!.id, inHours(5)]), { commit: true });
    expect((await pool.query("select status from public.publication_jobs where id = $1", [b!.id])).rows[0].status).toBe("scheduled");
  });

  it("migration 35: pausar e retomar conta ficam na auditoria com o autor", async () => {
    for (const paused of [true, false]) {
      await asUser(owner, (db) => db.query("update public.social_accounts set paused = $2 where id = $1", [account, paused]), { commit: true });
    }
    const log = await pool.query("select action, actor_id from public.audit_logs where entity_id = $1 and action like 'account.%' order by created_at", [account]);
    expect(log.rows.map((r) => r.action)).toEqual(expect.arrayContaining(["account.paused", "account.resumed"]));
    expect(log.rows.every((r) => r.actor_id === owner)).toBe(true);
  });

  it("planejar em lote continua liberado ao editor (nasce planejado)", async () => {
    const media = [await newMedia(), await newMedia()];
    const r = await asUser(
      editor,
      async (db) =>
        (await db.query<{ campaign_id: string }>(
          "select * from public.create_planned_batch($1, $2, 'Lote', 'America/Sao_Paulo', '{1,2,3,4,5,6,7}', '{09:00}', current_date + 1, current_date + 7, $3::uuid[], $4::uuid[])",
          [ws, crypto.randomUUID(), [account], media],
        )).rows[0]!,
      { commit: true },
    );
    expect((await camp(r.campaign_id)).editorial_status).toBe("planned");
  });

  it("leitor e outro workspace continuam recusados; escrita direta em publicações continua proibida", async () => {
    const c = await campaign(editor);
    await expectPgError(status(viewer, c.id, "activate"), DENIED);
    await expectPgError(status(outsider, c.id, "activate"), DENIED);
    // outro workspace: o RLS esconde a linha (0 linhas alteradas, sem erro) — o estado não muda
    expect((await approve(outsider, c.id)).rowCount).toBe(0);
    expect((await camp(c.id)).editorial_status).toBe("planned");
    await expectPgError(asUser(editor, (db) => db.query("update public.publication_jobs set status = 'scheduled' where campaign_id = $1", [c.id])), DENIED);
    expect((await jobs(c.id)).map((j) => j.status)).toEqual(["draft"]);
  });

  it("processos internos sem usuário (worker) não são afetados", async () => {
    const c = await campaign(admin);
    await status(admin, c.id, "activate");
    const [j] = await jobs(c.id);
    await pool.query("update public.publication_jobs set status = 'queued' where id = $1", [j!.id]);
    expect((await pool.query("select status from public.publication_jobs where id = $1", [j!.id])).rows[0].status).toBe("queued");
  });
});
