-- Rollback da migration 42: volta às regras da 41 (sem confirmação de período pago nem conferência recente com a Stripe).
-- ATENÇÃO: a regra da 41 libera "em cancelamento" mesmo com past_due/unpaid e sem conferir o estado com a Stripe.
-- Perde apenas a coluna scheduled_cancellations do registro de exclusões.
drop function if exists public.account_deletion_paid_periods();
drop function if exists public.account_deletion_subscription_blockers();
create function public.account_deletion_subscription_blockers()
returns table (workspace_id uuid, workspace_name text)
language sql stable security definer set search_path = '' as $$
  select w.id, w.name
    from public.workspaces w
    join public.workspace_members m on m.workspace_id = w.id and m.user_id = (select auth.uid())
   where not exists (select 1 from public.workspace_members o where o.workspace_id = w.id and o.user_id <> (select auth.uid()))
     and exists (select 1 from public.subscriptions s where s.workspace_id = w.id and s.stripe_subscription_id is not null
                   and s.provider_status in ('active', 'trialing', 'past_due', 'unpaid') and not s.cancel_at_period_end)
   order by w.name;
$$;
revoke all on function public.account_deletion_subscription_blockers() from public, anon;
grant execute on function public.account_deletion_subscription_blockers() to authenticated;
create or replace function app.workspace_has_live_subscription(p_workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.subscriptions s where s.workspace_id = p_workspace and s.stripe_subscription_id is not null
                   and s.provider_status in ('active', 'trialing', 'past_due', 'unpaid') and not s.cancel_at_period_end);
$$;
create or replace function app.guard_workspace_live_subscription()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if app.workspace_has_live_subscription(old.id) then
    raise exception 'workspace has an active subscription; cancel it first' using errcode = 'P0001', hint = 'active_subscription';
  end if;
  return old;
end $$;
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
alter table app.account_deletions drop column if exists scheduled_cancellations;
drop function if exists app.workspace_subscription_block(uuid);
