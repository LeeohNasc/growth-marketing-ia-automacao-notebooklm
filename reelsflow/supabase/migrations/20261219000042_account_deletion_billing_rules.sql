-- 42 · Exclusão de conta × assinatura: regras corrigidas (15/12/2026). Substitui a regra da migration 41.
--
-- Por que mudou (revisão de 15/12):
--   * "Em cancelamento" (cancel_at_period_end) só garante que NÃO haverá nova cobrança quando a assinatura está
--     em dia (active/trialing). Com past_due/unpaid a Stripe continua tentando cobrar a fatura em aberto, e
--     incomplete ainda pode ter o primeiro pagamento concluído — essas situações bloqueiam sempre.
--   * O estado salvo vem dos webhooks. Se o titular REATIVOU a assinatura no portal e o aviso ainda não chegou,
--     o banco diria "em cancelamento" e a assinatura seguiria renovando sem conta. Por isso "em cancelamento" só
--     libera a exclusão se o estado foi confirmado com a Stripe nos últimos 15 minutos (provider_synced_at);
--     o app relê a assinatura na Stripe logo antes de excluir.
--   * Com assinatura em cancelamento o acesso pago vale até current_period_end. Excluir antes encerra esse
--     acesso sem reembolso automático: a exclusão exige confirmação explícita (verificada no app e na função).
--   * O registro de exclusões passa a guardar, para conciliação financeira, as assinaturas em cancelamento que
--     ainda tinham período pago (id da assinatura na Stripe e fim do período) — sem e-mail nem nome.

-- Motivo do bloqueio de um workspace (null = pode ser apagado).
create or replace function app.workspace_subscription_block(p_workspace uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when s.workspace_id is null or s.stripe_subscription_id is null then null
    when s.provider_status in ('incomplete', 'past_due', 'unpaid') then 'active_subscription'
    when s.provider_status in ('active', 'trialing') and not s.cancel_at_period_end then 'active_subscription'
    when s.provider_status in ('active', 'trialing') and s.cancel_at_period_end
         and (s.provider_synced_at is null or s.provider_synced_at < now() - interval '15 minutes') then 'subscription_unconfirmed'
    else null
  end
  from (select 1) one
  left join public.subscriptions s on s.workspace_id = p_workspace;
$$;
revoke all on function app.workspace_subscription_block(uuid) from public, anon, authenticated;

-- Compatibilidade com a 41 (mesmo nome usado por testes e pela guarda antiga).
create or replace function app.workspace_has_live_subscription(p_workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.workspace_subscription_block(p_workspace) is not null;
$$;

create or replace function app.guard_workspace_live_subscription()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_reason text := app.workspace_subscription_block(old.id);
begin
  if v_reason = 'active_subscription' then
    raise exception 'workspace has an active subscription; cancel it first' using errcode = 'P0001', hint = v_reason;
  elsif v_reason is not null then
    raise exception 'workspace subscription state not confirmed with the payment provider' using errcode = 'P0001', hint = v_reason;
  end if;
  return old;
end $$;

-- Mesmo nome da 41, agora com o motivo. Só lista o que BLOQUEIA.
drop function if exists public.account_deletion_subscription_blockers();
create function public.account_deletion_subscription_blockers()
returns table (workspace_id uuid, workspace_name text, reason text)
language sql stable security definer set search_path = '' as $$
  select w.id, w.name, app.workspace_subscription_block(w.id)
    from public.workspaces w
    join public.workspace_members m on m.workspace_id = w.id and m.user_id = (select auth.uid())
   where not exists (select 1 from public.workspace_members o where o.workspace_id = w.id and o.user_id <> (select auth.uid()))
     and app.workspace_subscription_block(w.id) is not null
   order by w.name;
$$;
revoke all on function public.account_deletion_subscription_blockers() from public, anon;
grant execute on function public.account_deletion_subscription_blockers() to authenticated;

-- Períodos pagos que a pessoa perde ao excluir agora (assinatura em cancelamento, ainda vigente).
create or replace function public.account_deletion_paid_periods()
returns table (workspace_id uuid, workspace_name text, paid_until timestamptz)
language sql stable security definer set search_path = '' as $$
  select w.id, w.name, s.current_period_end
    from public.workspaces w
    join public.workspace_members m on m.workspace_id = w.id and m.user_id = (select auth.uid())
    join public.subscriptions s on s.workspace_id = w.id
   where not exists (select 1 from public.workspace_members o where o.workspace_id = w.id and o.user_id <> (select auth.uid()))
     and s.stripe_subscription_id is not null
     and s.provider_status in ('active', 'trialing') and s.cancel_at_period_end
     and (s.current_period_end is null or s.current_period_end > now())
   order by w.name;
$$;
revoke all on function public.account_deletion_paid_periods() from public, anon;
grant execute on function public.account_deletion_paid_periods() to authenticated;

-- Conciliação: assinaturas em cancelamento que existiam no momento da exclusão.
alter table app.account_deletions
  add column if not exists scheduled_cancellations jsonb not null default '[]'::jsonb;

create or replace function app.log_account_deletion()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_members int; v_removed int; v_subs jsonb;
begin
  select count(*)::int,
         count(*) filter (where not exists (select 1 from public.workspace_members o
                                             where o.workspace_id = m.workspace_id and o.user_id <> old.id))::int
    into v_members, v_removed
    from public.workspace_members m where m.user_id = old.id;
  select coalesce(jsonb_agg(jsonb_build_object('stripe_subscription_id', s.stripe_subscription_id,
                                               'current_period_end', s.current_period_end)), '[]'::jsonb)
    into v_subs
    from public.workspace_members m
    join public.subscriptions s on s.workspace_id = m.workspace_id
   where m.user_id = old.id
     and not exists (select 1 from public.workspace_members o where o.workspace_id = m.workspace_id and o.user_id <> old.id)
     and s.stripe_subscription_id is not null and s.cancel_at_period_end;
  insert into app.account_deletions (user_ref, memberships, workspaces_removed, scheduled_cancellations)
  values (encode(sha256(convert_to(old.id::text, 'UTF8')), 'hex'), v_members, v_removed, v_subs);
  return old;
end $$;
