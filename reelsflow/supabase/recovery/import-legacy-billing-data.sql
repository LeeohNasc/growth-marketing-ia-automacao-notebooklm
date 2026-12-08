-- Ensaio de migração de dados para uma cópia já atualizada até a migration 27.
-- Execute em transação explícita, depois de importar os dados antigos para as
-- tabelas temporárias pg_temp.legacy_billing_checkout_sessions e legacy_billing_events.
-- As assinaturas e o catálogo precisam estar reconciliados previamente.
lock table public.billing_prices, public.billing_plan_versions in share mode;
lock table public.billing_checkout_sessions, public.billing_events in share row exclusive mode;

do $$
begin
  if exists (
    select 1 from pg_temp.legacy_billing_checkout_sessions s
    left join public.billing_prices p on p.stripe_price_id = s.stripe_price_id
    left join public.billing_plan_versions v on v.id = p.plan_version_id
    where p.id is null or p.billing_interval is distinct from s.billing_interval
      or v.plan is distinct from s.plan
  ) then
    raise exception 'Checkout legado sem correspondência exata no catálogo';
  end if;
end
$$;

insert into public.billing_checkout_sessions (
  id, workspace_id, price_row_id, plan, billing_interval, stripe_price_id,
  stripe_session_id, url, status, created_by, created_at, expires_at
)
select s.id, s.workspace_id, p.id, s.plan, s.billing_interval, s.stripe_price_id,
       s.stripe_session_id, s.url, s.status, s.created_by, s.created_at, s.expires_at
from pg_temp.legacy_billing_checkout_sessions s
join public.billing_prices p on p.stripe_price_id = s.stripe_price_id;

insert into public.billing_events (
  event_id, type, stripe_created, livemode, workspace_id, object_id,
  status, attempts, note, received_at, processed_at
)
select event_id, type, stripe_created, livemode, workspace_id, object_id,
       status, attempts, note, received_at, processed_at
from pg_temp.legacy_billing_events;
