-- 50 · Importação por provedor externo (Apify) — aquisição do arquivo autorizado executada na conta do SaaS.
-- - provider_imports: uma execução do provedor por pedido; isolada por workspace (RLS), auditada, com custo.
-- - Consumo: teto mensal POR WORKSPACE (app.provider_workspace_budgets — fora dos planos comerciais) e teto
--   mensal GLOBAL (app.provider_settings). Ambos começam em 0 → nada roda até alguém aprovar um orçamento (falha fechada).
--   Execuções em andamento reservam o teto inteiro da execução (max_cost_usd) até o custo real ser conhecido.
-- - Escritas só pelo servidor do app: todas as funções de escrita exigem a chave do servidor (app.server_key_ok,
--   migration 44) — um usuário pela API do banco não cria execuções, não muda status nem declara custo.
-- - file_url (link do arquivo no provedor) não é legível pelo cliente (privilégio por coluna).
-- Rollback: docs/rollback/20261227000050_down.sql

create table app.provider_settings (
  id                 boolean primary key default true check (id),
  global_monthly_usd numeric(10, 4) not null default 0 check (global_monthly_usd >= 0),
  updated_at         timestamptz not null default now()
);
insert into app.provider_settings default values;
revoke all on app.provider_settings from public, anon, authenticated, service_role;

-- teto mensal por workspace, definido pelo administrador do SaaS (sem linha = 0 = bloqueado)
create table app.provider_workspace_budgets (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  monthly_usd  numeric(10, 4) not null check (monthly_usd >= 0),
  updated_at   timestamptz not null default now()
);
revoke all on app.provider_workspace_budgets from public, anon, authenticated, service_role;

create table public.provider_imports (
  id              uuid primary key default gen_random_uuid(),
  workspace_id    uuid not null references public.workspaces (id) on delete cascade,
  created_by      uuid not null default auth.uid(),
  provider        text not null default 'apify' check (provider in ('apify')),
  source          text not null check (source in ('youtube')),
  video_id        text not null check (video_id ~ '^[A-Za-z0-9_-]{11}$'),
  source_url      text not null check (source_url ~ '^https://' and char_length(source_url) <= 2048),
  status          text not null default 'starting'
                  check (status in ('starting', 'running', 'succeeded', 'importing', 'done', 'failed', 'cancelled')),
  run_id          text unique check (run_id ~ '^[A-Za-z0-9]{6,40}$'),
  max_cost_usd    numeric(10, 4) not null check (max_cost_usd > 0),
  cost_usd        numeric(10, 4) not null default 0 check (cost_usd >= 0),
  file_url        text check (file_url ~ '^https://' and char_length(file_url) <= 4096),
  media_import_id uuid references public.media_imports (id) on delete set null,
  media_asset_id  uuid references public.media_assets (id) on delete set null,
  error_code      text check (char_length(error_code) <= 60),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  finished_at     timestamptz
);
create index provider_imports_ws_created on public.provider_imports (workspace_id, created_at desc);
create unique index provider_imports_active_video on public.provider_imports (workspace_id, video_id)
  where status in ('starting', 'running', 'succeeded', 'importing');

alter table public.provider_imports enable row level security;
create policy provider_imports_select on public.provider_imports for select to authenticated
  using (app.has_role(workspace_id, 'viewer'));
revoke all on public.provider_imports from public, anon, authenticated;
grant select (id, workspace_id, created_by, provider, source, video_id, source_url, status, run_id, max_cost_usd, cost_usd,
              media_import_id, media_asset_id, error_code, created_at, updated_at, finished_at)
  on public.provider_imports to authenticated;

-- gasto do mês: custo real das concluídas + teto reservado das que ainda rodam
create function app.provider_spent(p_workspace uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case when status in ('starting', 'running') then greatest(max_cost_usd, cost_usd) else cost_usd end), 0)
    from public.provider_imports
   where (p_workspace is null or workspace_id = p_workspace) and created_at >= date_trunc('month', now());
$$;
revoke all on function app.provider_spent(uuid) from public, anon, authenticated, service_role;

create function app.expire_stale_provider_imports(p_workspace uuid) returns void
language sql security definer set search_path = '' as $$
  update public.provider_imports set status = 'failed', error_code = 'timeout', finished_at = now(), updated_at = now()
   where workspace_id = p_workspace
     and ((status = 'starting' and updated_at < now() - interval '15 minutes')
          or (status in ('running', 'succeeded', 'importing') and updated_at < now() - interval '3 hours'));
$$;
revoke all on function app.expire_stale_provider_imports(uuid) from public, anon, authenticated, service_role;

create function public.provider_import_begin(p_workspace uuid, p_source text, p_video_id text, p_url text, p_max_cost numeric, p_server_key text)
returns public.provider_imports language plpgsql security definer set search_path = '' as $$
declare
  r public.provider_imports;
  v_ws_cap numeric; v_global_cap numeric; v_allowed numeric;
