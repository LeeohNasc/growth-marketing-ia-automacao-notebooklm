-- Reverte a migration 49 (Long Video Engine). Importações 'paused' viram falha antes de restaurar o check antigo.
update public.media_imports set status = 'failed', error_code = 'interrupted', finished_at = now() where status = 'paused';
drop function if exists public.claim_media_import(uuid, int);
drop function if exists public.save_media_import(uuid, uuid, jsonb, bigint, bigint, boolean, int);
drop function if exists public.finish_media_import_hash(uuid, uuid, uuid, text);
drop index if exists public.media_imports_active_url;
alter table public.media_imports drop constraint media_imports_status_check;
alter table public.media_imports add constraint media_imports_status_check
  check (status in ('queued', 'downloading', 'saving', 'done', 'failed', 'cancelled'));
create unique index media_imports_active_url on public.media_imports (workspace_id, url_sha)
  where status in ('queued', 'downloading', 'saving');
alter table public.media_imports drop column engine, drop column lease_token, drop column lease_until;
grant select on public.media_imports to authenticated;

-- versões da migration 48
create or replace function app.expire_stale_media_imports(p_workspace uuid)
returns void language sql security definer set search_path = '' as $$
  update public.media_imports set status = 'failed', error_code = 'interrupted', finished_at = now(), updated_at = now()
   where workspace_id = p_workspace and status in ('queued', 'downloading', 'saving') and updated_at < now() - interval '3 minutes';
$$;

create or replace function public.begin_media_import(p_workspace uuid, p_source text, p_url text)
returns public.media_imports
language plpgsql security definer set search_path = '' as $$
declare
  v_sha text := encode(extensions.digest(convert_to(coalesce(p_url, ''), 'UTF8'), 'sha256'), 'hex');
  r public.media_imports;
begin
  if not app.has_role(p_workspace, 'editor') then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if p_source not in ('direct', 'gdrive', 'dropbox') or p_url is null or p_url !~ '^https://' or char_length(p_url) > 2048 then
    raise exception 'invalid import' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('media_import:' || p_workspace::text, 0));
  perform app.expire_stale_media_imports(p_workspace);

  -- mesmo link: em andamento → o mesmo pedido; concluído com o vídeo ainda na Biblioteca → reaproveita
  select * into r from public.media_imports
   where workspace_id = p_workspace and url_sha = v_sha
     and (status in ('queued', 'downloading', 'saving')
          or (status = 'done' and exists (select 1 from public.media_assets m where m.id = media_asset_id and m.deleted_at is null)))
   order by created_at desc limit 1;
  if r.id is not null then
    return r;
  end if;

  if (select count(*) from public.media_imports where workspace_id = p_workspace and status in ('queued', 'downloading', 'saving')) >= 2 then
    raise exception 'too many active imports' using errcode = 'P0001', hint = 'busy';
  end if;
  if (select count(*) from public.media_imports where workspace_id = p_workspace and created_at > now() - interval '1 day') >= 20 then
    raise exception 'daily import limit' using errcode = 'P0001', hint = 'daily_limit';
  end if;

  insert into public.media_imports (workspace_id, source, url, url_sha)
  values (p_workspace, p_source, p_url, v_sha) returning * into r;
  perform app.audit(p_workspace, 'media.import_started', 'media_import', r.id::text, jsonb_build_object('source', p_source));
  return r;
end $$;

create or replace function public.cancel_media_import(p_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  r public.media_imports;
begin
  select * into r from public.media_imports where id = p_id for update;
  if r.id is null or not app.has_role(r.workspace_id, 'editor') then
    raise exception 'not found' using errcode = '42501';
  end if;
  if r.status in ('done', 'failed', 'cancelled') then
    return r.status;
  end if;
  update public.media_imports set status = 'cancelled', finished_at = now(), updated_at = now() where id = p_id;
  return 'cancelled';
end $$;
