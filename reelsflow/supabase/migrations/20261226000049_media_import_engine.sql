-- 49 · Long Video Engine: importação em partes, retomável e sem depender de uma única execução de função.
-- - engine (jsonb): estado de retomada (URL do envio TUS, mídia, tamanho, validador da origem, hash e leitura do MP4).
--   NÃO é visível para quem só lê o workspace (privilégio por coluna).
-- - lease: uma única execução por vez trabalha numa importação (idempotência entre a cadeia e retomadas do navegador).
-- - 'paused': interrompida com estado salvo; retoma do último byte confirmado no storage.
-- Rollback: docs/rollback/20261226000049_down.sql

alter table public.media_imports
  add column engine      jsonb,
  add column lease_token uuid,
  add column lease_until timestamptz;

alter table public.media_imports drop constraint media_imports_status_check;
alter table public.media_imports add constraint media_imports_status_check
  check (status in ('queued', 'downloading', 'paused', 'saving', 'done', 'failed', 'cancelled'));

drop index public.media_imports_active_url;
create unique index media_imports_active_url on public.media_imports (workspace_id, url_sha)
  where status in ('queued', 'downloading', 'paused', 'saving');

-- leitura por coluna: engine e lease ficam só para as funções abaixo
revoke select on public.media_imports from authenticated;
grant select (id, workspace_id, created_by, source, url, url_sha, status, bytes_done, bytes_total, name, duration_s,
              media_asset_id, duplicate, error_code, created_at, updated_at, finished_at, lease_until) on public.media_imports to authenticated;

-- Parada sem lease ativo: com estado salvo → 'paused' (retomável por até 23 h, validade do envio TUS); sem → falha.
create or replace function app.expire_stale_media_imports(p_workspace uuid)
returns void language sql security definer set search_path = '' as $$
  update public.media_imports set status = 'paused', updated_at = now()
   where workspace_id = p_workspace and status in ('queued', 'downloading', 'saving')
     and engine ? 'tus' and created_at > now() - interval '23 hours'
     and updated_at < now() - interval '2 minutes' and (lease_until is null or lease_until < now());
  update public.media_imports set status = 'failed', error_code = 'interrupted', finished_at = now(), updated_at = now()
   where workspace_id = p_workspace
     and ((status in ('queued', 'downloading', 'saving') and updated_at < now() - interval '3 minutes'
           and (lease_until is null or lease_until < now()))
          or (status = 'paused' and created_at < now() - interval '23 hours'));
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

  -- mesmo link: em andamento ou pausado → o mesmo pedido (retoma); concluído com o vídeo na Biblioteca → reaproveita
  select * into r from public.media_imports
   where workspace_id = p_workspace and url_sha = v_sha
     and (status in ('queued', 'downloading', 'paused', 'saving')
          or (status = 'done' and exists (select 1 from public.media_assets m where m.id = media_asset_id and m.deleted_at is null)))
   order by created_at desc limit 1;
  if r.id is not null then
    r.engine := null; r.lease_token := null;
    return r;
  end if;

  if (select count(*) from public.media_imports where workspace_id = p_workspace and status in ('queued', 'downloading', 'paused', 'saving')) >= 2 then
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

-- Reserva a importação para UMA execução (lease). Só o criador (editor). Devolve token + estado salvo, ou nada
-- se outra execução está trabalhando nela ou se já terminou.
create or replace function public.claim_media_import(p_id uuid, p_seconds int default 120)
returns table (token uuid, status text, url text, source text, workspace_id uuid, engine jsonb, bytes_done bigint)
language plpgsql security definer set search_path = '' as $$
declare r public.media_imports; v uuid := gen_random_uuid();
begin
  select * into r from public.media_imports m where m.id = p_id for update;
  if r.id is null or r.created_by is distinct from (select auth.uid()) or not app.has_role(r.workspace_id, 'editor') then
    raise exception 'not found' using errcode = '42501';
  end if;
  if r.status not in ('queued', 'downloading', 'paused', 'saving') or (r.lease_until is not null and r.lease_until > now()) then
    return;
  end if;
  update public.media_imports m set lease_token = v, lease_until = now() + make_interval(secs => least(greatest(p_seconds, 30), 600)),
         status = case when r.status in ('queued', 'paused') then 'downloading' else r.status end, updated_at = now()
   where m.id = p_id;
  return query select v, case when r.status in ('queued', 'paused') then 'downloading' else r.status end, r.url, r.source, r.workspace_id, r.engine, r.bytes_done;
