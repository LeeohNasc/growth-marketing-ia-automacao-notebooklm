-- 41 · Exclusão de conta segura (LGPD) — 15/12/2026
--
-- 1. Um workspace com assinatura Stripe vigente (não programada para cancelar) não pode ser apagado: nem
--    diretamente, nem em cascata pela exclusão da conta do seu único membro. Sem isso, a cobrança na Stripe
--    continuaria depois de os dados sumirem. Assinaturas simuladas (sem stripe_subscription_id) não bloqueiam.
-- 2. public.account_deletion_subscription_blockers(): lista, para o usuário logado, os workspaces que seriam
--    apagados junto com a conta e ainda têm assinatura vigente (para a tela explicar antes de tentar).
-- 3. app.account_deletions: registro mínimo de cada exclusão de conta, sem e-mail, nome ou id em claro
--    (só um hash do id, a data e contagens), gravado na mesma transação da exclusão.

-- ---------------------------------------------------------------------------------------------- 1. guarda
create or replace function app.workspace_has_live_subscription(p_workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.subscriptions s
     where s.workspace_id = p_workspace
       and s.stripe_subscription_id is not null
       and s.provider_status in ('active', 'trialing', 'past_due', 'unpaid')
       and not s.cancel_at_period_end);
$$;
revoke all on function app.workspace_has_live_subscription(uuid) from public, anon, authenticated;

create or replace function app.guard_workspace_live_subscription()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if app.workspace_has_live_subscription(old.id) then
    raise exception 'workspace has an active subscription; cancel it first'
      using errcode = 'P0001', hint = 'active_subscription';
  end if;
  return old;
end $$;
revoke all on function app.guard_workspace_live_subscription() from public, anon, authenticated;

drop trigger if exists workspaces_guard_live_subscription on public.workspaces;
create trigger workspaces_guard_live_subscription
  before delete on public.workspaces
  for each row execute function app.guard_workspace_live_subscription();

-- ------------------------------------------------------------------------------- 2. verificação prévia
create or replace function public.account_deletion_subscription_blockers()
returns table (workspace_id uuid, workspace_name text)
language sql stable security definer set search_path = '' as $$
  -- Workspaces que a exclusão da conta apagaria (o usuário é o único membro) e que têm assinatura vigente.
  select w.id, w.name
    from public.workspaces w
    join public.workspace_members m on m.workspace_id = w.id and m.user_id = (select auth.uid())
   where not exists (select 1 from public.workspace_members o where o.workspace_id = w.id and o.user_id <> (select auth.uid()))
     and app.workspace_has_live_subscription(w.id)
   order by w.name;
$$;
revoke all on function public.account_deletion_subscription_blockers() from public, anon;
grant execute on function public.account_deletion_subscription_blockers() to authenticated;

-- -------------------------------------------------------------------------------------- 3. auditoria
create table if not exists app.account_deletions (
  id                  bigint generated always as identity primary key,
  deleted_at          timestamptz not null default now(),
  -- sha256 do id do usuário: permite responder "esta conta foi excluída?" sem guardar o id nem o e-mail.
  user_ref            text not null check (user_ref ~ '^[0-9a-f]{64}$'),
  memberships         int not null check (memberships >= 0),
  workspaces_removed  int not null check (workspaces_removed >= 0)
);
alter table app.account_deletions enable row level security;
revoke all on app.account_deletions from public, anon, authenticated;

create or replace function app.log_account_deletion()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_members int; v_removed int;
begin
  select count(*)::int,
         count(*) filter (where not exists (select 1 from public.workspace_members o
                                             where o.workspace_id = m.workspace_id and o.user_id <> old.id))::int
    into v_members, v_removed
    from public.workspace_members m where m.user_id = old.id;
  insert into app.account_deletions (user_ref, memberships, workspaces_removed)
  values (encode(sha256(convert_to(old.id::text, 'UTF8')), 'hex'), v_members, v_removed);
  return old;
end $$;
revoke all on function app.log_account_deletion() from public, anon, authenticated;

-- BEFORE DELETE: as contagens são lidas antes das cascatas; se a exclusão falhar, o registro é desfeito junto.
drop trigger if exists on_auth_user_deleted_log on auth.users;
create trigger on_auth_user_deleted_log
  before delete on auth.users
  for each row execute function app.log_account_deletion();
