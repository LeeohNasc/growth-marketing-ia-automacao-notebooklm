-- Reverte a execução aberta de plano_teste_criar.sql. Remove SOMENTE:
--  • pagamentos cuja assinatura veio de checkout de um preço do teste E que não existiam antes;
--  • checkouts com price_row_id de um preço do teste E que não existiam antes (a FK prova a origem);
--  • os preços, a versão e o plano registrados (por id). Nada é aposentado (status 'retired' é irreversível).
-- Restaura as colunas de cobrança da assinatura do workspace a partir do registro (sub_antes).
-- Ao final grava e devolve a verificação; aborta (sem efeito) se algo não bater.
do $$
declare e backup_plano_teste.execucao; ant public.subscriptions; refs text[]; n_pay int; n_chk int; ver jsonb;
begin
  select * into e from backup_plano_teste.execucao where revertido_em is null for update;
  if e.run_id is null then raise exception 'nenhuma execução aberta'; end if;
  ant := jsonb_populate_record(null::public.subscriptions, e.sub_antes);
  select coalesce(array_agg(provider_ref) filter (where provider_ref is not null), '{}') into refs
    from public.billing_checkout_sessions where price_row_id = any (e.price_ids) and id <> all (e.checkouts_antes);
  delete from public.billing_payments where workspace_id = e.workspace_id and subscription_ref = any (refs) and id <> all (e.pagamentos_antes);
  get diagnostics n_pay = row_count;
  delete from public.billing_checkout_sessions where price_row_id = any (e.price_ids) and id <> all (e.checkouts_antes);
  get diagnostics n_chk = row_count;
  update public.subscriptions s set plan = ant.plan, status = ant.status, limits = ant.limits, provider_ref = ant.provider_ref,
    plan_version_id = ant.plan_version_id, provider = ant.provider, stripe_customer_id = ant.stripe_customer_id,
    stripe_subscription_id = ant.stripe_subscription_id, stripe_price_id = ant.stripe_price_id, billing_interval = ant.billing_interval,
    provider_status = ant.provider_status, current_period_end = ant.current_period_end, cancel_at_period_end = ant.cancel_at_period_end,
    trial_end = ant.trial_end, provider_synced_at = ant.provider_synced_at, market = ant.market, asaas_customer_id = ant.asaas_customer_id,
    asaas_subscription_id = ant.asaas_subscription_id, asaas_billing_type = ant.asaas_billing_type, asaas_price_row_id = ant.asaas_price_row_id
   where s.workspace_id = e.workspace_id;
  delete from public.billing_prices where id = any (e.price_ids);
  delete from public.billing_plan_versions where id = e.version_id;
  delete from public.billing_plans where code = e.plan_code and not exists (select 1 from public.billing_plan_versions where plan = e.plan_code);
  ver := jsonb_build_object(
    'pagamentos_removidos', n_pay, 'checkouts_removidos', n_chk, 'refs_asaas', to_jsonb(refs),
    'assinatura_igual', (select (to_jsonb(s) - 'updated_at') = (e.sub_antes - 'updated_at') from public.subscriptions s where s.workspace_id = e.workspace_id),
    'checkouts_antes_preservados', (select count(*) from public.billing_checkout_sessions where id = any (e.checkouts_antes)) = cardinality(e.checkouts_antes),
    'pagamentos_antes_preservados', (select count(*) from public.billing_payments where id = any (e.pagamentos_antes)) = cardinality(e.pagamentos_antes),
    'plano_teste_ausente', not exists (select 1 from public.billing_plans where code = e.plan_code),
    'pro_v3_inalterado', coalesce((select status from public.billing_plan_versions where plan = 'pro' and version = 3), 'inexistente') = e.pro_v3_status);
  if not ((ver->>'assinatura_igual')::boolean and (ver->>'checkouts_antes_preservados')::boolean and (ver->>'pagamentos_antes_preservados')::boolean
          and (ver->>'plano_teste_ausente')::boolean and (ver->>'pro_v3_inalterado')::boolean) then
    raise exception 'verificação falhou: %', ver;
  end if;
  update backup_plano_teste.execucao set revertido_em = now(), verificacao = ver where run_id = e.run_id;
end $$;
select run_id, revertido_em, verificacao from backup_plano_teste.execucao order by criado_em desc limit 1;
