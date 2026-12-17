-- Rollback da migration 45 (legendas do Studio). APAGA as legendas salvas (coluna inteira).
-- Rode só com aprovação; exporte antes se precisar: select id, captions from public.studio_projects where captions is not null;
begin;
drop trigger if exists studio_projects_guard_captions on public.studio_projects;
drop function if exists app.guard_studio_captions();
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
alter table public.studio_projects drop column if exists captions;
commit;