end $$;

-- Salva o progresso confirmado (bytes já gravados no storage) e o estado de retomada; renova ou libera o lease
-- (liberado entre execuções da cadeia: o status segue 'downloading'; sem continuação em 2 min → 'paused').
-- Devolve o status atual ('cancelled' → a execução para). Token errado → 'lost' (outra execução assumiu).
create or replace function public.save_media_import(p_id uuid, p_token uuid, p_engine jsonb, p_bytes_done bigint,
  p_bytes_total bigint, p_release boolean default false, p_seconds int default 120)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.media_imports;
begin
  select * into r from public.media_imports where id = p_id for update;
  if r.id is null or r.created_by is distinct from (select auth.uid()) then
    raise exception 'not found' using errcode = '42501';
  end if;
  if r.status in ('done', 'failed', 'cancelled') then
    return r.status;
  end if;
  if r.lease_token is distinct from p_token then
    return 'lost';
  end if;
  if p_engine is not null and (jsonb_typeof(p_engine) <> 'object' or octet_length(p_engine::text) > 16384) then
    raise exception 'invalid engine state' using errcode = '22023';
  end if;
  if p_bytes_total is not null and p_bytes_done is not null and p_bytes_done > p_bytes_total then
    raise exception 'invalid progress' using errcode = '22023';
  end if;
  update public.media_imports set
    engine = coalesce(p_engine, engine),
    bytes_done = coalesce(p_bytes_done, bytes_done),
    bytes_total = coalesce(p_bytes_total, bytes_total),
    lease_token = case when p_release then null else lease_token end,
    lease_until = case when p_release then null else now() + make_interval(secs => least(greatest(p_seconds, 30), 600)) end,
    updated_at = now()
  where id = p_id;
  return r.status;
end $$;

-- Ao fim da transferência: grava o sha256 real na mídia (criada com um marcador) e devolve uma mídia igual já
-- existente no workspace, se houver (duplicado por conteúdo).
create or replace function public.finish_media_import_hash(p_id uuid, p_token uuid, p_media uuid, p_sha text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare r public.media_imports; v_dup uuid;
begin
  select * into r from public.media_imports where id = p_id for update;
  if r.id is null or r.created_by is distinct from (select auth.uid()) or r.lease_token is distinct from p_token then
    raise exception 'not found' using errcode = '42501';
  end if;
  if p_sha !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid hash' using errcode = '22023';
  end if;
  update public.media_assets set sha256 = p_sha
   where id = p_media and workspace_id = r.workspace_id and status = 'uploading' and uploaded_by = (select auth.uid());
  if not found then
    raise exception 'media not found' using errcode = '42501';
  end if;
  select m.id into v_dup from public.media_assets m
   where m.workspace_id = r.workspace_id and m.sha256 = p_sha and m.id <> p_media and m.deleted_at is null
     and m.status in ('uploaded', 'processing', 'ready')
   order by m.created_at limit 1;
  return v_dup;
end $$;

-- Cancelar também descarta o envio parcial (registro 'uploading'); o TUS incompleto expira sozinho no storage.
create or replace function public.cancel_media_import(p_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  r public.media_imports;
  v_media uuid;
begin
  select * into r from public.media_imports where id = p_id for update;
  if r.id is null or not app.has_role(r.workspace_id, 'editor') then
    raise exception 'not found' using errcode = '42501';
  end if;
  if r.status in ('done', 'failed', 'cancelled') then
    return r.status;
  end if;
  update public.media_imports set status = 'cancelled', finished_at = now(), updated_at = now(), lease_token = null, lease_until = null
   where id = p_id;
  v_media := nullif(r.engine ->> 'media', '')::uuid;
  if v_media is not null and exists (select 1 from public.media_assets where id = v_media and status = 'uploading') then
    perform public.cancel_media_upload(v_media);
  end if;
  return 'cancelled';
end $$;

do $$
declare fn text;
begin
  foreach fn in array array[
    'public.claim_media_import(uuid, int)',
    'public.save_media_import(uuid, uuid, jsonb, bigint, bigint, boolean, int)',
    'public.finish_media_import_hash(uuid, uuid, uuid, text)'] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end $$;
