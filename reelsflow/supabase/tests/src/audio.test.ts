import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DENIED, asUser, createUser, createWorkspaceAs, expectPgError, pool, uniqueEmail } from "./helpers";

afterAll(async () => {
  await pool.end();
});

/** Migration 28: áudio (MP3/M4A) na Biblioteca, só como música do Studio; nunca publicável. */
describe("Áudio na Biblioteca — banco", () => {
  let owner: string;
  let outsider: string;
  let ws: string;
  let ws2: string;

  beforeAll(async () => {
    owner = await createUser({ email: uniqueEmail("au-o") });
    outsider = await createUser({ email: uniqueEmail("au-x") });
    ws = (await createWorkspaceAs(owner, "Áudio")).id;
    ws2 = (await createWorkspaceAs(outsider, "Outro")).id;
    for (const w of [ws, ws2]) await pool.query("insert into public.subscriptions (workspace_id, plan) values ($1, 'agency') on conflict (workspace_id) do update set plan = 'agency'", [w]);
  });

  const begin = (u: string, w: string, mime: string, name: string) =>
    asUser(u, async (db) => (await db.query("select * from public.begin_media_upload($1, $2::jsonb)", [w, JSON.stringify([{ name, size: 2048, mime, sha256: "a".repeat(64) }])])).rows[0] as { media_id: string; storage_path: string }, {
      commit: true,
    });
  const upload = async (u: string, w: string, mime: string, name: string) => {
    const m = await begin(u, w, mime, name);
    await pool.query("insert into storage.objects (bucket_id, name, owner, metadata) values ('media', $1, $2, jsonb_build_object('size', 2048))", [m.storage_path, u]);
    await asUser(u, (db) => db.query("select public.complete_media_upload($1)", [m.media_id]), { commit: true });
    return m;
  };
  const cfg = (clips: string[], music: string | null) =>
    JSON.stringify({
      version: 1,
      clips: clips.map((mediaId, i) => ({ id: `c${i}`, mediaId, sourceDurationS: 10, inS: 0, outS: 10 })),
      music: music ? { mediaId: music, sourceDurationS: 30, inS: 0, outS: 30, startAtS: 0, volume: 0.6, fadeInS: 0, fadeOutS: 1 } : null,
    });
  const newProject = (u: string, w: string, config: string) =>
    asUser(u, async (db) => (await db.query<{ id: string }>("insert into public.studio_projects (workspace_id, created_by, title, config) values ($1, $2, 'A', $3::jsonb) returning id", [w, u, config])).rows[0]!.id, {
      commit: true,
    });

  it("MP3 e M4A entram com extensão certa e kind 'audio'; vídeos e imagens mantêm o kind", async () => {
    const mp3 = await upload(owner, ws, "audio/mpeg", "trilha.mp3");
    const m4a = await upload(owner, ws, "audio/mp4", "voz.m4a");
    const vid = await upload(owner, ws, "video/mp4", "v.mp4");
    expect(mp3.storage_path).toMatch(/\/original\.mp3$/);
    expect(m4a.storage_path).toMatch(/\/original\.m4a$/);
    const kinds = (await pool.query("select mime_type, kind from public.media_assets where id = any($1) order by mime_type", [[mp3.media_id, m4a.media_id, vid.media_id]])).rows;
    expect(kinds).toEqual([
      { mime_type: "audio/mp4", kind: "audio" },
      { mime_type: "audio/mpeg", kind: "audio" },
      { mime_type: "video/mp4", kind: "video" },
    ]);
    const bucket = (await pool.query("select allowed_mime_types from storage.buckets where id = 'media'")).rows[0].allowed_mime_types as string[];
    expect(bucket).toEqual(expect.arrayContaining(["audio/mpeg", "audio/mp4", "video/mp4", "image/jpeg"]));
  });

  it("outros tipos de áudio continuam recusados", async () => {
    await expectPgError(begin(owner, ws, "audio/wav", "x.wav"), ["22023"]);
    await expectPgError(begin(owner, ws, "audio/ogg", "x.ogg"), ["22023"]);
  });

  it("Studio: áudio serve como música, nunca como clipe; áudio de outro workspace é recusado", async () => {
    const vid = (await upload(owner, ws, "video/mp4", "clip.mp4")).media_id;
    const mp3 = (await upload(owner, ws, "audio/mpeg", "musica.mp3")).media_id;
    const id = await newProject(owner, ws, cfg([vid], mp3));
    expect((await pool.query("select config->'music'->>'mediaId' as m from public.studio_projects where id = $1", [id])).rows[0].m).toBe(mp3);
    await expectPgError(newProject(owner, ws, cfg([mp3], null)), DENIED);
    const alheio = (await upload(outsider, ws2, "audio/mpeg", "alheio.mp3")).media_id;
    await expectPgError(newProject(owner, ws, cfg([vid], alheio)), DENIED);
    // imagem não serve como música
    const img = (await upload(owner, ws, "image/jpeg", "foto.jpg")).media_id;
    await expectPgError(newProject(owner, ws, cfg([vid], img)), DENIED);
  });

  it("áudio nunca entra em campanha nem em publicação", async () => {
    const mp3 = (await upload(owner, ws, "audio/mpeg", "pub.mp3")).media_id;
    const vid = (await upload(owner, ws, "video/mp4", "pub.mp4")).media_id;
    const campaign = await asUser(
      owner,
      async (db) =>
        (
          await db.query<{ id: string }>(
            `insert into public.campaigns (workspace_id, name, timezone, weekdays, times, start_date, created_by)
             values ($1, 'Camp', 'America/Sao_Paulo', '{1,2,3,4,5,6,7}', '{09:00}', current_date, $2) returning id`,
            [ws, owner],
          )
        ).rows[0]!.id,
      { commit: true },
    );
    const add = (m: string) =>
      asUser(owner, (db) => db.query("insert into public.campaign_media (campaign_id, workspace_id, media_asset_id, position) values ($1,$2,$3,0)", [campaign, ws, m]), { commit: true });
    await expectPgError(add(mp3), ["22023"]);
    await add(vid); // vídeo continua normal
    // nem por caminho administrativo
    await expectPgError(
      pool.query("update public.campaign_media set media_asset_id = $2 where campaign_id = $1", [campaign, mp3]),
      ["22023"],
    );
  });
});
