-- Zellon · Tela Dividida: uma exportação por projeto também entre dispositivos (migration 62).
--
-- Antes: set_split_render_state aceitava 'rendering' sobre 'rendering'. Dois dispositivos podiam
-- exportar o mesmo projeto ao mesmo tempo e gerar duas mídias iguais.
-- Agora cada exportação tem uma "concessão" (render_lease, UUID do navegador) que vale 120 s e é
-- renovada pelo navegador a cada 20 s (renew_split_render). Outro dispositivo recebe 55P03.
-- Falha/cancelamento atrasado de outro dispositivo não derruba a exportação em andamento.
-- Sem bloqueio permanente: se a aba fechar ou travar, a concessão expira sozinha em até 120 s; uma
-- falha normal libera na hora (estado 'error'/'draft' com a mesma concessão).
-- Só acrescenta uma coluna anulável; nenhum dado existente é alterado.
-- Reversão: supabase/rollback/20270108_rollback_migration_62.sql (testada).

alter table public.split_projects add column if not exists render_lease uuid;

-- Concessão só existe enquanto renderiza (attach_split_render, sync do worker etc. a limpam).
create or replace function app.clear_split_render_lease()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.render_status <> 'rendering' then new.render_lease := null; end if;
  return new;
end $$;
create trigger split_projects_lease_clear before update on public.split_projects
  for each row execute function app.clear_split_render_lease();

drop function if exists public.set_split_render_state(uuid, text, text);
create function public.set_split_render_state(p_project uuid, p_state text, p_error text default null, p_lease uuid default null)
returns public.card_render_status language plpgsql security definer set search_path = '' as $$
declare p public.split_projects; v_active boolean;
begin
  select * into p from public.split_projects where id = p_project for update;
  if p.id is null or not app.has_role(p.workspace_id, 'editor') then
    raise exception 'not found' using errcode = '42501';
  end if;
  if p_state not in ('rendering', 'error', 'draft') then
    raise exception 'invalid state' using errcode = '22023';
  end if;
  v_active := p.render_status = 'rendering' and p.render_started_at > now() - interval '120 seconds';
  if p_state = 'rendering' then
    if v_active and p.render_lease is distinct from p_lease then
      raise exception 'render in progress on another device' using errcode = '55P03';
    end if;
  elsif v_active and p.render_lease is not null and p.render_lease is distinct from p_lease then
    return p.render_status;
  end if;
  update public.split_projects
     set render_status = p_state::public.card_render_status,
         render_error = case when p_state = 'error' then left(coalesce(p_error, 'Falha na renderização.'), 500) end,
         render_started_at = case when p_state = 'rendering' then now() else render_started_at end,
         render_lease = case when p_state = 'rendering' then p_lease end
   where id = p_project;
  return p_state::public.card_render_status;
end $$;
revoke all on function public.set_split_render_state(uuid, text, text, uuid) from public, anon;
grant execute on function public.set_split_render_state(uuid, text, text, uuid) to authenticated;

-- Renovação periódica da concessão; false = concessão perdida (expirou e outro assumiu, ou terminou).
create function public.renew_split_render(p_project uuid, p_lease uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare p public.split_projects;
begin
  select * into p from public.split_projects where id = p_project for update;
  if p.id is null or not app.has_role(p.workspace_id, 'editor') then
    raise exception 'not found' using errcode = '42501';
  end if;
  if p.render_status <> 'rendering' or p.render_lease is distinct from p_lease or p_lease is null then
    return false;
  end if;
  update public.split_projects set render_started_at = now() where id = p_project;
  return true;
end $$;
revoke all on function public.renew_split_render(uuid, uuid) from public, anon;
grant execute on function public.renew_split_render(uuid, uuid) to authenticated;
