-- Desfaz pro_v3_homolog_30gb.sql com o último backup: limites do Pro V3 e assinatura do workspace de teste.
begin;
do $$
declare b app.pro_v3_test_backup;
begin
  select * into b from app.pro_v3_test_backup order by id desc limit 1;
  if b.id is null then raise exception 'sem backup'; end if;
  update public.billing_plan_versions set limits = b.v3_limits where plan = 'pro' and version = 3 and status = 'draft';
  update public.subscriptions set plan = b.sub->>'plan', plan_version_id = nullif(b.sub->>'plan_version_id','')::uuid
   where workspace_id = b.ws;
  perform app.audit(b.ws, 'billing.pro_v3_test_unpinned', 'subscription', b.ws::text, '{}'::jsonb);
end $$;
commit;
