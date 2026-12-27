-- Reversão da execução r20261227024335376 (homologação criaflow-demo), restrita a IDs literais inventariados.
-- Cada passo exige afetar exatamente o número esperado de linhas; qualquer divergência aborta TUDO (sem efeito).
-- Não toca backup, dados anteriores, Pro V3 nem outros workspaces.
do $$
declare
  run  constant text := 'r20261227024335376';
  ws   constant uuid := 'e9fa33fd-0fe1-4415-8bae-b672476f64f2';
  chk  constant uuid := '9c1585ad-baa1-41ec-a6b0-39d58227e503';
  sub  constant text := 'sub_9w8bk3kadiyqm6iy';
  cus  constant text := 'cus_000010580238';
  ver  constant uuid := 'f71a1f29-66f8-44b6-8d0e-9f7ea6418ad0';
  pm   constant uuid := '2c6fe91a-abf0-42ba-b7e3-59ffbadd7605';
  pa   constant uuid := 'd0003459-d961-4a91-bb61-0df615e93705';
  e backup_plano_teste.execucao; ant public.subscriptions; n int; res jsonb;
begin
  select * into e from backup_plano_teste.execucao where run_id = run and revertido_em is null and workspace_id = ws for update;
  if e.run_id is null then raise exception 'execução % não está aberta para o workspace', run; end if;
  if e.version_id <> ver or not (e.price_ids @> array[pm, pa] and array[pm, pa] @> e.price_ids) then raise exception 'IDs não conferem com o registro'; end if;
  -- travas: nenhum outro uso dos IDs do teste
  if (select count(*) from public.billing_checkout_sessions where price_row_id in (pm, pa)) <> 1 then raise exception 'há outros checkouts com preços do teste'; end if;
  if exists (select 1 from public.subscriptions where plan = 'teste_homolog' or plan_version_id = ver or asaas_price_row_id in (pm, pa)) then raise exception 'há assinatura usando plano/versão/preço do teste'; end if;
  if exists (select 1 from public.billing_payments where subscription_ref = sub) then raise exception 'há pagamentos da assinatura do teste'; end if;
  if exists (select 1 from public.billing_events where object_id in (sub, cus)) then raise exception 'há eventos de cobrança do teste'; end if;
  if (select asaas_customer_id from public.subscriptions where workspace_id = ws) is distinct from cus then raise exception 'cliente Asaas do workspace não é o do teste'; end if;
  if exists (select 1 from public.billing_plan_versions where plan = 'teste_homolog' and id <> ver) then raise exception 'há outra versão do plano de teste'; end if;

  delete from public.billing_checkout_sessions where id = chk and workspace_id = ws and provider_ref = sub and price_row_id = pm;
  get diagnostics n = row_count; if n <> 1 then raise exception 'checkout: % linhas', n; end if;

  ant := jsonb_populate_record(null::public.subscriptions, e.sub_antes);
  update public.subscriptions s set plan = ant.plan, status = ant.status, limits = ant.limits, provider_ref = ant.provider_ref,
    plan_version_id = ant.plan_version_id, provider = ant.provider, stripe_customer_id = ant.stripe_customer_id,
    stripe_subscription_id = ant.stripe_subscription_id, stripe_price_id = ant.stripe_price_id, billing_interval = ant.billing_interval,
    provider_status = ant.provider_status, current_period_end = ant.current_period_end, cancel_at_period_end = ant.cancel_at_period_end,
    trial_end = ant.trial_end, provider_synced_at = ant.provider_synced_at, market = ant.market, asaas_customer_id = ant.asaas_customer_id,
    asaas_subscription_id = ant.asaas_subscription_id, asaas_billing_type = ant.asaas_billing_type, asaas_price_row_id = ant.asaas_price_row_id
   where s.workspace_id = ws and s.asaas_customer_id = cus;
  get diagnostics n = row_count; if n <> 1 then raise exception 'assinatura: % linhas', n; end if;

  delete from public.billing_prices where id in (pm, pa) and plan_version_id = ver;
  get diagnostics n = row_count; if n <> 2 then raise exception 'preços: % linhas', n; end if;
  delete from public.billing_plan_versions where id = ver and plan = 'teste_homolog';
  get diagnostics n = row_count; if n <> 1 then raise exception 'versão: % linhas', n; end if;
  delete from public.billing_plans where code = 'teste_homolog';
  get diagnostics n = row_count; if n <> 1 then raise exception 'plano: % linhas', n; end if;

  res := jsonb_build_object(
    'assinatura_igual_backup', (select (to_jsonb(s) - 'updated_at') = (e.sub_antes - 'updated_at') from public.subscriptions s where s.workspace_id = ws),
    'checkouts_ws', (select count(*) from public.billing_checkout_sessions where workspace_id = ws),
    'pagamentos_ws', (select count(*) from public.billing_payments where workspace_id = ws),
    'plano_teste_ausente', not exists (select 1 from public.billing_plans where code = 'teste_homolog'),
    'pro_v3', (select status from public.billing_plan_versions where plan = 'pro' and version = 3));
  if not ((res->>'assinatura_igual_backup')::boolean and (res->>'checkouts_ws')::int = cardinality(e.checkouts_antes)
          and (res->>'pagamentos_ws')::int = cardinality(e.pagamentos_antes) and (res->>'plano_teste_ausente')::boolean
          and res->>'pro_v3' = e.pro_v3_status) then
    raise exception 'verificação final falhou: %', res;
  end if;
  update backup_plano_teste.execucao set revertido_em = now(), verificacao = res where run_id = run;
  update backup_plano_teste.ids_asaas set removido_em = now() where run_id = run and removido_em is null;
end $$;
