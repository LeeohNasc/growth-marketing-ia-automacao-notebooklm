import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DENIED, addMember, asUser, createUser, createWorkspaceAs, expectPgError, pool, uniqueEmail } from "./helpers";

afterAll(async () => {
  await pool.end();
});

const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

/** Migration 30: conteúdo planejado → aprovado → agendado, sem publicação automática do que não foi aprovado. */
describe("Planejamento editorial — banco", () => {
  let owner: string, editor: string, outsider: string, ws: string, account: string;

  beforeAll(async () => {
    owner = await createUser({ email: uniqueEmail("ep-o") });
    editor = await createUser({ email: uniqueEmail("ep-e") });
    outsider = await createUser({ email: uniqueEmail("ep-x") });
    ws = (await createWorkspaceAs(owner, "Planner")).id;
    await addMember(ws, editor, "editor");
    await createWorkspaceAs(outsider, "Outro");
    await pool.query("insert into public.subscriptions (workspace_id, plan) values ($1, 'agency') on conflict (workspace_id) do update set plan = 'agency'", [ws]);
    account = await asUser(owner, async (db) => (await db.query<{ id: string }>("select (public.create_simulated_account($1, 'Sim', 'success')).id", [ws])).rows[0]!.id, { commit: true });
  });

  /** Campanha de 1 item e 1 alvo, criada pelo editor, com 1 publicação em rascunho daqui a `h` horas. */
  async function plannedItem(status: "planned" | "approved", h = 24, by?: string) {
    const author = by ?? editor;
    const media = (
      await pool.query<{ id: string }>(
        `insert into public.media_assets (workspace_id, name, original_filename, storage_path, mime_type, size_bytes, sha256, status)
         values ($1, 'v', 'v.mp4', $2, 'video/mp4', 10, $3, 'ready') returning id`,
        [ws, `${ws}/${crypto.randomUUID()}/original.mp4`, "c".repeat(64)],
      )
    ).rows[0]!.id;
    return asUser(
      author,
      async (db) => {
        const c = (
          await db.query<{ id: string }>(
            `insert into public.campaigns (workspace_id, name, timezone, weekdays, times, start_date, created_by, editorial_status)
             values ($1, 'Plan', 'America/Sao_Paulo', '{1,2,3,4,5,6,7}', '{09:00}', current_date, $2, $3) returning id`,
            [ws, author, status],
          )
        ).rows[0]!.id;
        const t = (await db.query<{ id: string }>("insert into public.campaign_targets (campaign_id, workspace_id, social_account_id) values ($1,$2,$3) returning id", [c, ws, account])).rows[0]!.id;
        const cm = (await db.query<{ id: string }>("insert into public.campaign_media (campaign_id, workspace_id, media_asset_id, position) values ($1,$2,$3,0) returning id", [c, ws, media])).rows[0]!.id;
        const at = inHours(h);
        await db.query("select * from public.save_campaign_plan($1, $2::jsonb, true)", [
          c,
          JSON.stringify([{ campaign_media_id: cm, target_id: t, scheduled_at: at, local_date: at.slice(0, 10), local_time: "09:00", timezone: "America/Sao_Paulo" }]),
        ]);
        return c;
      },
      { commit: true },
    );
  }
  const jobStatuses = async (c: string) => (await pool.query("select status from public.publication_jobs where campaign_id = $1", [c])).rows.map((r) => r.status);
  const activate = (u: string, c: string) => asUser(u, (db) => db.query("select public.set_campaign_status($1, 'activate') as s", [c]), { commit: true });

  it("planejado fica em rascunho: não ativa e nenhuma publicação sai do rascunho, nem por update direto", async () => {
    const c = await plannedItem("planned");
    expect(await jobStatuses(c)).toEqual(["draft"]);
    await expectPgError(activate(owner, c), ["P0001"]);
    await expectPgError(pool.query("update public.publication_jobs set status = 'scheduled' where campaign_id = $1", [c]), ["P0001"]);
    await expectPgError(pool.query("update public.campaigns set status = 'active' where id = $1", [c]), ["P0001"]);
    expect(await jobStatuses(c)).toEqual(["draft"]);
  });

  it("não se cria campanha planejada já ativa", async () => {
    await expectPgError(
      pool.query("insert into public.campaigns (workspace_id, name, timezone, weekdays, times, start_date, created_by, editorial_status, status) values ($1,'X','UTC','{1}','{09:00}',current_date,$2,'planned','active')", [ws, editor]),
      ["P0001"],
    );
  });

  it("o worker ignora rascunhos vencidos (mesma regra de promoção do scheduler)", async () => {
    const c = await plannedItem("planned");
    await pool.query("alter table public.publication_jobs disable trigger user");
    await pool.query("update public.publication_jobs set scheduled_at = now() - interval '1 minute' where campaign_id = $1", [c]);
    await pool.query("alter table public.publication_jobs enable trigger user");
    const promoted = await pool.query(
      `update public.publication_jobs j set status = 'queued'
         from public.campaigns c where j.campaign_id = c.id and j.status = 'scheduled' and c.status = 'active' and j.campaign_id = $1`,
      [c],
    );
    expect(promoted.rowCount).toBe(0);
    expect(await jobStatuses(c)).toEqual(["draft"]);
  });

  it("aprovar exige admin; aprovação registra quem e quando; depois agenda normalmente", async () => {
    const c = await plannedItem("planned");
    await expectPgError(asUser(editor, (db) => db.query("update public.campaigns set editorial_status = 'approved' where id = $1", [c])), DENIED);
    await asUser(owner, (db) => db.query("update public.campaigns set editorial_status = 'approved' where id = $1", [c]), { commit: true });
    const row = (await pool.query("select editorial_status, approved_by, approved_at from public.campaigns where id = $1", [c])).rows[0];
    expect(row.editorial_status).toBe("approved");
    expect(row.approved_by).toBe(owner);
    expect(row.approved_at).not.toBeNull();
    // agendar também exige admin (migration 33): o editor não agenda nem o que já foi aprovado
    await expectPgError(activate(editor, c), DENIED);
    expect(await jobStatuses(c)).toEqual(["draft"]);
    expect((await activate(owner, c)).rows[0]?.s).toBe("active");
    expect(await jobStatuses(c)).toEqual(["scheduled"]);
    // depois de agendado, o estado editorial não muda mais
    await expectPgError(asUser(owner, (db) => db.query("update public.campaigns set editorial_status = 'planned' where id = $1", [c])), ["P0001"]);
  });

  it("ninguém forja aprovador nem data de aprovação", async () => {
    const c = await plannedItem("planned");
    await expectPgError(asUser(editor, (db) => db.query("update public.campaigns set approved_by = $2, approved_at = now() where id = $1", [c, editor])), DENIED);
    await pool.query("update public.campaigns set approved_by = $2, approved_at = now() where id = $1", [c, editor]);
    const row = (await pool.query("select approved_by, approved_at from public.campaigns where id = $1", [c])).rows[0];
    expect(row).toEqual({ approved_by: null, approved_at: null });
  });

  it("cancelar um planejado arquiva e cancela a publicação", async () => {
    const c = await plannedItem("planned");
    await asUser(editor, (db) => db.query("select public.set_campaign_status($1, 'archive')", [c]), { commit: true });
    expect(await jobStatuses(c)).toEqual(["cancelled"]);
  });

  it("reagendar um planejado mantém o rascunho", async () => {
    const c = await plannedItem("planned");
    const job = (await pool.query("select id from public.publication_jobs where campaign_id = $1", [c])).rows[0].id;
    await asUser(editor, (db) => db.query("select public.reschedule_job($1, $2)", [job, inHours(72)]), { commit: true });
    expect(await jobStatuses(c)).toEqual(["draft"]);
  });

  it("campanhas criadas por admin (padrão 'approved') continuam como antes", async () => {
    const c = await plannedItem("approved", 24, owner);
    expect((await pool.query("select editorial_status from public.campaigns where id = $1", [c])).rows[0].editorial_status).toBe("approved");
    expect((await activate(owner, c)).rows[0]?.s).toBe("active");
    expect(await jobStatuses(c)).toEqual(["scheduled"]);
  });

  it("editor que pede 'approved' ao criar recebe 'planned' (migration 33) e não ativa", async () => {
    const c = await plannedItem("approved");
    expect((await pool.query("select editorial_status, approved_by from public.campaigns where id = $1", [c])).rows[0]).toEqual({ editorial_status: "planned", approved_by: null });
    await expectPgError(activate(editor, c), DENIED);
    expect(await jobStatuses(c)).toEqual(["draft"]);
  });

  it("isolamento: outro workspace não vê nem aprova o planejado", async () => {
    const c = await plannedItem("planned");
    expect((await asUser(outsider, (db) => db.query("select id from public.campaigns where id = $1", [c]))).rowCount).toBe(0);
    const r = await asUser(outsider, (db) => db.query("update public.campaigns set editorial_status = 'approved' where id = $1", [c]), { commit: true });
    expect(r.rowCount).toBe(0);
    expect((await pool.query("select editorial_status from public.campaigns where id = $1", [c])).rows[0].editorial_status).toBe("planned");
  });
});
