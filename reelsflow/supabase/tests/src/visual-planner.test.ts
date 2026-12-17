import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DENIED, addMember, asUser, createUser, createWorkspaceAs, expectPgError, pool, uniqueEmail } from "./helpers";

afterAll(async () => {
  await pool.end();
});

const day = (d: number) => {
  const x = new Date(Date.now() + d * 86400_000);
  return x.toISOString().slice(0, 10);
};

/** Migration 32: lote planejado idempotente e troca atômica de horários (prévia do feed). */
describe("Planejador visual — banco", () => {
  let owner: string, editor: string, viewer: string, outsider: string, ws: string, other: string;
  let accA: string, accB: string, foreignAcc: string;
  const media: string[] = [];
  let foreignMedia: string;

  async function newMedia(workspace: string, kind: "video" | "image" = "image") {
    return (
      await pool.query<{ id: string }>(
        `insert into public.media_assets (workspace_id, name, original_filename, storage_path, mime_type, size_bytes, sha256, status)
         values ($1, 'poster', 'p.jpg', $2, $3, 10, $4, 'ready') returning id`,
        [workspace, `${workspace}/${crypto.randomUUID()}/original.${kind === "image" ? "jpg" : "mp4"}`, kind === "image" ? "image/jpeg" : "video/mp4", "d".repeat(64)],
      )
    ).rows[0]!.id;
  }

  beforeAll(async () => {
    owner = await createUser({ email: uniqueEmail("vp-o") });
    editor = await createUser({ email: uniqueEmail("vp-e") });
    viewer = await createUser({ email: uniqueEmail("vp-v") });
    outsider = await createUser({ email: uniqueEmail("vp-x") });
    ws = (await createWorkspaceAs(owner, "Planner V41")).id;
    await addMember(ws, editor, "editor");
    await addMember(ws, viewer, "viewer");
    other = (await createWorkspaceAs(outsider, "Outro V41")).id;
    for (const w of [ws, other]) await pool.query("insert into public.subscriptions (workspace_id, plan) values ($1, 'agency') on conflict (workspace_id) do update set plan = 'agency'", [w]);
    const sim = (u: string, w: string, n: string) =>
      asUser(u, async (db) => (await db.query<{ id: string }>("select (public.create_simulated_account($1, $2, 'success')).id", [w, n])).rows[0]!.id, { commit: true });
    accA = await sim(owner, ws, "A");
    accB = await sim(owner, ws, "B");
    foreignAcc = await sim(outsider, other, "F");
    for (let i = 0; i < 30; i++) media.push(await newMedia(ws));
    foreignMedia = await newMedia(other);
  });

  const batch = (u: string, req: string, over: { media?: string[]; accounts?: string[]; end?: string; workspace?: string } = {}) =>
    asUser(
      u,
      async (db) =>
        (
          await db.query<{ campaign_id: string; created: boolean }>(
            "select * from public.create_planned_batch($1, $2, 'Lote', 'America/Sao_Paulo', '{1,2,3,4,5,6,7}', '{09:00}', $3::date, $4::date, $5::uuid[], $6::uuid[], 'manual')",
            [over.workspace ?? ws, req, day(1), over.end ?? day(30), over.accounts ?? [accA, accB], over.media ?? media],
          )
        ).rows[0]!,
      { commit: true },
    );

  it("cria o lote planejado (rascunho) com perfis e mídias na ordem escolhida", async () => {
    const r = await batch(editor, crypto.randomUUID());
    expect(r.created).toBe(true);
    const c = (await pool.query("select status, editorial_status, end_date - start_date as days, order_strategy, created_by from public.campaigns where id = $1", [r.campaign_id])).rows[0];
    expect(c).toMatchObject({ status: "draft", editorial_status: "planned", days: 29, order_strategy: "manual", created_by: editor });
    const order = (await pool.query("select media_asset_id from public.campaign_media where campaign_id = $1 order by position", [r.campaign_id])).rows.map((x) => x.media_asset_id);
    expect(order).toEqual(media);
    expect((await pool.query("select count(*)::int n from public.campaign_targets where campaign_id = $1", [r.campaign_id])).rows[0].n).toBe(2);
    await expectPgError(asUser(editor, (db) => db.query("select public.set_campaign_status($1, 'activate')", [r.campaign_id])), ["P0001"]);
  });

  it("idempotente: repetir o pedido devolve a mesma campanha", async () => {
    const req = crypto.randomUUID();
    const a = await batch(editor, req);
    const b = await batch(editor, req);
    expect(b).toEqual({ campaign_id: a.campaign_id, created: false });
    expect((await pool.query("select count(*)::int n from public.campaigns where client_request_id = $1", [req])).rows[0].n).toBe(1);
  });

  it("pedidos simultâneos com a mesma chave criam um único lote", async () => {
    const req = crypto.randomUUID();
    const rs = await Promise.all([batch(editor, req), batch(owner, req), batch(editor, req)]);
    expect(new Set(rs.map((r) => r.campaign_id)).size).toBe(1);
    expect(rs.filter((r) => r.created).length).toBe(1);
    expect((await pool.query("select count(*)::int n from public.campaign_media m join public.campaigns c on c.id = m.campaign_id where c.client_request_id = $1", [req])).rows[0].n).toBe(30);
  });

  it("permissões e isolamento", async () => {
    await expectPgError(batch(viewer, crypto.randomUUID()), DENIED);
    await expectPgError(batch(outsider, crypto.randomUUID()), DENIED);
    await expectPgError(batch(editor, crypto.randomUUID(), { accounts: [accA, foreignAcc] }), DENIED);
    await expectPgError(batch(editor, crypto.randomUUID(), { media: [media[0]!, foreignMedia] }), DENIED);
  });

  it("validações: período até 90 dias, sem itens repetidos", async () => {
    await expectPgError(batch(editor, crypto.randomUUID(), { end: day(95) }), ["22023"]);
    await expectPgError(batch(editor, crypto.randomUUID(), { media: [media[0]!, media[0]!] }), ["22023"]);
    await expectPgError(batch(editor, crypto.randomUUID(), { accounts: [] }), ["22023"]);
  });

  describe("troca de horários (prévia do feed)", () => {
    let camp: string;
    const jobs: { id: string; at: string; account: string }[] = [];

    beforeAll(async () => {
      camp = (await batch(editor, crypto.randomUUID(), { media: media.slice(0, 4), accounts: [accA] })).campaign_id;
      // planejado + 1 agendado (campanha aprovada) no mesmo perfil, todos futuros
      const items = (await pool.query("select id, media_asset_id from public.campaign_media where campaign_id = $1 order by position", [camp])).rows;
      const target = (await pool.query("select id from public.campaign_targets where campaign_id = $1", [camp])).rows[0].id;
      const plan = items.map((m, i) => {
        const at = new Date(Date.now() + (i + 2) * 86400_000).toISOString();
        return { campaign_media_id: m.id, target_id: target, scheduled_at: at, local_date: at.slice(0, 10), local_time: "09:00", timezone: "America/Sao_Paulo" };
      });
      await asUser(editor, (db) => db.query("select * from public.save_campaign_plan($1, $2::jsonb, true)", [camp, JSON.stringify(plan)]), { commit: true });
      jobs.push(...(await pool.query("select id, scheduled_at as at, social_account_id as account from public.publication_jobs where campaign_id = $1 order by scheduled_at", [camp])).rows);
    });

    const swap = (u: string, a: string, b: string) => asUser(u, (db) => db.query("select public.swap_job_times($1, $2)", [a, b]), { commit: true });
    const row = async (id: string) => (await pool.query("select status, scheduled_at, pinned from public.publication_jobs where id = $1", [id])).rows[0];

    it("troca os horários e mantém o rascunho (nada é aprovado nem publicado)", async () => {
      const [a, b] = [jobs[0]!, jobs[1]!];
      await swap(editor, a.id, b.id);
      expect(await row(a.id)).toMatchObject({ status: "draft", scheduled_at: b.at, pinned: true });
      expect(await row(b.id)).toMatchObject({ status: "draft", scheduled_at: a.at, pinned: true });
      expect((await pool.query("select editorial_status, status from public.campaigns where id = $1", [camp])).rows[0]).toEqual({ editorial_status: "planned", status: "draft" });
      expect((await pool.query("select count(*)::int n from public.audit_logs where action = 'job.swapped' and entity_id in ($1, $2)", [a.id, b.id])).rows[0].n).toBe(2);
    });

    it("trocas simultâneas encadeadas não travam nem perdem horários", async () => {
      const before = (await pool.query("select scheduled_at from public.publication_jobs where campaign_id = $1 order by scheduled_at", [camp])).rows.map((r) => r.scheduled_at.toISOString());
      await Promise.all([swap(editor, jobs[1]!.id, jobs[2]!.id), swap(owner, jobs[2]!.id, jobs[3]!.id), swap(editor, jobs[3]!.id, jobs[1]!.id)]);
      const after = (await pool.query("select scheduled_at from public.publication_jobs where campaign_id = $1 order by scheduled_at", [camp])).rows.map((r) => r.scheduled_at.toISOString());
      expect(after).toEqual(before); // o conjunto de horários é o mesmo: só a ordem mudou
    });

    it("recusa: leitor, outro workspace, perfis diferentes, publicação concluída, dentro da janela", async () => {
      await expectPgError(swap(viewer, jobs[0]!.id, jobs[1]!.id), DENIED);
      await expectPgError(swap(outsider, jobs[0]!.id, jobs[1]!.id), DENIED);
      const otherProfile = (await batch(editor, crypto.randomUUID(), { media: [media[10]!], accounts: [accB] })).campaign_id;
      const t = (await pool.query("select id from public.campaign_targets where campaign_id = $1", [otherProfile])).rows[0].id;
      const cm = (await pool.query("select id from public.campaign_media where campaign_id = $1", [otherProfile])).rows[0].id;
      const at = new Date(Date.now() + 9 * 86400_000).toISOString();
      await asUser(editor, (db) => db.query("select * from public.save_campaign_plan($1, $2::jsonb, true)", [otherProfile, JSON.stringify([{ campaign_media_id: cm, target_id: t, scheduled_at: at, local_date: at.slice(0, 10), local_time: "09:00", timezone: "UTC" }])]), { commit: true });
      const jb = (await pool.query("select id from public.publication_jobs where campaign_id = $1", [otherProfile])).rows[0].id;
      await expectPgError(swap(editor, jobs[0]!.id, jb), ["P0001"]);
      // concluída: força estado publicado (sem gatilhos) e tenta mover
      await pool.query("alter table public.publication_jobs disable trigger user");
      await pool.query("update public.publication_jobs set status = 'published' where id = $1", [jobs[3]!.id]);
      await pool.query("update public.publication_jobs set scheduled_at = now() + interval '1 minute' where id = $1", [jobs[2]!.id]);
      await pool.query("alter table public.publication_jobs enable trigger user");
      await expectPgError(swap(editor, jobs[0]!.id, jobs[3]!.id), ["P0001"]);
      await expectPgError(swap(editor, jobs[0]!.id, jobs[2]!.id), ["P0001"]);
      expect((await row(jobs[3]!.id)).status).toBe("published");
    });
  });
});
