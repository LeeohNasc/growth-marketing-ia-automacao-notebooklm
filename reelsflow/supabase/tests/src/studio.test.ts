import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DENIED, addMember, asUser, createUser, createWorkspaceAs, expectPgError, pool, uniqueEmail } from "./helpers";

afterAll(async () => {
  await pool.end();
});

const cfg = (clips: string[], music: string | null = null) =>
  JSON.stringify({
    version: 1,
    clips: clips.map((mediaId, i) => ({ id: `c${i}`, mediaId, sourceDurationS: 10, inS: 0, outS: 10 })),
    music: music ? { mediaId: music, sourceDurationS: 30, inS: 0, outS: 30, startAtS: 0, volume: 0.6, fadeInS: 0, fadeOutS: 1 } : null,
  });

describe("Studio (vários clipes) — banco", () => {
  let owner: string;
  let editor: string;
  let viewer: string;
  let outsider: string;
  let ws: string;
  let ws2: string;

  beforeAll(async () => {
    owner = await createUser({ email: uniqueEmail("st-o") });
    editor = await createUser({ email: uniqueEmail("st-e") });
    viewer = await createUser({ email: uniqueEmail("st-v") });
    outsider = await createUser({ email: uniqueEmail("st-x") });
    ws = (await createWorkspaceAs(owner, "Studio")).id;
    ws2 = (await createWorkspaceAs(outsider, "Outro")).id;
    for (const w of [ws, ws2]) await pool.query("insert into public.subscriptions (workspace_id, plan) values ($1, 'agency') on conflict (workspace_id) do update set plan = 'agency'", [w]);
    await addMember(ws, editor, "editor");
    await addMember(ws, viewer, "viewer");
  });

  const upload = async (u: string, w: string, mime = "video/mp4", name = "v.mp4") => {
    const m = (
      await asUser(u, (db) => db.query("select * from public.begin_media_upload($1, $2::jsonb)", [w, JSON.stringify([{ name, size: 4321, mime, sha256: "e".repeat(64) }])]), { commit: true })
    ).rows[0] as { media_id: string; storage_path: string };
    await pool.query("insert into storage.objects (bucket_id, name, owner, metadata) values ('media', $1, $2, jsonb_build_object('size', 4321))", [m.storage_path, u]);
    await asUser(u, (db) => db.query("select public.complete_media_upload($1)", [m.media_id]), { commit: true });
    return m.media_id;
  };
  const markReady = async (id: string) => {
    await pool.query("update public.media_assets set status = 'processing' where id = $1", [id]);
    await pool.query("update public.media_assets set status = 'ready' where id = $1", [id]);
  };
  const newProject = (u: string, w = ws, config = cfg([])) =>
    asUser(
      u,
      async (db) =>
        (await db.query<{ id: string }>("insert into public.studio_projects (workspace_id, created_by, title, config) values ($1, $2, 'Corte', $3::jsonb) returning id", [w, u, config])).rows[0]!.id,
      { commit: true },
    );
  const setConfig = (u: string, id: string, config: string) =>
    asUser(u, (db) => db.query("update public.studio_projects set config = $2::jsonb where id = $1", [id, config]), { commit: true });

  it("editor cria e edita; viewer só lê; outro workspace não vê", async () => {
    const id = await newProject(editor);
    expect((await asUser(viewer, (db) => db.query("select title from public.studio_projects where id = $1", [id]))).rows).toEqual([{ title: "Corte" }]);
    expect((await asUser(outsider, (db) => db.query("select 1 from public.studio_projects where id = $1", [id]))).rowCount).toBe(0);
    await expectPgError(newProject(viewer), DENIED);
    expect((await asUser(viewer, (db) => db.query("update public.studio_projects set title = 'x' where id = $1", [id]))).rowCount).toBe(0);
    const a = await upload(editor, ws);
    expect((await setConfig(editor, id, cfg([a, a]))).rowCount).toBe(1);
  });

  it("clipes e música: só vídeos do MESMO workspace; id inválido e excesso de clipes são recusados", async () => {
    const mine = await upload(editor, ws);
    const theirs = await upload(outsider, ws2);
    const id = await newProject(editor, ws, cfg([mine]));
    await expectPgError(setConfig(editor, id, cfg([mine, theirs])), DENIED);
    await expectPgError(setConfig(editor, id, cfg([mine], theirs)), DENIED); // música de outro tenant
    await expectPgError(setConfig(editor, id, cfg(["nao-e-uuid"])), ["22023"]);
    await expectPgError(setConfig(editor, id, cfg(Array.from({ length: 61 }, () => mine))), ["22023"]);
    await expectPgError(setConfig(editor, id, JSON.stringify({ version: 1, clips: {} })), ["22023"]);
    await expectPgError(newProject(editor, ws, cfg([theirs])), DENIED);
    // mídia excluída (lixeira) deixa de ser origem válida
    const gone = await upload(editor, ws);
    await pool.query("update public.media_assets set deleted_at = now() where id = $1", [gone]);
    await expectPgError(setConfig(editor, id, cfg([gone])), DENIED);
  });

  it("cliente não declara pronto: só RPC de estado (sem 'ready') e attach; pronto vem da análise do worker", async () => {
    const a = await upload(editor, ws);
    const b = await upload(editor, ws);
    const id = await newProject(editor, ws, cfg([a, b]));
    await expectPgError(asUser(editor, (db) => db.query("update public.studio_projects set render_status = 'ready' where id = $1", [id])), DENIED);
    await expectPgError(asUser(editor, (db) => db.query("update public.studio_projects set rendered_media_id = $2 where id = $1", [id, a])), DENIED);
    await expectPgError(asUser(editor, (db) => db.query("select public.set_studio_render_state($1, 'ready')", [id])), ["22023"]);
    await asUser(editor, (db) => db.query("select public.set_studio_render_state($1, 'rendering')", [id]), { commit: true });
    await expectPgError(asUser(editor, (db) => db.query("select public.attach_studio_render($1, $2)", [id, b])), ["22023"]); // origem não vira render
    const render = await upload(editor, ws, "video/mp4", "final.mp4");
    expect((await asUser(editor, (db) => db.query("select public.attach_studio_render($1, $2) as s", [id, render]), { commit: true })).rows[0].s).toBe("processing");
    expect((await pool.query("select source_studio_id from public.media_assets where id = $1", [render])).rows[0].source_studio_id).toBe(id);
    await markReady(render);
    expect((await pool.query("select render_status from public.studio_projects where id = $1", [id])).rows[0].render_status).toBe("ready");
    expect((await pool.query("select count(*)::int n from public.media_assets where id in ($1, $2) and source_studio_id is null and status = 'uploaded'", [a, b])).rows[0].n).toBe(2);
    await setConfig(editor, id, cfg([b, a]));
    expect((await pool.query("select render_status, rendered_media_id from public.studio_projects where id = $1", [id])).rows[0]).toEqual({ render_status: "draft", rendered_media_id: render });
    expect((await pool.query("select deleted_at from public.media_assets where id = $1", [render])).rows[0].deleted_at).toBeNull();
  });

  it("render de outro workspace é recusado; outsider não opera o projeto", async () => {
    const id = await newProject(editor);
    const foreign = await upload(outsider, ws2);
    await expectPgError(asUser(editor, (db) => db.query("select public.attach_studio_render($1, $2)", [id, foreign])), DENIED);
    await expectPgError(asUser(outsider, (db) => db.query("select public.set_studio_render_state($1, 'rendering')", [id])), DENIED);
    await expectPgError(asUser(outsider, (db) => db.query("select public.duplicate_studio_project($1)", [id])), DENIED);
    await expectPgError(asUser(outsider, (db) => db.query("select public.delete_studio_project($1)", [id])), DENIED);
    await expectPgError(asUser(viewer, (db) => db.query("select public.delete_studio_project($1)", [id])), DENIED);
  });

  it("duplicar mantém a configuração; excluir mantém origens na Biblioteca", async () => {
    const a = await upload(editor, ws);
    const id = await newProject(editor, ws, cfg([a]));
    const copy = (await asUser(editor, (db) => db.query("select public.duplicate_studio_project($1) as id", [id]), { commit: true })).rows[0].id;
    expect((await pool.query("select title, config->'clips'->0->>'mediaId' as m, render_status from public.studio_projects where id = $1", [copy])).rows[0]).toEqual({ title: "Cópia de Corte", m: a, render_status: "draft" });
    await asUser(editor, (db) => db.query("select public.delete_studio_project($1)", [id]), { commit: true });
    expect((await pool.query("select count(*)::int n from public.studio_projects where id = $1", [id])).rows[0].n).toBe(0);
    expect((await pool.query("select count(*)::int n from public.media_assets where id = $1 and deleted_at is null", [a])).rows[0].n).toBe(1);
  });
  // ---------------------------------------------------------------- migration 45: legendas fora do config
  const caps = (ids: string[], text = "Olá mundo") =>
    JSON.stringify({ version: 1, style: { preset: "classic" }, tracks: Object.fromEntries(ids.map((m) => [m, { language: "pt", source: "manual", cues: [{ id: "q1", s: 0, e: 1.5, t: text }] }])) });
  const setCaps = (u: string, id: string, c: string | null) =>
    asUser(u, (db) => db.query("update public.studio_projects set captions = $2::jsonb where id = $1", [id, c]), { commit: true });

  it("legendas: editor grava; viewer e outsider não; só mídias do workspace; tamanho próprio (> 60 KB do config)", async () => {
    const a = await upload(editor, ws);
    const theirs = await upload(outsider, ws2);
    const id = await newProject(editor, ws, cfg([a]));
    expect((await setCaps(editor, id, caps([a]))).rowCount).toBe(1);
    expect((await asUser(viewer, (db) => db.query("select captions->'tracks'->$2->'cues'->0->>'t' as t from public.studio_projects where id = $1", [id, a]))).rows[0].t).toBe("Olá mundo");
    expect((await asUser(viewer, (db) => db.query("update public.studio_projects set captions = null where id = $1", [id]))).rowCount).toBe(0);
    expect((await asUser(outsider, (db) => db.query("update public.studio_projects set captions = null where id = $1", [id]))).rowCount).toBe(0);
    await expectPgError(setCaps(editor, id, caps([theirs])), DENIED); // mídia de outro tenant
    await expectPgError(setCaps(editor, id, caps(["nao-e-uuid"])), ["22023"]);
    await expectPgError(setCaps(editor, id, JSON.stringify({ version: 1, tracks: [] })), ["22023"]);
    await expectPgError(setCaps(editor, id, "[]"), ["23514", "22023"]);
    // ~200 KB de legendas: acima do limite do config (60 KB), aceito na coluna própria; 600 KB é recusado
    const big = (n: number) => JSON.stringify({ version: 1, style: {}, tracks: { [a]: { language: "pt", source: "manual", cues: Array.from({ length: n }, (_, i) => ({ id: `q${i}`, s: i, e: i + 0.9, t: "x".repeat(180) })) } } });
    expect((await setCaps(editor, id, big(1000))).rowCount).toBe(1);
    await expectPgError(setCaps(editor, id, big(3000)), ["23514"]);
    const gone = await upload(editor, ws);
    await pool.query("update public.media_assets set deleted_at = now() where id = $1", [gone]);
    await expectPgError(setCaps(editor, id, caps([gone])), DENIED);
  });

  it("legendas: mudar volta render pronto para rascunho; duplicar copia; excluir apaga", async () => {
    const a = await upload(editor, ws);
    const id = await newProject(editor, ws, cfg([a]));
    await setCaps(editor, id, caps([a]));
    await asUser(editor, (db) => db.query("select public.set_studio_render_state($1, 'rendering')", [id]), { commit: true });
    const render = await upload(editor, ws, "video/mp4", "final.mp4");
    await asUser(editor, (db) => db.query("select public.attach_studio_render($1, $2)", [id, render]), { commit: true });
    await markReady(render);
    expect((await pool.query("select render_status from public.studio_projects where id = $1", [id])).rows[0].render_status).toBe("ready");
    await setCaps(editor, id, caps([a], "Texto corrigido"));
    expect((await pool.query("select render_status from public.studio_projects where id = $1", [id])).rows[0].render_status).toBe("draft");
    const copy = (await asUser(editor, (db) => db.query("select public.duplicate_studio_project($1) as id", [id]), { commit: true })).rows[0].id;
    expect((await pool.query("select captions->'tracks'->$2->'cues'->0->>'t' as t from public.studio_projects where id = $1", [copy, a])).rows[0].t).toBe("Texto corrigido");
    await asUser(editor, (db) => db.query("select public.delete_studio_project($1)", [id]), { commit: true });
    expect((await pool.query("select count(*)::int n from public.studio_projects where id = $1", [id])).rows[0].n).toBe(0);
  });

  it("2ª trilha e marca d'água (migration 47): mesmas regras de mídia dos clipes", async () => {
    const a = await upload(editor, ws);
    const b = await upload(editor, ws, "video/mp4", "b.mp4");
    const img = await upload(editor, ws, "image/jpeg", "logo.jpg");
    const alheio = await upload(outsider, ws2);
    const id = await newProject(editor, ws, cfg([a]));
    const ov = (mediaId: string) => ({ id: "o1", mediaId, sourceDurationS: 5, inS: 0, outS: 2, startAtS: 1, layout: "pip" });
    const withOv = (extra: Record<string, unknown>) => JSON.stringify({ ...JSON.parse(cfg([a])), ...extra });
    await setConfig(editor, id, withOv({ overlays: [ov(b)], watermark: { mediaId: img, position: "br", size: 0.2, opacity: 0.8 } }));
    expect((await pool.query("select config->'overlays'->0->>'mediaId' m, config->'watermark'->>'mediaId' w from public.studio_projects where id = $1", [id])).rows[0]).toEqual({ m: b, w: img });
    await expectPgError(setConfig(editor, id, withOv({ overlays: [ov(alheio)] })), "42501"); // vídeo de outro workspace
    await expectPgError(setConfig(editor, id, withOv({ overlays: [ov(img)] })), "42501"); // imagem não é vídeo
    await expectPgError(setConfig(editor, id, withOv({ watermark: { mediaId: b } })), "42501"); // marca precisa ser imagem
    await expectPgError(setConfig(editor, id, withOv({ overlays: [ov("nao-uuid")] })), "22023");
    await expectPgError(setConfig(editor, id, withOv({ overlays: Array.from({ length: 21 }, () => ov(b)) })), "22023");
    await expectPgError(setConfig(editor, id, withOv({ overlays: { x: 1 } })), "22023");
    expect((await asUser(viewer, (db) => db.query("update public.studio_projects set config = $2::jsonb where id = $1", [id, withOv({})]))).rowCount).toBe(0);
    // mídia na lixeira deixa de valer como sobreposição
    await pool.query("update public.media_assets set deleted_at = now() where id = $1", [b]);
    await expectPgError(setConfig(editor, id, withOv({ overlays: [{ ...ov(b), outS: 3 }] })), "42501");
  });
});
