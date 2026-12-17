-- 45. Legendas do Studio (M5) — coluna própria, FORA do limite de 60 KB de studio_projects.config.  ADITIVA.
--
-- * As legendas (cues em tempo do arquivo de ORIGEM, por mídia, + estilo) ficam em studio_projects.captions (jsonb,
--   até 512 KB). Ancoradas na origem, sobrevivem a cortes, reordenação e duplicação de clipes; o app mapeia para o
--   tempo da linha do tempo (packages/domain/src/studio/captions.ts) na prévia e na exportação.
-- * Mesmas permissões do projeto: editor ou acima altera (privilégio de coluna + política studio_projects_update);
--   viewer só lê. As chaves de `tracks` precisam ser mídias de vídeo do MESMO workspace (não vaza nada de outro).
-- * Alterar legendas de um projeto já renderizado volta o estado para rascunho (como a configuração).
-- * Duplicar o projeto copia as legendas. Excluir o projeto (ou o workspace) apaga as legendas.
-- * Texto falado pode conter dados pessoais: nada é copiado para outra tabela, log ou auditoria.
-- Rollback: docs/rollback/20261222000045_down.sql.

alter table public.studio_projects
  add column captions jsonb
  check (captions is null or (jsonb_typeof(captions) = 'object' and octet_length(captions::text) <= 524288));

create or replace function app.guard_studio_captions()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[]; v_ok int; v_n int;
begin
  if new.captions is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.captions is not distinct from old.captions then
    return new;
  end if;
  if jsonb_typeof(new.captions->'tracks') is distinct from 'object' then
    raise exception 'captions.tracks must be an object' using errcode = '22023';
  end if;
  select count(*) into v_n from jsonb_object_keys(new.captions->'tracks');
  if v_n > 60 then
    raise exception 'too many caption tracks' using errcode = '22023';
  end if;
  begin
    select coalesce(array_agg(k::uuid), '{}') into v_ids from jsonb_object_keys(new.captions->'tracks') k;
  exception when invalid_text_representation then
    raise exception 'invalid media id in captions' using errcode = '22023';
  end;
  select count(*) into v_ok from public.media_assets m
   where m.id = any (v_ids) and m.workspace_id = new.workspace_id and m.kind = 'video' and m.deleted_at is null;
  if v_ok <> coalesce(array_length(v_ids, 1), 0) then
    raise exception 'caption source outside workspace or not a video' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and old.render_status in ('processing', 'ready') and new.render_status = old.render_status then
    new.render_status := 'draft';
    new.render_error := null;
  end if;
  return new;
end $$;
revoke all on function app.guard_studio_captions() from public, anon, authenticated;
create trigger studio_projects_guard_captions before insert or update of captions on public.studio_projects
  for each row execute function app.guard_studio_captions();

grant update (captions) on public.studio_projects to authenticated;

-- Duplicar copia as legendas (mesma assinatura e permissões da versão da migration 27).
create or replace function public.duplicate_studio_project(p_project uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare p public.studio_projects; v_id uuid;
begin
  select * into p from public.studio_projects where id = p_project;
  if p.id is null or not app.has_role(p.workspace_id, 'editor') then
    raise exception 'not found' using errcode = '42501';
  end if;
  insert into public.studio_projects (workspace_id, created_by, title, config, captions)
  values (p.workspace_id, (select auth.uid()), left('Cópia de ' || p.title, 120), p.config, p.captions)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.duplicate_studio_project(uuid) from public, anon;
grant execute on function public.duplicate_studio_project(uuid) to authenticated;
