-- Rollback da migration 20261203000022_billing_stripe.sql (cobrança Stripe).
-- ATENÇÃO: perde o vínculo workspace ↔ Stripe e o histórico de eventos/checkout. Antes, confirme:
--   select count(*) from public.subscriptions where stripe_subscription_id is not null;  -- deve ser 0
begin;
do $$ begin
  if exists (select 1 from public.subscriptions where stripe_subscription_id is not null) then
    raise exception 'há assinaturas Stripe vinculadas; não fazer rollback sem plano de migração';
  end if;
end $$;
drop function if exists public.billing_reconcile_candidates(interval, integer);
drop function if exists public.billing_workspace_for_customer(text);
drop function if exists public.billing_apply_subscription(uuid, text, text, text, text, timestamptz, boolean, timestamptz, timestamptz);
drop function if exists public.billing_event_finish(text, text, uuid, text);
drop function if exists public.billing_event_begin(text, text, timestamptz, boolean, text);
drop function if exists public.billing_checkout_by_session(text, text);
drop function if exists public.billing_checkout_update(uuid, text, text, text, timestamptz);
drop function if exists public.billing_set_customer(uuid, text);
drop function if exists public.billing_begin_checkout(uuid, uuid, text, text, boolean);
drop function if exists public.billing_price_lookup(text);
drop function if exists app.billing_sellable_price(text, text, boolean);
drop function if exists app.can_manage_billing(uuid, uuid);
drop table if exists public.billing_events;
drop table if exists public.billing_checkout_sessions;
alter table public.subscriptions
  drop column if exists provider, drop column if exists stripe_customer_id, drop column if exists stripe_subscription_id,
  drop column if exists stripe_price_id, drop column if exists billing_interval, drop column if exists provider_status,
  drop column if exists current_period_end, drop column if exists cancel_at_period_end, drop column if exists trial_end,
  drop column if exists provider_synced_at;
revoke select (workspace_id, plan, plan_version_id, status, limits, created_at, updated_at) on public.subscriptions from authenticated;
grant select on public.subscriptions to authenticated;
commit;
