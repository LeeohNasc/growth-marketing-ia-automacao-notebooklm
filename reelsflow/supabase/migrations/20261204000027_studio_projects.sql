-- CriaFlow Studio (editor de vários clipes): migration 27.
--
-- Um projeto guarda só a CONFIGURAÇÃO da edição:
--   - sequência de clipes (trecho, volume, zoom e enquadramento de cada um);
--   - música de fundo opcional (trecho, posição, volume, fade).
-- Os clipes e a música apontam para vídeos da Biblioteca do MESMO workspace. Os arquivos de
-- origem nunca são alterados (edição não destrutiva).
-- O vídeo final é renderizado no navegador e entra na Biblioteca como mídia NOVA
-- (begin/complete_media_upload → análise do worker). Cada exportação gera outra mídia.
-- Só acrescenta: nenhuma tabela ou dado existente é alterado (além da coluna nova e opcional
-- media_assets.source_studio_id).

create table public.studio_projects (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references public.workspaces (id) on delete cascade,
  created_by        uuid references auth.users (id) on delete set null,
  title             text not null check (char_length(trim(title)) between 1 and 120),
  config            jsonb not null default '{"version":1,"clips":[],"music":null}'::jsonb
                    check (jsonb_typeof(config) = 'object' and octet_length(config::text) <= 60000),
  render_status     public.card_render_status not null default 'draft',
  render_error      text check (char_length(render_error) <= 500),
  rendered_media_id uuid references public.media_assets (id) on delete set null,
  render_started_at timestamptz,
  rendered_at       timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index studio_projects_ws_idx on public.studio_projects (workspace_id, updated_at desc);
create trigger studio_projects_updated_at before update on public.studio_projects
  for each row execute function app.set_updated_at();

alter table public.media_assets
  add column if not exists source_studio_id uuid references public.studio_projects (id) on delete set null;

-- IDs de mídia citados na configuração (clipes + música). Valores que não são UUID são erro.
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

-- Integridade: toda mídia citada e o render são do MESMO workspace; origens são vídeos ativos;
-- limite de clipes; editar depois de pronto volta a rascunho (o render antigo fica na Biblioteca).
create or replace function app.guard_studio_project()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[]; v_ok int;
begin
  if jsonb_typeof(new.config->'clips') is distinct from 'array' then
    raise exception 'config.clips must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(new.config->'clips') > 60 then
    raise exception 'too many clips' using errcode = '22023';
  end if;
  if tg_op = 'INSERT' or new.config is distinct from old.config then
    v_ids := app.studio_config_media_ids(new.config);
    select count(*) into v_ok from public.media_assets m
     where m.id = any (v_ids) and m.workspace_id = new.workspace_id and m.kind = 'video' and m.deleted_at is null;
    if v_ok <> coalesce(array_length(v_ids, 1), 0) then
      raise exception 'source outside workspace or not a video' using errcode = '42501';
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
create trigger studio_projects_guard before insert or update on public.studio_projects
  for each row execute function app.guard_studio_project();

alter table public.studio_projects enable row level security;
revoke all on public.studio_projects from anon, authenticated;
grant select, insert on public.studio_projects to authenticated;
grant update (title, config) on public.studio_projects to authenticated;

create policy studio_projects_select on public.studio_projects for select to authenticated
  using (app.has_role(workspace_id, 'viewer'));
create policy studio_projects_insert on public.studio_projects for insert to authenticated
  with check (app.has_role(workspace_id, 'editor') and created_by = (select auth.uid())
              and render_status = 'draft' and rendered_media_id is null);
create policy studio_projects_update on public.studio_projects for update to authenticated
  using (app.has_role(workspace_id, 'editor')) with check (app.has_role(workspace_id, 'editor'));

-- Estado do render dirigido pelo navegador (que renderiza), sem poder declarar "pronto".
create or replace function public.set_studio_render_state(p_project uuid, p_state text, p_error text default null)
returns public.card_render_status language plpgsql security definer set search_path = '' as $$
declare p public.studio_projects;
begin
  select * into p from public.studio_projects where id = p_project for update;
  if p.id is null or not app.has_role(p.workspace_id, 'editor') then
    raise exception 'not found' using errcode = '42501';
  end if;
  if p_state not in ('rendering', 'error', 'draft') then
    raise exception 'invalid state' using errcode = '22023';
  end if;
  update public.studio_projects
     set render_status = p_state::public.card_render_status,
         render_error = case when p_state = 'error' then left(coalesce(p_error, 'Falha na renderização.'), 500) end,
         render_started_at = case when p_state = 'rendering' then now() else render_started_at end
   where id = p_project;
  return p_state::public.card_render_status;
end $$;
revoke all on function public.set_studio_render_state(uuid, text, text) from public, anon;
grant execute on function public.set_studio_render_state(uuid, text, text) to authenticated;

-- Liga o MP4 final (já enviado via begin/complete_media_upload) ao projeto. "Pronto" só depois
-- da análise do worker (trigger abaixo).
create or replace function public.attach_studio_render(p_project uuid, p_media uuid)
returns public.card_render_status language plpgsql security definer set search_path = '' as $$
declare p public.studio_projects; m public.media_assets; v_state public.card_render_status;
begin
  select * into p from public.studio_projects where id = p_project for update;
  if p.id is null or not app.has_role(p.workspace_id, 'editor') then
    raise exception 'not found' using errcode = '42501';
  end if;
  select * into m from public.media_assets where id = p_media for update;
  if m.id is null or m.workspace_id <> p.workspace_id or m.deleted_at is not null then
    raise exception 'media not found' using errcode = '42501';
  end if;
  if m.mime_type <> 'video/mp4' then
    raise exception 'render must be mp4' using errcode = '22023';
  end if;
  if m.id = any (app.studio_config_media_ids(p.config)) then
    raise exception 'render cannot be a source' using errcode = '22023';
  end if;
  if m.status = 'uploading' then
    raise exception 'upload not completed' using errcode = '22023';
  end if;
  v_state := case m.status when 'ready' then 'ready' when 'failed' then 'error' else 'processing' end;
  update public.media_assets set source_studio_id = p.id where id = m.id;
  update public.studio_projects
     set rendered_media_id = m.id, render_status = v_state, rendered_at = now(),
         render_error = case when v_state = 'error' then coalesce(m.failure_reason, 'invalid_render') end
   where id = p.id;
  perform app.audit(p.workspace_id, 'studio.rendered', 'studio_project', p.id::text, jsonb_build_object('media_id', m.id));
  return v_state;
end $$;
revoke all on function public.attach_studio_render(uuid, uuid) from public, anon;
grant execute on function public.attach_studio_render(uuid, uuid) to authenticated;

create or replace function app.sync_studio_render_from_media()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status and new.status in ('ready', 'failed') then
    update public.studio_projects
       set render_status = case when new.status = 'ready' then 'ready'::public.card_render_status else 'error'::public.card_render_status end,
           render_error = case when new.status = 'failed' then coalesce(new.failure_reason, 'invalid_render') end
     where rendered_media_id = new.id and render_status = 'processing';
  end if;
  return new;
end $$;
create trigger media_assets_sync_studio after update of status on public.media_assets
  for each row execute function app.sync_studio_render_from_media();

-- Duplicar (mesma configuração) e excluir (origens e renders ficam na Biblioteca).
create or replace function public.duplicate_studio_project(p_project uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare p public.studio_projects; v_id uuid;
begin
  select * into p from public.studio_projects where id = p_project;
  if p.id is null or not app.has_role(p.workspace_id, 'editor') then
    raise exception 'not found' using errcode = '42501';
  end if;
  insert into public.studio_projects (workspace_id, created_by, title, config)
  values (p.workspace_id, (select auth.uid()), left('Cópia de ' || p.title, 120), p.config)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.duplicate_studio_project(uuid) from public, anon;
grant execute on function public.duplicate_studio_project(uuid) to authenticated;

create or replace function public.delete_studio_project(p_project uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.studio_projects;
begin
  select * into p from public.studio_projects where id = p_project for update;
  if p.id is null or not app.has_role(p.workspace_id, 'editor') then
    raise exception 'not found' using errcode = '42501';
  end if;
  delete from public.studio_projects where id = p.id;
  perform app.audit(p.workspace_id, 'studio.deleted', 'studio_project', p.id::text, '{}'::jsonb);
end $$;
revoke all on function public.delete_studio_project(uuid) from public, anon;
grant execute on function public.delete_studio_project(uuid) to authenticated;