begin
  if not app.server_key_ok(p_server_key) then raise exception 'server key required' using errcode = '42501'; end if;
  if not app.has_role(p_workspace, 'editor') then raise exception 'permission denied' using errcode = '42501'; end if;
  if p_source is distinct from 'youtube' or p_video_id !~ '^[A-Za-z0-9_-]{11}$' or p_url !~ '^https://' or char_length(p_url) > 2048
     or p_max_cost is null or p_max_cost <= 0 or p_max_cost > 100 then
    raise exception 'invalid provider import' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('provider_import:' || p_workspace::text, 0));
  perform app.expire_stale_provider_imports(p_workspace);

  -- mesmo vídeo em andamento → o mesmo pedido; concluído com o vídeo ainda na Biblioteca → reaproveita (sem custo)
  select * into r from public.provider_imports
   where workspace_id = p_workspace and video_id = p_video_id
     and (status in ('starting', 'running', 'succeeded', 'importing')
          or (status = 'done' and exists (select 1 from public.media_assets m where m.id = media_asset_id and m.deleted_at is null)))
   order by created_at desc limit 1;
  if r.id is not null then
    r.file_url := null;
    return r;
  end if;

  if (select count(*) from public.provider_imports where workspace_id = p_workspace and status in ('starting', 'running', 'succeeded', 'importing')) >= 2 then
    raise exception 'too many active provider imports' using errcode = 'P0001', hint = 'busy';
  end if;
  if (select count(*) from public.provider_imports where workspace_id = p_workspace and created_at > now() - interval '1 day') >= 10 then
    raise exception 'daily provider import limit' using errcode = 'P0001', hint = 'daily_limit';
  end if;

  v_ws_cap := coalesce((select b.monthly_usd from app.provider_workspace_budgets b where b.workspace_id = p_workspace), 0);
  select global_monthly_usd into v_global_cap from app.provider_settings;
  v_allowed := least(p_max_cost, v_ws_cap - app.provider_spent(p_workspace), coalesce(v_global_cap, 0) - app.provider_spent(null));
  if v_allowed < 0.01 then
    raise exception 'provider budget exhausted' using errcode = 'P0001', hint = 'budget';
  end if;

  insert into public.provider_imports (workspace_id, source, video_id, source_url, max_cost_usd)
  values (p_workspace, p_source, p_video_id, p_url, round(v_allowed, 4)) returning * into r;
  perform app.audit(p_workspace, 'provider.import_started', 'provider_import', r.id::text,
                    jsonb_build_object('provider', r.provider, 'video_id', p_video_id, 'max_cost_usd', r.max_cost_usd));
  return r;
end $$;

-- registra a execução criada no provedor (uma vez); só quem pediu
create function public.provider_import_set_run(p_id uuid, p_run_id text, p_server_key text)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.provider_imports;
begin
  if not app.server_key_ok(p_server_key) then raise exception 'server key required' using errcode = '42501'; end if;
  select * into r from public.provider_imports where id = p_id for update;
  if r.id is null or r.created_by is distinct from (select auth.uid()) then raise exception 'not found' using errcode = '42501'; end if;
  if p_run_id !~ '^[A-Za-z0-9]{6,40}$' then raise exception 'invalid run id' using errcode = '22023'; end if;
  if r.status <> 'starting' then return r.status; end if;
  if r.run_id is not null and r.run_id <> p_run_id then raise exception 'run already set' using errcode = '22023'; end if;
  update public.provider_imports set run_id = p_run_id, status = 'running', updated_at = now() where id = p_id;
  return 'running';
end $$;

-- estado do provedor (relido da API do provedor pelo servidor — webhook ou consulta); idempotente e monotônico.
-- Sucesso só com o vídeo certo: o id do vídeo devolvido pelo provedor tem de ser o do pedido.
-- Executável também sem sessão (webhook do provedor): a chave do servidor é a autorização.
create function public.provider_import_sync(p_run_id text, p_status text, p_cost numeric, p_file_url text, p_error text, p_video_id text, p_server_key text)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.provider_imports;
begin
  if not app.server_key_ok(p_server_key) then raise exception 'server key required' using errcode = '42501'; end if;
  if p_status not in ('running', 'succeeded', 'failed') or (p_cost is not null and (p_cost < 0 or p_cost > 1000))
     or (p_file_url is not null and (p_file_url !~ '^https://' or char_length(p_file_url) > 4096)) then
    raise exception 'invalid provider state' using errcode = '22023';
  end if;
  select * into r from public.provider_imports where run_id = p_run_id for update;
  if r.id is null then return 'unknown'; end if;
  -- custo real sempre registrado (inclusive depois de cancelado), nunca diminui
  update public.provider_imports set cost_usd = greatest(cost_usd, coalesce(p_cost, 0)), updated_at = now() where id = r.id;
  if r.status not in ('starting', 'running') then return r.status; end if;
  if p_status = 'succeeded' then
    if p_file_url is null then raise exception 'file url required' using errcode = '22023'; end if;
    if p_video_id is distinct from r.video_id then
      update public.provider_imports set status = 'failed', error_code = 'wrong_video', finished_at = now() where id = r.id;
      perform app.audit(r.workspace_id, 'provider.import_wrong_video', 'provider_import', r.id::text, jsonb_build_object('run_id', p_run_id, 'got', left(p_video_id, 40)));
      return 'failed';
    end if;
    update public.provider_imports set status = 'succeeded', file_url = p_file_url where id = r.id;
  elsif p_status = 'failed' then
    update public.provider_imports set status = 'failed', error_code = coalesce(left(p_error, 60), 'provider_failed'), finished_at = now() where id = r.id;
  end if;
  perform app.audit(r.workspace_id, 'provider.import_' || p_status, 'provider_import', r.id::text,
                    jsonb_build_object('run_id', p_run_id, 'cost_usd', p_cost, 'error', p_error));
  return p_status;
