-- 51 · Tetos de armazenamento da INFRAESTRUTURA (Supabase Free: ~1 GB de Storage no projeto inteiro).
-- Os planos comerciais prometem de 10 GB a 1 TB por workspace; isso não cabe na infraestrutura atual.
-- Esta migration NÃO altera planos nem app.workspace_limits (o catálogo continua o mesmo): acrescenta um
-- segundo controle, independente do plano, com teto POR WORKSPACE e teto GLOBAL medido no bucket 'media'.
-- Nada é apagado: um workspace acima do teto continua com tudo, só não recebe arquivos novos até liberar espaço.
-- Ajuste sem nova migration: update app.infra_settings set workspace_storage_bytes = ..., global_storage_bytes = ...;
-- Rollback: docs/rollback/20261228000051_down.sql

create table app.infra_settings (
  id                      boolean primary key default true check (id),
  workspace_storage_bytes bigint not null default 209715200 check (workspace_storage_bytes > 0),  -- 200 MB
  global_storage_bytes    bigint not null default 943718400 check (global_storage_bytes > 0),     -- 900 MB
  updated_at              timestamptz not null default now()
);
insert into app.infra_settings default values;
revoke all on app.infra_settings from public, anon, authenticated, service_role;

-- uso real do bucket de mídia (inclui miniaturas e arquivos ainda não purgados)
create function app.media_bucket_bytes() returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum((o.metadata ->> 'size')::bigint), 0)::bigint from storage.objects o where o.bucket_id = 'media'
$$;
revoke all on function app.media_bucket_bytes() from public, anon, authenticated, service_role;

create function app.workspace_media_bytes(ws uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(a.size_bytes), 0)::bigint from public.media_assets a where a.workspace_id = ws and a.deleted_at is null
$$;
revoke all on function app.workspace_media_bytes(uuid) from public, anon, authenticated, service_role;

-- Nome escolhido para disparar DEPOIS de media_assets_enforce_limits (ordem alfabética): o limite do plano,
-- quando também estourado, é o erro mostrado.
create function app.enforce_infra_storage()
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
revoke all on function app.enforce_infra_storage() from public, anon, authenticated, service_role;
create trigger media_assets_enforce_limits_infra before insert on public.media_assets
  for each row execute function app.enforce_infra_storage();

-- capacidade real para quem é do workspace (Biblioteca/upload/Início); sem uso de outros clientes
create function public.storage_capacity(p_workspace uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s app.infra_settings; v_global bigint; v_plan bigint;
begin
  if not app.has_role(p_workspace, 'viewer') then raise exception 'permission denied' using errcode = '42501'; end if;
  select * into s from app.infra_settings;
  v_global := app.media_bucket_bytes();
  v_plan := (app.workspace_limits(p_workspace) ->> 'storage_bytes')::bigint;
  return jsonb_build_object(
    'used_bytes', app.workspace_media_bytes(p_workspace),
    'limit_bytes', least(coalesce(v_plan, s.workspace_storage_bytes), s.workspace_storage_bytes),
    'plan_limit_bytes', v_plan,
    'max_file_bytes', app.max_upload_bytes(p_workspace),
    'service_full', v_global >= s.global_storage_bytes,
    'service_free_bytes', greatest(s.global_storage_bytes - v_global, 0));
end $$;
revoke all on function public.storage_capacity(uuid) from public, anon;
grant execute on function public.storage_capacity(uuid) to authenticated;
