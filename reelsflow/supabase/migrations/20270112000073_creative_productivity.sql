-- Zellon · Creative Productivity V5.0
-- 1) Kits de identidade visual por workspace (brand_kits): estilo reutilizável; aplicar copia o estilo para o
--    projeto (projetos existentes nunca mudam quando o kit é editado ou excluído).
-- 2) Tags personalizadas da biblioteca (media_tags + media_tag_items) e colunas desnormalizadas em media_assets
--    (tag_ids, tag_names) mantidas por gatilho, para filtrar por tags e buscar pelo nome da tag.
-- 3) Busca sem acento: app.fold_text (imutável, sem extensão nova) e coluna gerada media_assets.search_text
--    (nome + nome original + legenda padrão + tags) com índice trigram.
-- Isolamento: RLS por papel do workspace (leitor lê; editor escreve), gatilhos que impedem referência cruzada
-- entre workspaces e limites de quantidade. Reversão: supabase/rollback/20270112_rollback_migration_73.sql.

-- 1 ---------------------------------------------------------------------------
-- Dobra de acentos e caixa. Mesma tabela em packages/domain (foldText); os testes conferem as duas.
create or replace function app.fold_text(t text)
returns text language sql immutable parallel safe set search_path = '' as $$
  select lower(translate(coalesce(t, ''),
    'ÁÀÂÃÄÅáàâãäåÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñÝýÿ',
    'AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNnYyy'))
$$;
grant execute on function app.fold_text(text) to authenticated;

-- 2 ---------------------------------------------------------------------------
create table public.brand_kits (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name         text not null check (char_length(trim(name)) between 1 and 80),
  -- estilo normalizado pelo app (normalizeBrandKit); o banco limita forma e tamanho
  config       jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object' and octet_length(config::text) <= 16000),
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index brand_kits_ws_idx on public.brand_kits (workspace_id, name);
create trigger brand_kits_updated_at before update on public.brand_kits
  for each row execute function app.set_updated_at();

-- Logotipo: só imagem da biblioteca do MESMO workspace, fora da lixeira. Máximo de 20 kits por workspace.
create or replace function app.guard_brand_kit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_logo uuid;
begin
  if tg_op = 'UPDATE' and new.workspace_id <> old.workspace_id then
    raise exception 'brand kit cannot change workspace' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtextextended('brand_kits:' || new.workspace_id::text, 0));
    if (select count(*) from public.brand_kits k where k.workspace_id = new.workspace_id) >= 20 then
      raise exception 'brand kit limit reached' using errcode = 'P0001';
    end if;
  end if;
  if new.config ? 'logoMediaId' and jsonb_typeof(new.config -> 'logoMediaId') <> 'null' then
    v_logo := app.try_uuid(new.config ->> 'logoMediaId');
    if v_logo is null or not exists (
      select 1 from public.media_assets m
       where m.id = v_logo and m.workspace_id = new.workspace_id and m.kind = 'image' and m.deleted_at is null) then
      raise exception 'logo must be an image of the same workspace' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger brand_kits_guard before insert or update on public.brand_kits
  for each row execute function app.guard_brand_kit();

alter table public.brand_kits enable row level security;
revoke all on public.brand_kits from anon, authenticated;
grant select, insert, delete on public.brand_kits to authenticated;
grant update (name, config) on public.brand_kits to authenticated;
create policy brand_kits_select on public.brand_kits for select to authenticated
  using (app.has_role(workspace_id, 'viewer'));
create policy brand_kits_insert on public.brand_kits for insert to authenticated
  with check (app.has_role(workspace_id, 'editor') and created_by = (select auth.uid()));
create policy brand_kits_update on public.brand_kits for update to authenticated
  using (app.has_role(workspace_id, 'editor')) with check (app.has_role(workspace_id, 'editor'));
create policy brand_kits_delete on public.brand_kits for delete to authenticated
  using (app.has_role(workspace_id, 'editor'));

