-- Migration 55: Asaas como provedor principal do mercado brasileiro (Sandbox primeiro). Stripe continua no código,
-- preservado para a futura expansão internacional, mas fica DESLIGADO para novas contratações no mercado 'br'.
-- Nada é apagado: assinaturas Stripe existentes continuam funcionando, renovando e sendo canceladas pelo mesmo fluxo.
--
-- Modelo Asaas: cliente (cus_) → assinatura (sub_) → cobranças (pay_), uma por ciclo. O app nunca confia no webhook:
-- relê a assinatura e as cobranças na API e só então aplica o estado (mesma regra usada com a Stripe).
-- Validação: supabase/tests/src/billing-asaas.test.ts. Reversão: docs/rollback/m55_homologacao.sql.

-- 1. Provedor por mercado
alter table public.billing_markets add column payment_provider text not null default 'stripe'
  check (payment_provider in ('stripe', 'asaas'));
update public.billing_markets set payment_provider = 'asaas' where code = 'br';

-- 2. Preços por provedor (o preço da Stripe continua exigindo price_…; o do Asaas é só o valor do catálogo)
alter table public.billing_prices add column provider text not null default 'stripe' check (provider in ('stripe', 'asaas'));
alter table public.billing_prices alter column stripe_price_id drop not null;
alter table public.billing_prices add constraint billing_prices_provider_ref check ((provider = 'stripe') = (stripe_price_id is not null));
drop index if exists public.billing_prices_one_active;
create unique index billing_prices_one_active on public.billing_prices (plan_version_id, billing_interval, livemode, market, provider) where active;

-- Preço vendável: só do provedor do mercado. Stripe no mercado 'br' deixa de ter preço vendável (contratação desligada).
create or replace function app.billing_sellable_price(p_plan text, p_interval text, p_livemode boolean, p_market text)
returns public.billing_prices language sql stable security definer set search_path = '' as $$
  select pr.* from public.billing_prices pr
    join public.billing_plan_versions v on v.id = pr.plan_version_id and v.status = 'active'
    join public.billing_plans p on p.code = v.plan and p.purchasable
    join public.billing_markets m on m.code = pr.market and m.status = 'active' and m.payment_provider = 'stripe'
   where v.plan = p_plan and pr.billing_interval = p_interval and pr.livemode = p_livemode and pr.active and pr.market = p_market
     and pr.provider = 'stripe'
   limit 1
$$;
create or replace function app.billing_sellable_price_asaas(p_plan text, p_interval text, p_livemode boolean, p_market text)
returns public.billing_prices language sql stable security definer set search_path = '' as $$
  select pr.* from public.billing_prices pr
    join public.billing_plan_versions v on v.id = pr.plan_version_id and v.status = 'active'
    join public.billing_plans p on p.code = v.plan and p.purchasable
    join public.billing_markets m on m.code = pr.market and m.status = 'active' and m.payment_provider = 'asaas'
   where v.plan = p_plan and pr.billing_interval = p_interval and pr.livemode = p_livemode and pr.active and pr.market = p_market
     and pr.provider = 'asaas' and pr.currency = 'brl'
   limit 1
$$;
revoke all on function app.billing_sellable_price_asaas(text, text, boolean, text) from public;

-- Catálogo mostra os preços do provedor do mercado.
create or replace function public.billing_catalog(p_livemode boolean default false, p_market text default 'br')
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'plan', p.code, 'name', p.name, 'audience', p.audience, 'tier', p.tier, 'version', v.version,
           'limits', v.limits, 'features', v.features, 'market', p_market,
           'provider', (select m.payment_provider from public.billing_markets m where m.code = p_market),
           'prices', coalesce((select jsonb_object_agg(pr.billing_interval, jsonb_build_object('amount', pr.unit_amount, 'currency', pr.currency))
                                 from public.billing_prices pr join public.billing_markets m on m.code = pr.market
                                where pr.plan_version_id = v.id and pr.active and pr.livemode = p_livemode
                                  and pr.market = p_market and pr.provider = m.payment_provider), '{}'::jsonb))
           order by p.tier), '[]'::jsonb)
    from public.billing_plans p join public.billing_plan_versions v on v.plan = p.code and v.status = 'active'
   where p.purchasable or p.code = 'starter'
