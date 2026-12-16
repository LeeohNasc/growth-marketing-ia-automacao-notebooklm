-- 48 · Smart Import: importação de vídeos por link (URL direta, Google Drive, Dropbox).
-- Só registra o PEDIDO e o andamento. O arquivo entra pelo fluxo de sempre (begin_media_upload →
-- Storage → complete_media_upload → job 'probe' no worker), com a sessão do usuário, sem service_role.
-- Aditiva: nenhuma tabela ou função existente é alterada. Rollback: docs/rollback/20261225000048_down.sql

create table public.media_imports (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null references public.workspaces (id) on delete cascade,
  created_by     uuid not null default auth.uid(),
  source         text not null check (source in ('direct', 'gdrive', 'dropbox')),
  url            text not null check (char_length(url) between 9 and 2048),
  url_sha        text not null check (url_sha ~ '^[0-9a-f]{64}$'),
  status         text not null default 'queued'
                   check (status in ('queued', 'downloading', 'saving', 'done', 'failed', 'cancelled')),
  bytes_done     bigint not null default 0 check (bytes_done >= 0),
  bytes_total    bigint check (bytes_total is null or bytes_total >= 0),
  name           text check (name is null or char_length(name) <= 200),
  duration_s     numeric check (duration_s is null or duration_s >= 0),
  media_asset_id uuid references public.media_assets (id) on delete set null,
  duplicate      boolean not null default false,
  error_code     text check (error_code is null or error_code ~ '^[a-z_]{1,40}$'),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  finished_at    timestamptz
);
-- um mesmo link só pode estar em andamento uma vez por workspace
create unique index media_imports_active_url on public.media_imports (workspace_id, url_sha)
  where status in ('queued', 'downloading', 'saving');
create index media_imports_ws_created on public.media_imports (workspace_id, created_at desc);

alter table public.media_imports enable row level security;
revoke all on public.media_imports from anon, authenticated;
grant select on public.media_imports to authenticated;
create policy media_imports_select on public.media_imports for select to authenticated
  using (app.has_role(workspace_id, 'viewer'));

-- Importações paradas há mais de 3 min (função interrompida) viram falha; o envio 'uploading' que tenha ficado
-- para trás é limpo pelo worker (expireStaleUploads), como num envio interrompido pelo navegador.
create or replace function app.expire_stale_media_imports(p_workspace uuid)
returns void language sql security definer set search_path = '' as $$
  update public.media_imports set status = 'failed', error_code = 'interrupted', finished_at = now(), updated_at = now()
   where workspace_id = p_workspace and status in ('queued', 'downloading', 'saving') and updated_at < now() - interval '3 minutes';
$$;

-- Cria o pedido. Editor+; no máximo 2 em andamento e 20 por dia por workspace; link já importado → devolve o existente.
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

-- Andamento informado pelo servidor do app (sessão do mesmo usuário que criou o pedido).
-- Devolve o status atual: 'cancelled' faz o download parar. Estados finais não mudam mais.
create or replace function public.report_media_import(
  p_id uuid, p_status text, p_bytes_done bigint default null, p_bytes_total bigint default null,
  p_name text default null, p_duration_s numeric default null, p_media uuid default null,
  p_duplicate boolean default false, p_error text default null)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  r public.media_imports;
begin
  select * into r from public.media_imports where id = p_id for update;
  if r.id is null or r.created_by is distinct from (select auth.uid()) or not app.has_role(r.workspace_id, 'editor') then
    raise exception 'not found' using errcode = '42501';
  end if;
  if r.status in ('done', 'failed', 'cancelled') then
    return r.status;
  end if;
  if p_status not in ('downloading', 'saving', 'done', 'failed') then
    raise exception 'invalid status' using errcode = '22023';
  end if;
  if (p_status = 'done' and p_media is null) or (p_media is not null and not exists (
       select 1 from public.media_assets m where m.id = p_media and m.workspace_id = r.workspace_id and m.deleted_at is null)) then
    raise exception 'media outside workspace' using errcode = '42501';
  end if;
  update public.media_imports set
    status = p_status,
    bytes_done = coalesce(p_bytes_done, bytes_done),  -- negativo é barrado pelo check
    bytes_total = coalesce(p_bytes_total, bytes_total),
    name = coalesce(left(p_name, 200), name),
    duration_s = coalesce(p_duration_s, duration_s),
    media_asset_id = coalesce(p_media, media_asset_id),
    duplicate = case when p_status = 'done' then coalesce(p_duplicate, false) else duplicate end,
    error_code = case when p_status = 'failed' then coalesce(substring(p_error from '^[a-z_]{1,40}$'), 'failed') else null end,
    finished_at = case when p_status in ('done', 'failed') then now() else null end,
    updated_at = now()
  where id = p_id;
  return p_status;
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

revoke all on function app.expire_stale_media_imports(uuid) from public, anon, authenticated;
do $$
declare fn text;
begin
  foreach fn in array array[
    'public.begin_media_import(uuid, text, text)',
    'public.report_media_import(uuid, text, bigint, bigint, text, numeric, uuid, boolean, text)',
    'public.cancel_media_import(uuid)'] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end $$;