end $$;

-- link do arquivo (só para o servidor, em nome de quem pediu)
create function public.provider_import_file(p_id uuid, p_server_key text)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.provider_imports;
begin
  if not app.server_key_ok(p_server_key) then raise exception 'server key required' using errcode = '42501'; end if;
  select * into r from public.provider_imports where id = p_id;
  if r.id is null or r.created_by is distinct from (select auth.uid()) then raise exception 'not found' using errcode = '42501'; end if;
  return case when r.status = 'succeeded' then r.file_url end;
end $$;

-- liga a importação de mídia (Long Video Engine) que transfere o arquivo
create function public.provider_import_link(p_id uuid, p_media_import uuid, p_server_key text)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.provider_imports; mi public.media_imports;
begin
  if not app.server_key_ok(p_server_key) then raise exception 'server key required' using errcode = '42501'; end if;
  select * into r from public.provider_imports where id = p_id for update;
  if r.id is null or r.created_by is distinct from (select auth.uid()) then raise exception 'not found' using errcode = '42501'; end if;
  select * into mi from public.media_imports where id = p_media_import;
  if mi.id is null or mi.workspace_id <> r.workspace_id or mi.created_by <> r.created_by then
    raise exception 'media import not found' using errcode = '42501';
  end if;
  if r.status <> 'succeeded' then return r.status; end if;
  update public.provider_imports set status = 'importing', media_import_id = p_media_import, updated_at = now() where id = p_id;
  return 'importing';
end $$;

-- fecha quando a transferência terminou: a mídia vem da importação ligada (nunca informada pelo cliente)
create function public.provider_import_finish(p_id uuid, p_server_key text)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.provider_imports; mi public.media_imports;
begin
  if not app.server_key_ok(p_server_key) then raise exception 'server key required' using errcode = '42501'; end if;
  select * into r from public.provider_imports where id = p_id for update;
  if r.id is null or r.created_by is distinct from (select auth.uid()) then raise exception 'not found' using errcode = '42501'; end if;
  if r.status <> 'importing' then return r.status; end if;
  select * into mi from public.media_imports where id = r.media_import_id;
  if mi.status = 'done' and mi.media_asset_id is not null then
    update public.provider_imports set status = 'done', media_asset_id = mi.media_asset_id, file_url = null, finished_at = now(), updated_at = now() where id = p_id;
    perform app.audit(r.workspace_id, 'provider.import_done', 'provider_import', r.id::text, jsonb_build_object('media', mi.media_asset_id, 'cost_usd', r.cost_usd));
    return 'done';
  elsif mi.id is null or mi.status in ('failed', 'cancelled') then
    update public.provider_imports set status = 'failed', error_code = left('import_' || coalesce(mi.error_code, mi.status, 'lost'), 60),
           file_url = null, finished_at = now(), updated_at = now() where id = p_id;
    return 'failed';
  end if;
  return 'importing';
end $$;

-- cancelar (editor do workspace): devolve o run_id para o servidor abortar a execução no provedor
create function public.provider_import_cancel(p_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.provider_imports;
begin
  select * into r from public.provider_imports where id = p_id for update;
  if r.id is null or not app.has_role(r.workspace_id, 'editor') then raise exception 'not found' using errcode = '42501'; end if;
  if r.status in ('done', 'failed', 'cancelled') then return null; end if;
  update public.provider_imports set status = 'cancelled', file_url = null, finished_at = now(), updated_at = now() where id = p_id;
  if r.media_import_id is not null then perform public.cancel_media_import(r.media_import_id); end if;
  perform app.audit(r.workspace_id, 'provider.import_cancelled', 'provider_import', r.id::text, '{}'::jsonb);
  return coalesce(r.run_id, '');
end $$;

do $$
declare fn text;
begin
  foreach fn in array array[
    'public.provider_import_begin(uuid, text, text, text, numeric, text)',
    'public.provider_import_set_run(uuid, text, text)',
    'public.provider_import_sync(text, text, numeric, text, text, text, text)',
    'public.provider_import_file(uuid, text)',
    'public.provider_import_link(uuid, uuid, text)',
    'public.provider_import_finish(uuid, text)',
    'public.provider_import_cancel(uuid)'] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
  grant execute on function public.provider_import_sync(text, text, numeric, text, text, text, text) to anon;
end $$;
