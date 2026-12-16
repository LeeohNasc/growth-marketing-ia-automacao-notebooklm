-- 47. Studio Pro: 2ª trilha de vídeo (config.overlays — PiP / tela dividida) e marca d'água (config.watermark).
-- ADITIVA no comportamento: projetos existentes continuam válidos (sem overlays/watermark nada muda).
-- * app.studio_config_media_ids passa a incluir overlays[].mediaId e watermark.mediaId (valida o formato UUID de todos).
-- * Guarda: clipes E sobreposições = vídeos ativos do MESMO workspace; marca d'água = imagem ativa do mesmo workspace;
--   no máximo 20 sobreposições. Música inalterada (vídeo ou áudio).
-- Rollback: docs/rollback/20261224000047_down.sql (restaura as funções das migrations 27/28).

create or replace function app.studio_config_media_ids(p_config jsonb)
returns uuid[] language plpgsql immutable set search_path = '' as $$
declare v_raw text[]; v_out uuid[] := '{}'; v_t text;
begin
  select coalesce(array_agg(distinct x), '{}') into v_raw from (
    select c->>'mediaId' as x
      from jsonb_array_elements(case when jsonb_typeof(p_config->'clips') = 'array' then p_config->'clips' else '[]'::jsonb end) c
    union
    select o->>'mediaId'
      from jsonb_array_elements(case when jsonb_typeof(p_config->'overlays') = 'array' then p_config->'overlays' else '[]'::jsonb end) o
    union
    select p_config->'music'->>'mediaId' where jsonb_typeof(p_config->'music') = 'object'
    union
    select p_config->'watermark'->>'mediaId' where jsonb_typeof(p_config->'watermark') = 'object'
  ) s where x is not null;
  foreach v_t in array v_raw loop
    if v_t !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'invalid media id in config' using errcode = '22023';
    end if;
    v_out := v_out || v_t::uuid;
  end loop;
  return v_out;
end $$;

create or replace function app.guard_studio_project()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[]; v_video_ids uuid[]; v_music uuid; v_wm uuid; v_ok int;
begin
  if jsonb_typeof(new.config->'clips') is distinct from 'array' then
    raise exception 'config.clips must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(new.config->'clips') > 60 then
    raise exception 'too many clips' using errcode = '22023';
  end if;
  if new.config ? 'overlays' and (jsonb_typeof(new.config->'overlays') is distinct from 'array'
                                  or jsonb_array_length(new.config->'overlays') > 20) then
    raise exception 'config.overlays must be an array of at most 20 items' using errcode = '22023';
  end if;
  if tg_op = 'INSERT' or new.config is distinct from old.config then
    v_ids := app.studio_config_media_ids(new.config);  -- valida o formato de todos os IDs
    v_video_ids := app.studio_config_media_ids(jsonb_build_object('clips', new.config->'clips', 'overlays', new.config->'overlays'));
    select count(*) into v_ok from public.media_assets m
     where m.id = any (v_video_ids) and m.workspace_id = new.workspace_id and m.kind = 'video' and m.deleted_at is null;
    if v_ok <> coalesce(array_length(v_video_ids, 1), 0) then
      raise exception 'source outside workspace or not a video' using errcode = '42501';
    end if;
    if jsonb_typeof(new.config->'music') = 'object' and new.config->'music'->>'mediaId' is not null then
      v_music := (new.config->'music'->>'mediaId')::uuid;
      if not exists (select 1 from public.media_assets m
                      where m.id = v_music and m.workspace_id = new.workspace_id
                        and m.kind in ('video', 'audio') and m.deleted_at is null) then
        raise exception 'music outside workspace or not audio/video' using errcode = '42501';
      end if;
    end if;
    if jsonb_typeof(new.config->'watermark') = 'object' and new.config->'watermark'->>'mediaId' is not null then
      v_wm := (new.config->'watermark'->>'mediaId')::uuid;
      if not exists (select 1 from public.media_assets m
                      where m.id = v_wm and m.workspace_id = new.workspace_id and m.kind = 'image' and m.deleted_at is null) then
        raise exception 'watermark outside workspace or not an image' using errcode = '42501';
      end if;
    end if;
  end if;
  if new.rendered_media_id is not null and not exists (
      select 1 from public.media_assets m where m.id = new.rendered_media_id and m.workspace_id = new.workspace_id) then
    raise exception 'render outside workspace' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    if new.workspace_id <> old.workspace_id then
      raise exception 'workspace is immutable' using errcode = '42501';
    end if;
    if old.render_status in ('processing', 'ready') and new.render_status = old.render_status
       and new.config is distinct from old.config then
      new.render_status := 'draft';
      new.render_error := null;
    end if;
  end if;
  return new;
end $$;
