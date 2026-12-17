\set ON_ERROR_STOP on
begin;
-- DDL das duas tabelas da migration 12 do commit c8b7c3b, com nomes temporários.
-- FKs para tabelas permanentes ficam no destino: PostgreSQL as proíbe em tabelas temporárias.
create temp table legacy_billing_checkout_sessions (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null,
  plan              text not null,
  billing_interval  text not null check (billing_interval in ('month', 'year')),
  stripe_price_id   text not null,
  stripe_session_id text unique,
  url               text,
  status            text not null default 'creating' check (status in ('creating', 'open', 'completed', 'expired', 'failed')),
  created_by        uuid,
  created_at        timestamptz not null default now(),
  expires_at        timestamptz not null default now() + interval '35 minutes'
);

create temp table legacy_billing_events (
  event_id     text primary key,               -- evt_… (Stripe)
  type         text not null,
  stripe_created timestamptz not null,
  livemode     boolean not null,
  workspace_id uuid,
  object_id    text,                           -- sub_/cs_/in_ para diagnóstico (sem dados de cartão)
  status       text not null default 'processing' check (status in ('processing', 'processed', 'ignored', 'failed')),
  attempts     integer not null default 1,
  note         text,
  received_at  timestamptz not null default now(),
  processed_at timestamptz
);

insert into public.billing_prices (plan_version_id, billing_interval, unit_amount, stripe_price_id, active)
select id, 'month', 100, 'price_CriaflowFixture', false
from public.billing_plan_versions where plan = 'starter' order by version limit 1;

insert into legacy_billing_checkout_sessions (id,workspace_id,plan,billing_interval,stripe_price_id,status)
select '12345678-0000-4000-8000-000000000031',id,'starter','month','price_CriaflowFixture','completed'
from public.workspaces where slug = 'estudio-aurora';
insert into legacy_billing_events (event_id,type,stripe_created,livemode,status,attempts)
values ('evt_criaflow_fixture','checkout.session.completed',now(),false,'processed',2);

savepoint before_import;
\ir ../../supabase/recovery/import-legacy-billing-data.sql

do $$
begin
  if not exists (
    select 1 from public.billing_checkout_sessions s join public.billing_prices p on p.id=s.price_row_id
    where s.id='12345678-0000-4000-8000-000000000031' and p.stripe_price_id='price_CriaflowFixture'
      and s.status='completed'
  ) or not exists (
    select 1 from public.billing_events where event_id='evt_criaflow_fixture' and attempts=2 and status='processed'
  ) then raise exception 'Importação não preservou os registros fictícios'; end if;
end
$$;

do $$
begin
  if public.billing_event_begin('evt_criaflow_fixture','checkout.session.completed',now(),false,null) <> 'skip'
     or (select attempts from public.billing_events where event_id='evt_criaflow_fixture') <> 2 then
    raise exception 'Evento legado processado foi reaberto';
  end if;
  if not (select bool_and(relrowsecurity) from pg_class where oid in (
    'public.billing_checkout_sessions'::regclass, 'public.billing_events'::regclass
  )) or has_table_privilege('authenticated', 'public.billing_events', 'SELECT')
     or has_table_privilege('authenticated', 'public.billing_checkout_sessions', 'SELECT') then
    raise exception 'Proteção de cobrança incompatível com a migration 22';
  end if;
  if not exists (
    select 1 from pg_trigger where tgrelid='public.billing_prices'::regclass
      and tgname='billing_prices_guard' and tgenabled <> 'D'
  ) then raise exception 'Gatilho do catálogo ausente'; end if;
  begin
    update public.billing_checkout_sessions set price_row_id='00000000-0000-4000-8000-000000000031'
      where id='12345678-0000-4000-8000-000000000031';
    raise exception 'FK do catálogo permitiu preço inexistente';
  exception when foreign_key_violation then null;
  end;
end
$$;

rollback to before_import;
do $$
begin
  if exists (select 1 from public.billing_checkout_sessions where id='12345678-0000-4000-8000-000000000031')
     or exists (select 1 from public.billing_events where event_id='evt_criaflow_fixture') then
    raise exception 'Rollback não desfez a importação';
  end if;
end
$$;
rollback;
select 'Importação legada, idempotência de evento, RLS, FK, gatilho e rollback: OK';
