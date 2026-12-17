-- Rollback da migration 47: restaura as funções das migrations 27 (ids de mídia) e 28 (guarda do projeto).
-- Projetos salvos com overlays/watermark continuam legíveis; as mídias dessas chaves deixam de ser validadas pelo banco.

create or replace function app.studio_config_media_ids(p_config jsonb)
returns uuid[] language plpgsql immutable set search_path = '' as $$
declare v_raw text[]; v_out uuid[] := '{}'; v_t text;
begin
  select coalesce(array_agg(distinct x), '{}') into v_raw from (
    select c->>'mediaId' as x
      from jsonb_array_elements(case when jsonb_typeof(p_config->'clips') = 'array' then p_config->'clips' else '[]'::jsonb end) c
    union
    select p_config->'music'->>'mediaId' where jsonb_typeof(p_config->'music') = 'object'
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
declare v_ids uuid[]; v_clip_ids uuid[]; v_music uuid; v_ok int;
begin
  if jsonb_typeof(new.config->'clips') is distinct from 'array' then
    raise exception 'config.clips must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(new.config->'clips') > 60 then
    raise exception 'too many clips' using errcode = '22023';
  end if;
  if tg_op = 'INSERT' or new.config is distinct from old.config then
    v_ids := app.studio_config_media_ids(new.config);  -- valida o formato de todos os IDs
    v_clip_ids := app.studio_config_media_ids(jsonb_build_object('clips', new.config->'clips'));
    select count(*) into v_ok from public.media_assets m
     where m.id = any (v_clip_ids) and m.workspace_id = new.workspace_id and m.kind = 'video' and m.deleted_at is null;
    if v_ok <> coalesce(array_length(v_clip_ids, 1), 0) then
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