-- 3 ---------------------------------------------------------------------------
create table public.media_tags (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name         text not null check (char_length(trim(name)) between 1 and 40 and name !~ '[,;]'),
  color        text check (color ~ '^#[0-9a-f]{6}$'),
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
-- sem duplicata por grafia: "Promoção" = "promocao"
create unique index media_tags_ws_name_uq on public.media_tags (workspace_id, app.fold_text(trim(name)));
create trigger media_tags_updated_at before update on public.media_tags
  for each row execute function app.set_updated_at();

create table public.media_tag_items (
  tag_id         uuid not null references public.media_tags (id) on delete cascade,
  media_asset_id uuid not null references public.media_assets (id) on delete cascade,
  workspace_id   uuid not null references public.workspaces (id) on delete cascade,
  added_at       timestamptz not null default now(),
  primary key (tag_id, media_asset_id)
);
create index media_tag_items_media_idx on public.media_tag_items (media_asset_id);

alter table public.media_assets
  add column tag_ids   uuid[] not null default '{}',
  add column tag_names text   not null default '';
alter table public.media_assets
  add column search_text text generated always as
    (app.fold_text(name || ' ' || original_filename || ' ' || coalesce(default_caption, '') || ' ' || tag_names)) stored;
create index media_search_trgm_idx on public.media_assets using gin (search_text extensions.gin_trgm_ops);
create index media_tag_ids_idx on public.media_assets using gin (tag_ids);

-- Limites (200 tags por workspace, 30 por vídeo) e mesmo workspace para tag e vídeo.
create or replace function app.guard_media_tag()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.workspace_id <> old.workspace_id then
    raise exception 'tag cannot change workspace' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtextextended('media_tags:' || new.workspace_id::text, 0));
    if (select count(*) from public.media_tags t where t.workspace_id = new.workspace_id) >= 200 then
      raise exception 'tag limit reached' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
create trigger media_tags_guard before insert or update on public.media_tags
  for each row execute function app.guard_media_tag();

create or replace function app.guard_media_tag_item()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.media_tags t where t.id = new.tag_id and t.workspace_id = new.workspace_id)
     or not exists (select 1 from public.media_assets m where m.id = new.media_asset_id and m.workspace_id = new.workspace_id) then
    raise exception 'tag and media must belong to the same workspace' using errcode = '42501';
  end if;
  -- trava a linha do vídeo (não usa a tabela de bloqueios: aplicar tags em massa não esgota a memória)
  perform 1 from public.media_assets m where m.id = new.media_asset_id for update;
  if (select count(*) from public.media_tag_items i where i.media_asset_id = new.media_asset_id) >= 30 then
    raise exception 'tag per media limit reached' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger media_tag_items_guard before insert on public.media_tag_items
  for each row execute function app.guard_media_tag_item();

-- Recalcula as colunas desnormalizadas de um vídeo (ordem alfabética, sem acento só na busca).
create or replace function app.refresh_media_tags(p_media uuid)
returns void language sql security definer set search_path = '' as $$
  update public.media_assets m
     set tag_ids   = coalesce(x.ids, '{}'),
         tag_names = coalesce(x.names, '')
    from (select array_agg(t.id order by t.name) as ids, string_agg(t.name, ' ' order by t.name) as names
            from public.media_tag_items i join public.media_tags t on t.id = i.tag_id
           where i.media_asset_id = p_media) x
   where m.id = p_media
     and (m.tag_ids is distinct from coalesce(x.ids, '{}') or m.tag_names is distinct from coalesce(x.names, ''));
$$;
revoke all on function app.refresh_media_tags(uuid) from public;

create or replace function app.sync_media_tag_items()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app.refresh_media_tags(case when tg_op = 'DELETE' then old.media_asset_id else new.media_asset_id end);
  return null;
end $$;
create trigger media_tag_items_sync after insert or delete on public.media_tag_items
  for each row execute function app.sync_media_tag_items();

-- Renomear ou excluir uma tag atualiza os vídeos que a usam (exclusão: o cascade apaga os itens e o gatilho
-- acima recalcula cada vídeo).
create or replace function app.sync_media_tag_rename()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in select i.media_asset_id from public.media_tag_items i where i.tag_id = new.id loop
    perform app.refresh_media_tags(r.media_asset_id);
  end loop;
  return null;
end $$;
create trigger media_tags_sync_rename after update of name on public.media_tags
  for each row execute function app.sync_media_tag_rename();

alter table public.media_tags enable row level security;
alter table public.media_tag_items enable row level security;
revoke all on public.media_tags, public.media_tag_items from anon, authenticated;
grant select, insert, delete on public.media_tags to authenticated;
grant update (name, color) on public.media_tags to authenticated;
grant select, insert, delete on public.media_tag_items to authenticated;

create policy media_tags_select on public.media_tags for select to authenticated
  using (app.has_role(workspace_id, 'viewer'));
create policy media_tags_insert on public.media_tags for insert to authenticated
  with check (app.has_role(workspace_id, 'editor') and created_by = (select auth.uid()));
create policy media_tags_update on public.media_tags for update to authenticated
  using (app.has_role(workspace_id, 'editor')) with check (app.has_role(workspace_id, 'editor'));
create policy media_tags_delete on public.media_tags for delete to authenticated
  using (app.has_role(workspace_id, 'editor'));

create policy media_tag_items_select on public.media_tag_items for select to authenticated
  using (app.has_role(workspace_id, 'viewer'));
create policy media_tag_items_insert on public.media_tag_items for insert to authenticated
  with check (app.has_role(workspace_id, 'editor'));
create policy media_tag_items_delete on public.media_tag_items for delete to authenticated
  using (app.has_role(workspace_id, 'editor'));