$$;
grant execute on function public.billing_catalog(boolean, text) to anon, authenticated, service_role;

-- 3. Assinatura: campos do Asaas (o documento do cliente NÃO é guardado aqui; fica só no Asaas)
alter table public.subscriptions drop constraint if exists subscriptions_provider_check;
alter table public.subscriptions add constraint subscriptions_provider_check check (provider in ('stripe', 'asaas'));
alter table public.subscriptions
  add column asaas_customer_id     text unique,
  add column asaas_subscription_id text unique,
  add column asaas_billing_type    text check (asaas_billing_type in ('PIX', 'BOLETO', 'CREDIT_CARD', 'UNDEFINED')),
  add column asaas_price_row_id    uuid references public.billing_prices (id);
grant select (provider, asaas_billing_type) on public.subscriptions to authenticated;

-- Evento tardio da Stripe (assinatura antiga encerrada) nunca sobrescreve uma assinatura Asaas vigente.
create or replace function app.guard_provider_switch()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.provider = 'asaas' and new.provider = 'stripe' and old.provider_status in ('active', 'past_due') then
    return old;
  end if;
  return new;
end $$;
create trigger subscriptions_provider_switch_guard before update on public.subscriptions
  for each row execute function app.guard_provider_switch();

-- 4. Checkout do Asaas: reaproveita billing_checkout_sessions (uma aberta por workspace)
alter table public.billing_checkout_sessions add column provider text not null default 'stripe' check (provider in ('stripe', 'asaas'));
alter table public.billing_checkout_sessions alter column stripe_price_id drop not null;
alter table public.billing_checkout_sessions add column provider_ref text unique;          -- sub_… do Asaas
alter table public.billing_checkout_sessions add column billing_type text check (billing_type in ('PIX', 'BOLETO', 'CREDIT_CARD', 'UNDEFINED'));
alter table public.billing_checkout_sessions alter column expires_at set default now() + interval '35 minutes';

