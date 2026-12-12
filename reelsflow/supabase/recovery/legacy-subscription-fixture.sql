-- Somente banco descartável, com migrations 1–27 já aplicadas.
begin;
insert into auth.users (id,email) values ('10000000-0000-4000-8000-000000000001','legado@exemplo.test');
insert into public.workspaces (id,name,slug,created_by) values
 ('10000000-0000-4000-8000-000000000002','Legado fictício','legado-ficticio','10000000-0000-4000-8000-000000000001');
insert into public.subscriptions (workspace_id,plan) values ('10000000-0000-4000-8000-000000000002','starter')
on conflict (workspace_id) do nothing;
update public.subscriptions set provider='stripe', stripe_customer_id='cus_FixtureRC1',
 stripe_subscription_id='sub_FixtureRC1', stripe_price_id='price_LegadoRC1',
 billing_interval='month', provider_status='active', provider_synced_at='2026-01-01 00:00+00'
where workspace_id='10000000-0000-4000-8000-000000000002';
insert into public.billing_prices (plan_version_id,billing_interval,unit_amount,stripe_price_id,active)
select id,'month',1200,'price_LegadoRC1',false
from public.billing_plan_versions where plan='starter' order by version limit 1;

savepoint before_reconcile;
do $fixture$
declare
  ws constant uuid := '10000000-0000-4000-8000-000000000002';
  seen constant timestamptz := '2026-02-01 00:00+00';
begin
  for attempt in 1..2 loop
    if public.billing_apply_subscription(ws,'cus_FixtureRC1','sub_FixtureRC1',
      'price_LegadoRC1','active',seen + interval '1 month',false,seen) is distinct from 'applied'
    then raise exception 'reconciliação não aplicou a leitura válida'; end if;
  end loop;
  if not exists (
    select 1 from public.subscriptions s join public.billing_prices p on p.plan_version_id=s.plan_version_id
    where s.workspace_id=ws and s.stripe_subscription_id='sub_FixtureRC1'
      and p.stripe_price_id='price_LegadoRC1' and s.current_period_end=seen + interval '1 month'
  ) or (select count(*) from public.subscriptions where workspace_id=ws) <> 1
  then raise exception 'estado legado ou preço versionado não foi preservado'; end if;
  if public.billing_apply_subscription(ws,'cus_FixtureRC1','sub_FixtureRC1',
     'price_LegadoRC1','canceled',seen,false,seen - interval '1 day') is distinct from 'stale'
     or public.billing_apply_subscription(ws,'cus_FixtureRC1','sub_OtraRC1',
     'price_LegadoRC1','active',seen,false,seen) is distinct from 'duplicate'
     or public.billing_apply_subscription(ws,'cus_FixtureRC1','sub_FixtureRC1',
     'price_Desconhecido','active',seen,false,seen) is distinct from 'unknown_price'
  then raise exception 'estado antigo, duplicado ou preço desconhecido não foi recusado'; end if;
end
$fixture$;
rollback to before_reconcile;
do $fixture$
begin
  if not exists (
    select 1 from public.subscriptions where workspace_id='10000000-0000-4000-8000-000000000002'
     and stripe_subscription_id='sub_FixtureRC1' and provider_synced_at='2026-01-01 00:00+00' and current_period_end is null
  ) then raise exception 'rollback não restaurou o estado legado'; end if;
end
$fixture$;
rollback;
select 'Assinatura legada, catálogo, reprocessamento, leitura antiga, duplicação e rollback: OK';
