-- Arquivos só de áudio (MP3 e M4A) na Biblioteca, para usar como MÚSICA no Editor de vídeo.
-- Migration 28. Entrega separada (não aplicada em produção sem autorização explícita).
--
-- O que muda:
--   - media_assets aceita audio/mpeg (MP3) e audio/mp4 (M4A); a coluna gerada `kind` passa a ter 'audio';
--   - o bucket `media` aceita os dois tipos;
--   - begin_media_upload mapeia as extensões .mp3 e .m4a;
--   - Studio: CLIPES continuam só vídeo; a MÚSICA pode ser vídeo ou áudio;
--   - publicação: um áudio NUNCA entra numa campanha ou publicação (barreira no banco, além da interface).
-- Nada é apagado; nenhum dado existente muda de valor (`kind` de vídeos e imagens fica igual).
-- Rollback: docs/rollback/20261204000028_down.sql (só funciona se não houver áudios na Biblioteca).

-- 1 ---------------------------------------------------------------------------
alter table public.media_assets drop constraint if exists media_assets_mime_type_check;
alter table public.media_assets add constraint media_assets_mime_type_check
  check (mime_type in ('video/mp4', 'video/quicktime', 'image/jpeg', 'audio/mpeg', 'audio/mp4'));
-- Coluna gerada: recriada com a nova expressão (nenhum índice, view ou política depende dela; o banco de
-- testes é PG 16, sem ALTER ... SET EXPRESSION). Reescreve a tabela: vídeos e imagens mantêm o mesmo valor.
alter table public.media_assets drop column kind;
alter table public.media_assets
  add column kind text generated always as
    (case when mime_type like 'image/%' then 'image' when mime_type like 'audio/%' then 'audio' else 'video' end) stored;

update storage.buckets
   set allowed_mime_types = array['video/mp4', 'video/quicktime', 'image/jpeg', 'image/png', 'image/webp', 'audio/mpeg', 'audio/mp4']
 where id = 'media';

-- 2 ---------------------------------------------------------------------------
-- Igual à versão da migration 11, com .mp3 e .m4a.
create or replace function public.begin_media_upload(p_workspace uuid, p_files jsonb)
returns table (media_id uuid, storage_path text, original_filename text)
language plpgsql security definer set search_path = '' as $$
declare
  f jsonb;
  v_id uuid;
  v_path text;
  v_ext text;
  v_mime text;
  v_size bigint;
  v_name text;
  v_max bigint;
begin
  if not app.has_role(p_workspace, 'editor') then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) = 0 or jsonb_array_length(p_files) > 200 then
    raise exception 'between 1 and 200 files per call' using errcode = '22023';
  end if;
  v_max := app.max_upload_bytes(p_workspace);

  for f in select * from jsonb_array_elements(p_files) loop
    v_mime := f ->> 'mime';
    v_size := (f ->> 'size')::bigint;
    v_name := left(trim(coalesce(f ->> 'name', '')), 255);
    v_ext := case v_mime when 'video/mp4' then 'mp4' when 'video/quicktime' then 'mov' when 'image/jpeg' then 'jpg'
                         when 'audio/mpeg' then 'mp3' when 'audio/mp4' then 'm4a' end;
    if v_ext is null then
      raise exception 'unsupported mime type: %', v_mime using errcode = '22023';
    end if;
    if v_size is null or v_size <= 0 or v_size > v_max then
      raise exception 'file size out of range: %', v_name using errcode = '22023';
    end if;
    if v_name = '' then
      raise exception 'file name required' using errcode = '22023';
    end if;

    v_id := gen_random_uuid();
    v_path := p_workspace::text || '/' || v_id::text || '/original.' || v_ext;
    insert into public.media_assets (id, workspace_id, uploaded_by, name, original_filename, storage_path, mime_type, size_bytes, sha256)
    values (v_id, p_workspace, (select auth.uid()),
            left(regexp_replace(v_name, '\.[A-Za-z0-9]{1,5}$', ''), 200),
            v_name, v_path, v_mime, v_size, lower(f ->> 'sha256'));

    media_id := v_id; storage_path := v_path; original_filename := v_name;
    return next;
  end loop;
end $$;
revoke all on function public.begin_media_upload(uuid, jsonb) from public, anon;
grant execute on function public.begin_media_upload(uuid, jsonb) to authenticated;

-- 3 ---------------------------------------------------------------------------
-- Studio: igual à migration 27, mas a música pode ser vídeo OU áudio; clipes continuam só vídeo.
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

-- 4 ---------------------------------------------------------------------------
-- Áudio não é publicável: nunca entra em campanha nem em publicação (gatilho NOVO; os existentes ficam iguais).
create or replace function app.forbid_audio_publication()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.media_asset_id is not null and exists (
      select 1 from public.media_assets m where m.id = new.media_asset_id and m.kind = 'audio') then
    raise exception 'audio files cannot be published' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger campaign_media_no_audio before insert or update of media_asset_id on public.campaign_media
  for each row execute function app.forbid_audio_publication();
create trigger publication_jobs_no_audio before insert or update of media_asset_id on public.publication_jobs
  for each row execute function app.forbid_audio_publication();
