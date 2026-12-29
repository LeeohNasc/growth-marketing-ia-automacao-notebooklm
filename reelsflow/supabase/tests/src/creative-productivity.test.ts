import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { foldText } from "@reelsflow/domain";
import { DENIED, addMember, asUser, createUser, createWorkspaceAs, expectPgError, pool, uniqueEmail } from "./helpers";

afterAll(async () => {
  await pool.end();
});

describe("Creative Productivity V5.0 — kits de marca, tags e busca (banco)", () => {
  let owner: string, editor: string, viewer: string, outsider: string;
  let ws: string, ws2: string;
  let video: string, image: string, video2: string, otherImage: string;

  const upload = async (u: string, w: string, mime: string, name: string) => {
    const m = (
      await asUser(u, (db) => db.query("select * from public.begin_media_upload($1, $2::jsonb)", [w, JSON.stringify([{ name, size: 4321, mime, sha256: "f".repeat(64) }])]), { commit: true })
    ).rows[0] as { media_id: string; storage_path: string };
    await pool.query("insert into storage.objects (bucket_id, name, owner, metadata) values ('media', $1, $2, jsonb_build_object('size', 4321))", [m.storage_path, u]);
    await asUser(u, (db) => db.query("select public.complete_media_upload($1)", [m.media_id]), { commit: true });
    return m.media_id;
  };

  beforeAll(async () => {
    owner = await createUser({ email: uniqueEmail("cp-o") });
    editor = await createUser({ email: uniqueEmail("cp-e") });
    viewer = await createUser({ email: uniqueEmail("cp-v") });
    outsider = await createUser({ email: uniqueEmail("cp-x") });
    ws = (await createWorkspaceAs(owner, "Marca")).id;
    ws2 = (await createWorkspaceAs(outsider, "Outra marca")).id;
    for (const w of [ws, ws2]) await pool.query("insert into public.subscriptions (workspace_id, plan) values ($1, 'agency') on conflict (workspace_id) do update set plan = 'agency'", [w]);
    await addMember(ws, editor, "editor");
    await addMember(ws, viewer, "viewer");
    video = await upload(owner, ws, "video/mp4", "Promoção de Verão.mp4");
    video2 = await upload(owner, ws, "video/mp4", "bastidores.mp4");
    image = await upload(owner, ws, "image/jpeg", "logo.jpg");
    otherImage = await upload(outsider, ws2, "image/jpeg", "logo-outra.jpg");
  });

  const insertKit = (u: string, w: string, config: object, name = "Kit", commit = false) =>
    asUser(u, (db) => db.query("insert into public.brand_kits (workspace_id, name, config, created_by) values ($1, $2, $3::jsonb, $4) returning id", [w, name, JSON.stringify(config), u]), { commit });

  it("kit: editor cria/edita/exclui; leitor só lê; outro workspace não vê nem altera", async () => {
    const id = (await insertKit(editor, ws, { version: 1, logoMediaId: image }, "Principal", true)).rows[0].id as string;
    expect((await asUser(viewer, (db) => db.query("select id from public.brand_kits where id = $1", [id]))).rowCount).toBe(1);
    await expectPgError(insertKit(viewer, ws, {}), DENIED);
    expect((await asUser(viewer, (db) => db.query("update public.brand_kits set name = 'x' where id = $1", [id]))).rowCount).toBe(0);
    expect((await asUser(outsider, (db) => db.query("select id from public.brand_kits where id = $1", [id]))).rowCount).toBe(0);
    expect((await asUser(outsider, (db) => db.query("update public.brand_kits set name = 'x' where id = $1", [id]))).rowCount).toBe(0);
    expect((await asUser(outsider, (db) => db.query("delete from public.brand_kits where id = $1", [id]))).rowCount).toBe(0);
    await expectPgError(insertKit(outsider, ws, {}), DENIED);
    expect((await asUser(editor, (db) => db.query("update public.brand_kits set name = 'Renomeado' where id = $1", [id]))).rowCount).toBe(1);
    // trocar de workspace: coluna sem permissão de escrita
    await expectPgError(asUser(owner, (db) => db.query("update public.brand_kits set workspace_id = $2 where id = $1", [id, ws2])), DENIED);
    expect((await asUser(editor, (db) => db.query("delete from public.brand_kits where id = $1", [id]))).rowCount).toBe(1);
  });

  it("kit: logotipo só imagem do mesmo workspace, fora da lixeira", async () => {
    await expectPgError(insertKit(owner, ws, { logoMediaId: otherImage }), DENIED);
    await expectPgError(insertKit(owner, ws, { logoMediaId: video }), DENIED);
    await expectPgError(insertKit(owner, ws, { logoMediaId: "nao-uuid" }), DENIED);
    await expectPgError(insertKit(owner, ws, { logoMediaId: "00000000-0000-0000-0000-000000000000" }), DENIED);
    expect((await insertKit(owner, ws, { logoMediaId: null })).rowCount).toBe(1);
  });

  it("kit: limite de tamanho e de quantidade (20 por workspace)", async () => {
    await pool.query("delete from public.brand_kits where workspace_id = $1", [ws]);
    await expectPgError(insertKit(owner, ws, { pad: "x".repeat(17000) }), "23514");
    await expectPgError(insertKit(owner, ws, {}, " "), "23514");
    await asUser(
      owner,
      async (db) => {
        for (let i = 0; i < 20; i++) await db.query("insert into public.brand_kits (workspace_id, name, created_by) values ($1, $2, $3)", [ws, `K${i}`, owner]);
        await expect(db.query("insert into public.brand_kits (workspace_id, name, created_by) values ($1, 'K21', $2)", [ws, owner])).rejects.toMatchObject({ code: "P0001" });
      },
      { commit: false },
    );
  });

  const newTag = (u: string, w: string, name: string) =>
    asUser(u, (db) => db.query("insert into public.media_tags (workspace_id, name, created_by) values ($1, $2, $3) returning id", [w, name, u]), { commit: true }).then((r) => r.rows[0].id as string);
  const tag = (u: string, w: string, t: string, m: string) =>
    asUser(u, (db) => db.query("insert into public.media_tag_items (tag_id, media_asset_id, workspace_id) values ($1, $2, $3)", [t, m, w]), { commit: true });

  it("tags: sem duplicata por grafia; editor aplica e remove; leitor e outro workspace não", async () => {
    const promo = await newTag(editor, ws, "Promoção");
    await expectPgError(newTag(editor, ws, "promocao"), "23505");
    await expectPgError(newTag(viewer, ws, "Leitor"), DENIED);
    await expectPgError(newTag(outsider, ws, "Intruso"), DENIED);
    await expectPgError(tag(viewer, ws, promo, video), DENIED);
    await expectPgError(tag(outsider, ws, promo, video), DENIED);
    await tag(editor, ws, promo, video);
    const row = (await pool.query("select tag_ids, tag_names, search_text from public.media_assets where id = $1", [video])).rows[0];
    expect(row.tag_ids).toEqual([promo]);
    expect(row.tag_names).toBe("Promoção");
    const base = (await pool.query("select name, original_filename from public.media_assets where id = $1", [video])).rows[0];
    expect(row.search_text).toBe(foldText(`${base.name} ${base.original_filename}  Promoção`));
    // o outro workspace não enxerga a tag nem o vínculo
    expect((await asUser(outsider, (db) => db.query("select 1 from public.media_tags where id = $1", [promo]))).rowCount).toBe(0);
    expect((await asUser(outsider, (db) => db.query("select 1 from public.media_tag_items where tag_id = $1", [promo]))).rowCount).toBe(0);
    // remoção pelo editor recalcula
    await asUser(editor, (db) => db.query("delete from public.media_tag_items where tag_id = $1 and media_asset_id = $2", [promo, video]), { commit: true });
    expect((await pool.query("select tag_ids, tag_names from public.media_assets where id = $1", [video])).rows[0]).toEqual({ tag_ids: [], tag_names: "" });
  });

  it("tags: não liga tag de um workspace a vídeo de outro (nem forjando o workspace_id)", async () => {
    const mine = await newTag(owner, ws, "Minha");
    const theirs = await newTag(outsider, ws2, "Deles");
    await expectPgError(tag(owner, ws, mine, otherImage), DENIED);
    await expectPgError(tag(outsider, ws2, theirs, video), DENIED);
    await expectPgError(tag(owner, ws, theirs, video), DENIED);
  });

  it("tags: colunas desnormalizadas não são graváveis pelo usuário; renomear e excluir propagam", async () => {
    await expectPgError(asUser(owner, (db) => db.query("update public.media_assets set tag_ids = '{}' where id = $1", [video])), DENIED);
    await expectPgError(asUser(owner, (db) => db.query("update public.media_assets set tag_names = 'x' where id = $1", [video])), DENIED);
    const a = await newTag(owner, ws, "Campanha");
    const b = await newTag(owner, ws, "Ação");
    await tag(owner, ws, a, video2);
    await tag(owner, ws, b, video2);
    expect((await pool.query("select tag_names from public.media_assets where id = $1", [video2])).rows[0].tag_names).toBe("Ação Campanha");
    await asUser(owner, (db) => db.query("update public.media_tags set name = 'Lançamento' where id = $1", [a]), { commit: true });
    expect((await pool.query("select tag_names from public.media_assets where id = $1", [video2])).rows[0].tag_names).toBe("Ação Lançamento");
    await asUser(owner, (db) => db.query("delete from public.media_tags where id = $1", [b]), { commit: true });
    const r = (await pool.query("select tag_ids, tag_names from public.media_assets where id = $1", [video2])).rows[0];
    expect(r).toEqual({ tag_ids: [a], tag_names: "Lançamento" });
  });

  it("busca: sem acento e sem caixa, por nome, nome original, legenda padrão e tag; filtro por várias tags (E)", async () => {
    await asUser(owner, (db) => db.query("update public.media_assets set default_caption = 'Coleção de inverno' where id = $1", [video2]), { commit: true });
    const q = (text: string) =>
      asUser(viewer, (db) => db.query("select id from public.media_assets where workspace_id = $1 and search_text like $2 order by created_at", [ws, `%${foldText(text)}%`])).then((r) => r.rows.map((x) => x.id));
    expect(await q("promocao")).toEqual([video]);
    expect(await q("VERÃO")).toEqual([video]);
    expect(await q("colecao")).toEqual([video2]);
    expect(await q("lancamento")).toEqual([video2]);
    expect(await q("bastidores.mp4")).toEqual([video2]);
    const x = await newTag(owner, ws, "Reels");
    await tag(owner, ws, x, video2);
    const lanc = (await pool.query("select id from public.media_tags where workspace_id = $1 and name = 'Lançamento'", [ws])).rows[0].id;
    const both = await asUser(viewer, (db) => db.query("select id from public.media_assets where workspace_id = $1 and tag_ids @> $2::uuid[]", [ws, [lanc, x]]));
    expect(both.rows.map((r) => r.id)).toEqual([video2]);
    // o outro workspace não acha nada do primeiro, nem pela busca
    const other = await asUser(outsider, (db) => db.query("select id from public.media_assets where search_text like '%promocao%'"));
    expect(other.rowCount).toBe(0);
  });

  it("limite de 30 tags por vídeo", async () => {
    await asUser(
      owner,
      async (db) => {
        for (let i = 0; i < 30; i++) {
          const t = (await db.query("insert into public.media_tags (workspace_id, name, created_by) values ($1, $2, $3) returning id", [ws, `L${i}`, owner])).rows[0].id;
          await db.query("insert into public.media_tag_items (tag_id, media_asset_id, workspace_id) values ($1, $2, $3)", [t, image, ws]);
        }
        const t = (await db.query("insert into public.media_tags (workspace_id, name, created_by) values ($1, 'L31', $2) returning id", [ws, owner])).rows[0].id;
        await expect(db.query("insert into public.media_tag_items (tag_id, media_asset_id, workspace_id) values ($1, $2, $3)", [t, image, ws])).rejects.toMatchObject({ code: "P0001" });
      },
      { commit: false },
    );
  });

  it("app.fold_text = foldText do domínio (mesma tabela de acentos)", async () => {
    const s = "ÁÀÂÃÄÅáàâãäå ÉÈÊËéèêë ÍÌÎÏíìîï ÓÒÔÕÖóòôõö ÚÙÛÜúùûü Çç Ññ Ýýÿ — Ação/Coração 2027!";
    const r = (await pool.query("select app.fold_text($1) as f", [s])).rows[0].f;
    expect(r).toBe(foldText(s));
  });
});
