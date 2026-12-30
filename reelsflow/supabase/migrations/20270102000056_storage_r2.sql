-- 56 · Armazenamento compatível com S3 (Cloudflare R2) POR WORKSPACE — PREPARADO, NÃO LIGADO.
-- Enquanto nenhum workspace sair de 'supabase' e app.storage_settings.driver = 'supabase', nada muda:
-- os envios continuam no Supabase Storage (TUS + políticas do storage.objects) e as funções abaixo
-- mantêm o comportamento anterior para objetos do Supabase.
--
-- Estados do workspace (workspaces.storage_backend):
--   supabase  → tudo no Supabase (padrão).
--   migrating → escritas novas no S3; leituras: S3 se o objeto existir, senão Supabase. A cópia roda.
--   s3        → todos os objetos copiados e verificados; leituras e escritas no S3. Os originais
--               do Supabase continuam lá (excluí-los exige autorização separada).
--   reverting → reversão: escritas no Supabase; leituras: Supabase, senão S3. A cópia de volta roda.
-- Transições permitidas (só service_role): supabase→migrating, migrating→s3, migrating→reverting,
-- s3→reverting, reverting→supabase. Rollback desta migration: docs/rollback/m56_homologacao.sql.

-- 1. Configuração global (driver dos workspaces NOVOS) e portões de liberação --------------------
create table app.storage_settings (
  id         boolean primary key default true check (id),
  driver     text not null default 'supabase' check (driver in ('supabase', 's3')),
  updated_at timestamptz not null default now()
);
insert into app.storage_settings default values;
revoke all on app.storage_settings from public, anon, authenticated, service_role;

create table app.release_gates (
  code        text primary key check (code ~ '^[a-z0-9_]{3,60}$'),
  passed_at   timestamptz,
  evidence    text not null check (length(evidence) between 10 and 2000),
  recorded_at timestamptz not null default now()
);
revoke all on app.release_gates from public, anon, authenticated, service_role;

-- 2. Estado por workspace ----------------------------------------------------------------------
alter table public.workspaces add column storage_backend text not null default 'supabase'
  check (storage_backend in ('supabase', 'migrating', 's3', 'reverting'));
-- leitura pelos membros (a RLS de workspaces já limita às linhas do usuário); sem escrita pelo cliente.

create function app.storage_new_workspace_backend() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.storage_backend := case when (select driver from app.storage_settings) = 's3' then 's3' else 'supabase' end;
  return new;
end $$;
revoke all on function app.storage_new_workspace_backend() from public, anon, authenticated, service_role;
create trigger workspaces_storage_backend before insert on public.workspaces
  for each row execute function app.storage_new_workspace_backend();

