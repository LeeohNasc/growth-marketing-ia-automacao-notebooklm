-- Zellon · ROLLBACK da migration 62 (split_render_lease). Não é aplicado automaticamente.
-- Restaura set_split_render_state exatamente como na migration 25
-- (md5 de pg_get_functiondef na homologação antes da 62: 55c0787a0d9bae2008f51a6a0a293808).
-- Efeito: volta a permitir exportações simultâneas entre dispositivos. Nenhum dado é perdido
-- (render_lease só guarda concessões temporárias).
begin;
drop trigger if exists split_projects_lease_clear on public.split_projects;
drop function if exists app.clear_split_render_lease();
drop function if exists public.renew_split_render(uuid, uuid);
drop function if exists public.set_split_render_state(uuid, text, text, uuid);
create or replace function public.set_split_render_state(p_project uuid, p_state text, p_error text default null)
returns public.card_render_status language plpgsql security definer set search_path = '' as $$
declare p public.split_projects;
begin
  select * into p from public.split_projects where id = p_project for update;
  if p.id is null or not app.has_role(p.workspace_id, 'editor') then
    raise exception 'not found' using errcode = '42501';
  end if;
  if p_state not in ('rendering', 'error', 'draft') then
    raise exception 'invalid state' using errcode = '22023';
  end if;
  update public.split_projects
     set render_status = p_state::public.card_render_status,
         render_error = case when p_state = 'error' then left(coalesce(p_error, 'Falha na renderização.'), 500) end,
         render_started_at = case when p_state = 'rendering' then now() else render_started_at end
   where id = p_project;
  return p_state::public.card_render_status;
end $$;
revoke all on function public.set_split_render_state(uuid, text, text) from public, anon;
grant execute on function public.set_split_render_state(uuid, text, text) to authenticated;
alter table public.split_projects drop column if exists render_lease;
commit;
