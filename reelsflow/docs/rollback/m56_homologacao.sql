-- Reversão da mig 56 (storage_r2) — SÓ homologação/local. Recusa se algum workspace não estiver em 'supabase'
-- (antes, reverta cada workspace com a ferramenta de cópia: s3 → reverting → supabase).
-- Guarda recibos e o registro de cópia em app.*_m56_backup antes de remover.
begin;
do $$
begin
  if exists (select 1 from public.workspaces where storage_backend <> 'supabase') then
    raise exception 'há workspaces fora do Supabase: reverta-os antes';
  end if;
  if (select driver from app.storage_settings) <> 'supabase' then
    raise exception 'app.storage_settings.driver precisa ser supabase';
  end if;
end $$;
create table if not exists app.storage_object_receipts_m56_backup as select * from app.storage_object_receipts;
create table if not exists app.storage_migration_log_m56_backup as select * from app.storage_migration_log;
create table if not exists app.release_gates_m56_backup as select * from app.release_gates;
revoke all on app.storage_object_receipts_m56_backup, app.storage_migration_log_m56_backup, app.release_gates_m56_backup
  from public, anon, authenticated, service_role;

create or replace function public.complete_media_upload(p_media uuid)
returns public.media_status
language plpgsql security definer set search_path = '' as $$
declare
  m public.media_assets;
  obj_size bigint;
begin
  select * into m from public.media_assets where id = p_media for update;
  if m.id is null or not app.has_role(m.workspace_id, 'editor') then
    raise exception 'not found' using errcode = '42501';
  end if;
  if m.status <> 'uploading' then
    return m.status;  -- idempotente
  end if;

  select (o.metadata ->> 'size')::bigint into obj_size
    from storage.objects o where o.bucket_id = 'media' and o.name = m.storage_path;
  if obj_size is null then
    raise exception 'object not found in storage' using errcode = 'P0002';
  end if;
  if obj_size <> m.size_bytes then
    update public.media_assets set status = 'failed', failure_reason = 'size_mismatch', upload_expires_at = null where id = m.id;
    insert into public.media_jobs (workspace_id, media_asset_id, kind, payload)
      values (m.workspace_id, m.id, 'purge', jsonb_build_object('paths', jsonb_build_array(m.storage_path), 'keep_row', true));
    return 'failed';
  end if;

  update public.media_assets set status = 'uploaded', upload_expires_at = null where id = m.id;
  insert into public.media_jobs (workspace_id, media_asset_id, kind) values (m.workspace_id, m.id, 'probe')
    on conflict do nothing;

  insert into public.usage_records (workspace_id, metric, quantity, period_start)
  values (m.workspace_id, 'uploads', 1, date_trunc('month', now())::date),
         (m.workspace_id, 'storage_bytes', m.size_bytes, date_trunc('month', now())::date)
  on conflict (workspace_id, metric, period_start)
  do update set quantity = public.usage_records.quantity + excluded.quantity, updated_at = now();

  return 'uploaded';
end $$;

create or replace function public.cancel_media_upload(p_media uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  m public.media_assets;
begin
  select * into m from public.media_assets where id = p_media for update;
  if m.id is null or not app.has_role(m.workspace_id, 'editor') then
    raise exception 'not found' using errcode = '42501';
  end if;
  if m.status <> 'uploading' then
    raise exception 'upload already completed' using errcode = 'P0001';
  end if;
  -- Se o objeto chegou a ser gravado, o worker o remove.
  if exists (select 1 from storage.objects o where o.bucket_id = 'media' and o.name = m.storage_path) then
    insert into public.media_jobs (workspace_id, kind, payload)
      values (m.workspace_id, 'purge', jsonb_build_object('paths', jsonb_build_array(m.storage_path)));
  end if;
  delete from public.media_assets where id = m.id;
end $$;

create or replace function app.enforce_infra_storage()
returns trigger language plpgsql security definer set search_path = '' as $$
declare s app.infra_settings;
begin
  select * into s from app.infra_settings;
  if app.workspace_media_bytes(new.workspace_id) + new.size_bytes > s.workspace_storage_bytes then
    perform app.limit_error('infra_storage_workspace');
  end if;
  if app.media_bucket_bytes() + new.size_bytes > s.global_storage_bytes then
    perform app.limit_error('infra_storage_global');
  end if;
  return new;
end $$;

drop function public.storage_expected_objects(uuid);
drop function public.storage_log_copy(uuid, text, text, bigint, text, text, text);
drop function public.storage_put_target(text);
drop function public.storage_record_object(text, bigint, text);
drop function public.storage_set_backend(uuid, text, text);
drop function app.storage_write_backend(uuid);
drop trigger workspaces_storage_backend on public.workspaces;
drop function app.storage_new_workspace_backend();
alter table public.workspaces drop column storage_backend;
drop table app.storage_migration_log;
drop table app.storage_object_receipts;
drop table app.release_gates;
drop table app.storage_settings;
commit;
