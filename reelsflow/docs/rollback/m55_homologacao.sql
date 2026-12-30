-- Reversão da migration 55 (billing_asaas). Transação única. Uso: psql "$DB" -v ON_ERROR_STOP=1 -1 -f docs/rollback/m55_homologacao.sql
-- Pré-condição: nenhuma assinatura Asaas vigente (o script recusa se houver). Histórico de pagamentos é PRESERVADO em
-- app.billing_payments_m55_backup antes de remover a tabela pública. Assinaturas Stripe não são tocadas.
do $$ begin
  if exists (select 1 from public.subscriptions where provider = 'asaas' and provider_status in ('active', 'past_due')) then
    raise exception 'há assinaturas Asaas vigentes: cancele/migre antes de reverter';
  end if;
end $$;
create table if not exists app.billing_payments_m55_backup as select * from public.billing_payments;
insert into app.billing_payments_m55_backup select * from public.billing_payments p where not exists (select 1 from app.billing_payments_m55_backup b where b.id = p.id);

drop trigger if exists subscriptions_provider_switch_guard on public.subscriptions;
drop function if exists app.guard_provider_switch();
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('billing_asaas_begin', 'billing_asaas_set_customer', 'billing_asaas_checkout_update',
              'billing_asaas_apply', 'billing_payment_upsert', 'billing_workspace_for_asaas', 'billing_asaas_manage_context',
              'billing_asaas_mark_cancel', 'billing_asaas_reconcile_candidates') loop
    execute format('drop function %s', r.sig);
  end loop;
end $$;
drop function if exists app.billing_sellable_price_asaas(text, text, boolean, text);
drop table if exists public.billing_payments;

-- checkout sessions: remove linhas Asaas (sessões de pagamento, não dados de cliente) e as colunas
delete from public.billing_checkout_sessions where provider = 'asaas';
alter table public.billing_checkout_sessions drop column if exists provider_ref, drop column if exists billing_type, drop column if exists provider;
alter table public.billing_checkout_sessions alter column stripe_price_id set not null;

-- assinaturas: workspaces que só tiveram Asaas (encerrado) voltam a provider 'stripe' sem IDs (= sem assinatura)
revoke select (provider, asaas_billing_type) on public.subscriptions from authenticated;
update public.subscriptions set provider = case when stripe_subscription_id is not null then 'stripe' end where provider = 'asaas';
alter table public.subscriptions drop column if exists asaas_price_row_id, drop column if exists asaas_billing_type,
  drop column if exists asaas_subscription_id, drop column if exists asaas_customer_id;
alter table public.subscriptions drop constraint if exists subscriptions_provider_check;
alter table public.subscriptions add constraint subscriptions_provider_check check (provider in ('stripe'));

-- preços: desativa e remove os do Asaas; volta índice e funções da mig 52/53
delete from public.billing_prices where provider = 'asaas';
alter table public.billing_prices drop constraint if exists billing_prices_provider_ref;
alter table public.billing_prices alter column stripe_price_id set not null;
drop index if exists public.billing_prices_one_active;
create unique index billing_prices_one_active on public.billing_prices (plan_version_id, billing_interval, livemode, market) where active;
alter table public.billing_prices drop column if exists provider;

-- app.billing_sellable_price (mig 52)
create or replace function app.billing_sellable_price(p_plan text, p_interval text, p_livemode boolean, p_market text)
returns public.billing_prices language sql stable security definer set search_path = '' as $$
  select pr.* from public.billing_prices pr
    join public.billing_plan_versions v on v.id = pr.plan_version_id and v.status = 'active'
    join public.billing_plans p on p.code = v.plan and p.purchasable
    join public.billing_markets m on m.code = pr.market and m.status = 'active'
   where v.plan = p_plan and pr.billing_interval = p_interval and pr.livemode = p_livemode and pr.active and pr.market = p_market
   limit 1
$$;
-- assinatura antiga (3 argumentos) continua funcionando: mercado brasileiro

-- public.billing_catalog (mig 53)
create or replace function public.billing_catalog(p_livemode boolean default false, p_market text default 'br')
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'plan', p.code, 'name', p.name, 'audience', p.audience, 'tier', p.tier, 'version', v.version,
           'limits', v.limits, 'features', v.features, 'market', p_market,
           'prices', coalesce((select jsonb_object_agg(pr.billing_interval, jsonb_build_object('amount', pr.unit_amount, 'currency', pr.currency))
                                 from public.billing_prices pr where pr.plan_version_id = v.id and pr.active
                                  and pr.livemode = p_livemode and pr.market = p_market), '{}'::jsonb))
           order by p.tier), '[]'::jsonb)
    from public.billing_plans p join public.billing_plan_versions v on v.plan = p.code and v.status = 'active'
   where p.purchasable or p.code = 'starter'
$$;
grant execute on function public.billing_catalog(boolean, text) to anon, authenticated, service_role;

alter table public.billing_markets drop column if exists payment_provider;
