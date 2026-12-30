-- Preços do Asaas em SANDBOX (livemode = false) para o plano único Pro v3: R$ 99,90/mês e R$ 899,10/ano (−25%).
-- Só homologação/local, com autorização. Idempotente. Não vale para produção (livemode = true exige outro cadastro).
-- Reversão: update public.billing_prices set active = false where provider = 'asaas' and livemode = false and market = 'br';
insert into public.billing_prices (plan_version_id, billing_interval, currency, unit_amount, provider, livemode, market)
select v.id, x.i, 'brl', x.a, 'asaas', false, 'br'
  from public.billing_plan_versions v, (values ('month', 9990), ('year', 89910)) x(i, a)
 where v.plan = 'pro' and v.version = 3
on conflict do nothing;
