-- Homologação LOCAL de cobrança: dados FICTÍCIOS num Supabase local isolado. NUNCA rodar na produção.
-- Pré-condição: os usuários homolog-a@exemplo.test e homolog-b@exemplo.test já existem (criados pelo Auth local).
do $$
begin
  if exists (select 1 from auth.users where email not like '%@exemplo.test') then
    raise exception 'banco com usuários reais: este seed só roda num Supabase local vazio';
  end if;
end $$;

-- Workspaces: A (compra), A2 (desistência no checkout), B (outro cliente, para isolamento)
with u as (select id, email from auth.users where email in ('homolog-a@exemplo.test', 'homolog-b@exemplo.test'))
insert into public.workspaces (name, slug, created_by)
select n, s, (select id from u where email = e)
from (values ('Homologação A', 'homolog-a', 'homolog-a@exemplo.test'),
             ('Homologação A2', 'homolog-a2', 'homolog-a@exemplo.test'),
             ('Homologação B', 'homolog-b', 'homolog-b@exemplo.test')) v(n, s, e);
insert into public.workspace_members (workspace_id, user_id, role)
select id, created_by, 'owner' from public.workspaces where slug like 'homolog-%' on conflict do nothing;
insert into public.subscriptions (workspace_id, plan)
select id, 'starter' from public.workspaces where slug like 'homolog-%'
on conflict (workspace_id) do update set plan = 'starter';

-- Catálogo: ativa as versões provisórias e cadastra preços FICTÍCIOS de teste (livemode = false).
select public.billing_activate_plan_version(id) from public.billing_plan_versions
 where (plan, version) in (('business', 1), ('pro', 2), ('premium', 1));
insert into public.billing_prices (plan_version_id, billing_interval, unit_amount, stripe_price_id, livemode)
select v.id, p.iv, p.amount, p.price, false
from (values ('business', 1, 'month', 1000, 'price_localbusinessmonth'),
             ('business', 1, 'year', 10000, 'price_localbusinessyear'),
             ('pro', 2, 'month', 2000, 'price_localpromonth'),
             ('pro', 2, 'year', 20000, 'price_localproyear'),
             ('premium', 1, 'month', 3000, 'price_localpremiummonth')) p(plan, ver, iv, amount, price)
join public.billing_plan_versions v on v.plan = p.plan and v.version = p.ver;