-- 5. Histórico de pagamentos (conciliação). Valores em centavos; sem dados de cartão.
create table public.billing_payments (
  id              text primary key,                     -- pay_… (Asaas)
  provider        text not null default 'asaas' check (provider in ('asaas', 'stripe')),
  workspace_id    uuid references public.workspaces (id) on delete set null,
  subscription_ref text,
  billing_type    text,
  status          text not null,
  value_cents     bigint not null check (value_cents >= 0),
  net_value_cents bigint check (net_value_cents >= 0),
  due_date        date,
  paid_at         date,
  invoice_url     text check (invoice_url is null or invoice_url ~ '^https://'),
  livemode        boolean not null,
  observed_at     timestamptz not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index billing_payments_ws on public.billing_payments (workspace_id, due_date desc);
alter table public.billing_payments enable row level security;
revoke all on public.billing_payments from anon, authenticated;
grant select (id, billing_type, status, value_cents, due_date, paid_at, invoice_url, created_at, workspace_id)
  on public.billing_payments to authenticated;
create policy billing_payments_select on public.billing_payments for select to authenticated
  using (app.has_role(workspace_id, 'admin'));

-- 6. Funções (somente service_role)
-- 'manage' | 'reuse' | 'replace' | 'create'
create or replace function public.billing_asaas_begin(
  p_workspace uuid, p_user uuid, p_plan text, p_interval text, p_livemode boolean, p_billing_type text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.subscriptions; c public.billing_checkout_sessions; pr public.billing_prices; v_id uuid;
begin
  if p_interval not in ('month', 'year') then raise exception 'invalid interval' using errcode = '22023'; end if;
  if p_billing_type not in ('PIX', 'BOLETO', 'CREDIT_CARD') then raise exception 'invalid billing type' using errcode = '22023'; end if;
  if not app.can_manage_billing(p_workspace, p_user) then raise exception 'permission denied' using errcode = '42501'; end if;
  select * into s from public.subscriptions where workspace_id = p_workspace for update;
  if s.workspace_id is null then raise exception 'workspace not found' using errcode = 'P0002'; end if;
  -- Stripe vigente (assinante antigo): continua na Stripe até encerrar; não abre Asaas em paralelo.
  if s.provider = 'stripe' and s.stripe_subscription_id is not null and s.provider_status in ('active', 'trialing', 'past_due', 'unpaid') then
    return jsonb_build_object('action', 'manage', 'provider', 'stripe');
  end if;
  -- Asaas vigente: gerenciar. Exceção: cancelamento agendado → nova assinatura começa no fim do período pago (reativação).
  if s.provider = 'asaas' and s.asaas_subscription_id is not null and s.provider_status in ('active', 'past_due')
     and not (s.cancel_at_period_end and s.provider_status = 'active') then
    return jsonb_build_object('action', 'manage', 'provider', 'asaas');
  end if;
  pr := app.billing_sellable_price_asaas(p_plan, p_interval, p_livemode, s.market);
  if pr.id is null then raise exception 'plan unavailable' using errcode = '22023'; end if;
  update public.billing_checkout_sessions set status = 'expired'
   where workspace_id = p_workspace and status in ('creating', 'open') and expires_at < now();
  select * into c from public.billing_checkout_sessions where workspace_id = p_workspace and status in ('creating', 'open');
  if c.id is not null then
    if c.provider = 'asaas' and c.price_row_id = pr.id and c.billing_type = p_billing_type and c.status = 'open' and c.url is not null then
      return jsonb_build_object('action', 'reuse', 'checkout_id', c.id, 'url', c.url);
    end if;
    if c.provider = 'asaas' and c.status = 'open' and c.provider_ref is not null then
      return jsonb_build_object('action', 'replace', 'checkout_id', c.id, 'subscription_id', c.provider_ref);
    end if;
    if c.created_at > now() - interval '2 minutes' then raise exception 'checkout in progress' using errcode = '55P03'; end if;
    update public.billing_checkout_sessions set status = 'failed' where id = c.id;
  end if;
  insert into public.billing_checkout_sessions (workspace_id, price_row_id, plan, billing_interval, provider, billing_type, created_by)
  values (p_workspace, pr.id, p_plan, p_interval, 'asaas', p_billing_type, p_user) returning id into v_id;
  return jsonb_build_object('action', 'create', 'checkout_id', v_id, 'customer_id', s.asaas_customer_id,
                            'amount', pr.unit_amount, 'currency', pr.currency, 'price_row_id', pr.id,
                            'start_date', case when s.provider = 'asaas' and s.cancel_at_period_end and s.current_period_end > now()
                                               then (s.current_period_end at time zone 'America/Sao_Paulo')::date end);
end $$;

create or replace function public.billing_asaas_set_customer(p_workspace uuid, p_customer text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_customer !~ '^cus_[A-Za-z0-9]+$' then raise exception 'invalid customer' using errcode = '22023'; end if;
  update public.subscriptions set asaas_customer_id = p_customer
   where workspace_id = p_workspace and (asaas_customer_id is null or asaas_customer_id = p_customer);
  if not found then raise exception 'customer already linked' using errcode = '23505'; end if;
end $$;

create or replace function public.billing_asaas_checkout_update(p_checkout uuid, p_status text, p_ref text default null, p_url text default null)
returns void language sql security definer set search_path = '' as $$
  update public.billing_checkout_sessions
     set status = p_status, provider_ref = coalesce(p_ref, provider_ref), url = coalesce(p_url, url),
         expires_at = case when p_status = 'open' then now() + interval '24 hours' else expires_at end
   where id = p_checkout and provider = 'asaas';
$$;

-- Estado derivado no app (assinatura + cobranças relidas na API). Retorna 'applied' | 'stale' | 'duplicate' |
-- 'pending' | 'unknown_subscription' | 'value_mismatch'.
create or replace function public.billing_asaas_apply(
  p_workspace uuid, p_customer text, p_subscription text, p_state text, p_value_cents bigint, p_cycle text,
  p_billing_type text, p_period_end timestamptz, p_cancel_at_period_end boolean, p_observed_at timestamptz)
returns text language plpgsql security definer set search_path = '' as $$
declare s public.subscriptions; c public.billing_checkout_sessions; pr public.billing_prices; v public.billing_plan_versions;
        v_paid boolean; v_old text; v_new text;
begin
  if p_state not in ('active', 'past_due', 'incomplete', 'canceled', 'unpaid') then raise exception 'invalid state' using errcode = '22023'; end if;
  select * into s from public.subscriptions where workspace_id = p_workspace for update;
  if s.workspace_id is null then raise exception 'workspace not found' using errcode = 'P0002'; end if;
  if s.asaas_customer_id is null or s.asaas_customer_id <> p_customer then raise exception 'customer mismatch' using errcode = '42501'; end if;
  -- O preço vem do checkout que ESTE workspace abriu para essa assinatura (nunca do payload).
  select * into c from public.billing_checkout_sessions where provider = 'asaas' and provider_ref = p_subscription and workspace_id = p_workspace;
  if c.id is null then
    if s.asaas_subscription_id = p_subscription then select * into pr from public.billing_prices where id = s.asaas_price_row_id;
    else return 'unknown_subscription'; end if;
  else
    select * into pr from public.billing_prices where id = c.price_row_id;
  end if;
  select * into v from public.billing_plan_versions where id = pr.plan_version_id;
  -- Valor e ciclo precisam bater com o catálogo (assinatura alterada fora do app não concede plano).
  if p_value_cents <> pr.unit_amount or p_cycle <> (case pr.billing_interval when 'month' then 'MONTHLY' else 'YEARLY' end) then
    return 'value_mismatch';
  end if;
  v_paid := p_state in ('active', 'past_due');
  -- Outra assinatura vigente: a nova só substitui se estiver PAGA e a vigente for Asaas com cancelamento agendado
  -- (reativação). Stripe vigente nunca é substituída aqui.
  if s.provider_status in ('active', 'trialing', 'past_due') and coalesce(s.asaas_subscription_id, s.stripe_subscription_id) is not null
     and s.asaas_subscription_id is distinct from p_subscription then
    if not v_paid then return 'stale'; end if;
    if not (s.provider = 'asaas' and s.cancel_at_period_end) then return 'duplicate'; end if;
  end if;
  if s.asaas_subscription_id = p_subscription and s.provider_synced_at is not null and p_observed_at < s.provider_synced_at then
    return 'stale';
  end if;
  if not v_paid and not coalesce(s.asaas_subscription_id = p_subscription and s.provider_status in ('active', 'past_due'), false) then
    update public.subscriptions set provider = 'asaas', asaas_subscription_id = p_subscription, asaas_price_row_id = pr.id,
           asaas_billing_type = p_billing_type, billing_interval = pr.billing_interval, provider_status = p_state,
           provider_synced_at = p_observed_at
     where workspace_id = p_workspace;
    if c.id is not null and p_state = 'canceled' then update public.billing_checkout_sessions set status = 'expired' where id = c.id; end if;
    return 'pending';
  end if;
  v_old := s.plan;
  v_new := case when v_paid then v.plan else 'starter' end;
  update public.subscriptions
     set provider = 'asaas', asaas_subscription_id = p_subscription, asaas_price_row_id = pr.id, asaas_billing_type = p_billing_type,
         billing_interval = pr.billing_interval, provider_status = p_state, current_period_end = p_period_end,
         cancel_at_period_end = coalesce(p_cancel_at_period_end, false), trial_end = null, provider_synced_at = p_observed_at,
         plan = v_new, plan_version_id = case when v_paid then v.id else null end,
         status = case when p_state = 'past_due' then 'past_due' else 'active' end
   where workspace_id = p_workspace;
  if c.id is not null and v_paid then update public.billing_checkout_sessions set status = 'completed' where id = c.id; end if;
  if v_old is distinct from v_new then
    perform app.audit(p_workspace, 'billing.plan_changed', 'subscription', p_subscription,
      jsonb_build_object('plan', jsonb_build_array(v_old, v_new), 'provider', 'asaas', 'provider_status', p_state));
  end if;
  return 'applied';
end $$;

create or replace function public.billing_payment_upsert(
  p_id text, p_workspace uuid, p_subscription text, p_billing_type text, p_status text, p_value_cents bigint,
  p_net_cents bigint, p_due date, p_paid date, p_invoice_url text, p_livemode boolean, p_observed_at timestamptz)
returns void language sql security definer set search_path = '' as $$
  insert into public.billing_payments (id, workspace_id, subscription_ref, billing_type, status, value_cents, net_value_cents,
                                       due_date, paid_at, invoice_url, livemode, observed_at)
  values (p_id, p_workspace, p_subscription, p_billing_type, p_status, p_value_cents, p_net_cents, p_due, p_paid, p_invoice_url,
          p_livemode, p_observed_at)
  on conflict (id) do update set status = excluded.status, billing_type = excluded.billing_type, value_cents = excluded.value_cents,
         net_value_cents = excluded.net_value_cents, due_date = excluded.due_date, paid_at = excluded.paid_at,
         invoice_url = excluded.invoice_url, observed_at = excluded.observed_at, updated_at = now()
   where public.billing_payments.observed_at <= excluded.observed_at;
$$;

create or replace function public.billing_workspace_for_asaas(p_customer text, p_subscription text)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select workspace_id from public.subscriptions where asaas_subscription_id = p_subscription),
    (select workspace_id from public.billing_checkout_sessions where provider = 'asaas' and provider_ref = p_subscription),
    (select workspace_id from public.subscriptions where asaas_customer_id = p_customer))
$$;

-- Cancelamento pelo app: a assinatura no Asaas é removida (sem cobranças futuras); o acesso segue até o fim do período pago.
create or replace function public.billing_asaas_manage_context(p_workspace uuid, p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.subscriptions;
begin
  if not app.can_manage_billing(p_workspace, p_user) then raise exception 'permission denied' using errcode = '42501'; end if;
  select * into s from public.subscriptions where workspace_id = p_workspace;
  return jsonb_build_object('provider', s.provider, 'customer_id', s.asaas_customer_id, 'subscription_id', s.asaas_subscription_id,
                            'provider_status', s.provider_status, 'period_end', s.current_period_end,
                            'cancel_at_period_end', s.cancel_at_period_end, 'price_row_id', s.asaas_price_row_id,
                            'billing_type', s.asaas_billing_type);
end $$;

create or replace function public.billing_asaas_mark_cancel(p_workspace uuid)
returns void language sql security definer set search_path = '' as $$
  update public.subscriptions set cancel_at_period_end = true where workspace_id = p_workspace and provider = 'asaas';
$$;

-- Reconciliação: assinaturas Asaas não relidas há p_age, incluindo as que terminam o período (rebaixamento no fim).
create or replace function public.billing_asaas_reconcile_candidates(p_age interval default interval '24 hours', p_limit integer default 100)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('workspace_id', workspace_id, 'customer_id', asaas_customer_id,
                                               'subscription_id', asaas_subscription_id)), '[]'::jsonb)
    from (select workspace_id, asaas_customer_id, asaas_subscription_id from public.subscriptions
           where provider = 'asaas' and asaas_subscription_id is not null
             and (provider_synced_at is null or provider_synced_at < now() - p_age
                  or (cancel_at_period_end and current_period_end < now() and provider_status in ('active', 'past_due'))
                  or (provider_status = 'past_due'))
           order by provider_synced_at nulls first limit p_limit) t
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.billing_asaas_begin(uuid, uuid, text, text, boolean, text)',
    'public.billing_asaas_set_customer(uuid, text)',
    'public.billing_asaas_checkout_update(uuid, text, text, text)',
    'public.billing_asaas_apply(uuid, text, text, text, bigint, text, text, timestamptz, boolean, timestamptz)',
    'public.billing_payment_upsert(text, uuid, text, text, text, bigint, bigint, date, date, text, boolean, timestamptz)',
    'public.billing_workspace_for_asaas(text, text)',
    'public.billing_asaas_manage_context(uuid, uuid)',
    'public.billing_asaas_mark_cancel(uuid)',
    'public.billing_asaas_reconcile_candidates(interval, integer)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- 7. Nenhum preço é semeado aqui (regra do catálogo). Preços de Sandbox: scripts/billing/asaas_sandbox_prices.sql,
--    aplicado à parte, com autorização, só em homologação.