-- onde as escritas novas do workspace vão
create function app.storage_write_backend(ws uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when w.storage_backend in ('migrating', 's3') then 's3' else 'supabase' end
    from public.workspaces w where w.id = ws
$$;
revoke all on function app.storage_write_backend(uuid) from public, anon, authenticated, service_role;

create function public.storage_set_backend(p_workspace uuid, p_state text, p_note text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare cur text;
begin
  select storage_backend into cur from public.workspaces where id = p_workspace for update;
  if cur is null then raise exception 'workspace not found' using errcode = 'P0002'; end if;
  if cur = p_state then return cur; end if;
  if not ((cur, p_state) in (('supabase', 'migrating'), ('migrating', 's3'), ('migrating', 'reverting'),
                             ('s3', 'reverting'), ('reverting', 'supabase'))) then
    raise exception 'invalid storage transition % -> %', cur, p_state using errcode = '22023';
  end if;
  if p_state = 's3' and exists (
       select 1 from app.storage_migration_log l
        where l.workspace_id = p_workspace and l.direction = 'to_s3' and l.status = 'failed'
          and not exists (select 1 from app.storage_migration_log ok where ok.workspace_id = l.workspace_id
                           and ok.path = l.path and ok.direction = 'to_s3' and ok.status = 'verified' and ok.at > l.at)) then
    raise exception 'workspace has unverified copies' using errcode = '55000';
  end if;
  update public.workspaces set storage_backend = p_state where id = p_workspace;
  perform app.audit(p_workspace, 'storage.backend_changed', 'workspace', p_workspace::text,
                    jsonb_build_object('from', cur, 'to', p_state, 'note', p_note));
  return p_state;
end $$;
revoke all on function public.storage_set_backend(uuid, text, text) from public, anon, authenticated;
grant execute on function public.storage_set_backend(uuid, text, text) to service_role;

-- 3. Recibos de objetos gravados no S3 (o servidor confere o tamanho com HEAD antes de gravar) -----
create table app.storage_object_receipts (
  path         text primary key check (path ~ '^[0-9a-f-]{36}/'),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  size_bytes   bigint not null check (size_bytes >= 0),
  etag         text,
  created_at   timestamptz not null default now()
);
create index storage_object_receipts_ws_idx on app.storage_object_receipts (workspace_id);
revoke all on app.storage_object_receipts from public, anon, authenticated, service_role;

create function public.storage_record_object(p_path text, p_size bigint, p_etag text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare ws uuid := app.try_uuid(split_part(p_path, '/', 1));
begin
  if ws is null or p_path like '%..%' or not exists (select 1 from public.workspaces where id = ws) then
    raise exception 'invalid path' using errcode = '22023';
  end if;
  insert into app.storage_object_receipts (path, workspace_id, size_bytes, etag) values (p_path, ws, p_size, p_etag)
  on conflict (path) do update set size_bytes = excluded.size_bytes, etag = excluded.etag, created_at = now();
end $$;
revoke all on function public.storage_record_object(text, bigint, text) from public, anon, authenticated;
grant execute on function public.storage_record_object(text, bigint, text) to service_role;

-- 4. Autorização de escrita direta no S3 (o mesmo que as políticas de INSERT do storage.objects) ---
-- Retorna o destino se o usuário pode gravar `p_path` agora; nulo caso contrário.
create function public.storage_put_target(p_path text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  ws uuid := app.try_uuid(split_part(p_path, '/', 1));
  seg2 text := split_part(p_path, '/', 2);
  m public.media_assets;
begin
  if ws is null or p_path like '%..%' or p_path ~ '//' or not app.has_role(ws, 'editor') then return null; end if;
  -- original pré-registrado e ainda em envio
  select * into m from public.media_assets a where a.storage_path = p_path and a.workspace_id = ws and a.status = 'uploading';
  if m.id is not null then
    return jsonb_build_object('workspace_id', ws, 'backend', app.storage_write_backend(ws), 'kind', 'original',
                              'media_id', m.id, 'size_bytes', m.size_bytes, 'mime', m.mime_type);
  end if;
  -- miniatura de vídeo do workspace ainda sem miniatura
  if p_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/thumb\.jpg$' and exists (
       select 1 from public.media_assets a where a.id = app.try_uuid(seg2) and a.workspace_id = ws
          and a.deleted_at is null and a.thumbnail_path is null) then
    return jsonb_build_object('workspace_id', ws, 'backend', app.storage_write_backend(ws), 'kind', 'thumbnail',
                              'size_bytes', null, 'mime', 'image/jpeg');
  end if;
  -- arquivo de origem de um card editorial existente
  if p_path ~ '^[0-9a-f-]{36}/cards/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,80}$' and exists (
       select 1 from public.editorial_cards c where c.id = app.try_uuid(split_part(p_path, '/', 3)) and c.workspace_id = ws) then
    return jsonb_build_object('workspace_id', ws, 'backend', app.storage_write_backend(ws), 'kind', 'card_source',
                              'size_bytes', null, 'mime', null);
  end if;
  return null;
end $$;
revoke all on function public.storage_put_target(text) from public, anon;
grant execute on function public.storage_put_target(text) to authenticated;

-- 5. Conclusão/cancelamento: aceitam objeto no Supabase OU recibo do S3 ---------------------------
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
  if obj_size is null then  -- mig 56: objeto no S3, conferido pelo servidor (HEAD) e registrado
    select r.size_bytes into obj_size from app.storage_object_receipts r where r.path = m.storage_path;
  end if;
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
  -- Se o objeto chegou a ser gravado (Supabase, recibo do S3 ou workspace gravando no S3), o worker o remove.
  if exists (select 1 from storage.objects o where o.bucket_id = 'media' and o.name = m.storage_path)
     or exists (select 1 from app.storage_object_receipts r where r.path = m.storage_path)
     or app.storage_write_backend(m.workspace_id) = 's3' then
    insert into public.media_jobs (workspace_id, kind, payload)
      values (m.workspace_id, 'purge', jsonb_build_object('paths', jsonb_build_array(m.storage_path)));
  end if;
  delete from app.storage_object_receipts where path = m.storage_path;
  delete from public.media_assets where id = m.id;
end $$;

-- 6. Teto global da infraestrutura vale só para o que é gravado no Supabase ----------------------
create or replace function app.enforce_infra_storage()
returns trigger language plpgsql security definer set search_path = '' as $$
declare s app.infra_settings;
begin
  select * into s from app.infra_settings;
  if app.workspace_media_bytes(new.workspace_id) + new.size_bytes > s.workspace_storage_bytes then
    perform app.limit_error('infra_storage_workspace');
  end if;
  if coalesce(app.storage_write_backend(new.workspace_id), 'supabase') = 'supabase'
     and app.media_bucket_bytes() + new.size_bytes > s.global_storage_bytes then
    perform app.limit_error('infra_storage_global');
  end if;
  return new;
end $$;

-- 7. Registro da cópia (ferramenta de migração, service_role) -----------------------------------
create table app.storage_migration_log (
  id           bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  path         text not null,
  direction    text not null check (direction in ('to_s3', 'to_supabase')),
  size_bytes   bigint,
  sha256       text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  status       text not null check (status in ('verified', 'skipped', 'failed')),
  detail       text,
  at           timestamptz not null default now()
);
create index storage_migration_log_ws_idx on app.storage_migration_log (workspace_id, direction, at desc);
revoke all on app.storage_migration_log from public, anon, authenticated, service_role;

create function public.storage_log_copy(p_workspace uuid, p_path text, p_direction text, p_size bigint,
                                        p_sha256 text, p_status text, p_detail text default null)
returns void language sql security definer set search_path = '' as $$
  insert into app.storage_migration_log (workspace_id, path, direction, size_bytes, sha256, status, detail)
  values (p_workspace, p_path, p_direction, p_size, p_sha256, p_status, left(p_detail, 500))
$$;
revoke all on function public.storage_log_copy(uuid, text, text, bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.storage_log_copy(uuid, text, text, bigint, text, text, text) to service_role;

-- objetos esperados de um workspace (originais, miniaturas e fontes de cards) com sha256 quando houver
create function public.storage_expected_objects(p_workspace uuid)
returns table (path text, size_bytes bigint, sha256 text, kind text)
language sql stable security definer set search_path = '' as $$
  select a.storage_path, a.size_bytes, a.sha256, 'original' from public.media_assets a
   where a.workspace_id = p_workspace and a.status <> 'uploading'
  union all
  select a.thumbnail_path, null::bigint, null::text, 'thumbnail' from public.media_assets a
   where a.workspace_id = p_workspace and a.thumbnail_path is not null
$$;
revoke all on function public.storage_expected_objects(uuid) from public, anon, authenticated;
grant execute on function public.storage_expected_objects(uuid) to service_role;
