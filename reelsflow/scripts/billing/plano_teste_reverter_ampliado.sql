-- Passo 3: reverte a execução aberta usando SOMENTE os IDs do inventário. Uma única transação: qualquer guarda que falhe aborta tudo.
-- G1 execução aberta + inventário  G2 conjuntos atuais == inventário (nada novo)  G3 nenhum outro uso dos IDs do teste
-- G4 assinatura idêntica ao retrato "durante" (senão houve alteração concorrente)  G5 retrato "durante" é mesmo do teste
-- Restaura só as colunas que o teste mudou (antes ≠ durante). Contagem exata por exclusão. Verificação final contra o backup.
do $$
declare e backup_plano_teste.execucao; i backup_plano_teste.inventario; n int; cols text[]; res jsonb;
begin
  select * into e from backup_plano_teste.execucao where revertido_em is null for update;                       -- G1
  if e.run_id is null then raise exception 'G1: nenhuma execução aberta'; end if;
  select * into i from backup_plano_teste.inventario where run_id = e.run_id for update;
  if i.run_id is null then raise exception 'G1: execução sem inventário'; end if;
  perform 1 from public.subscriptions where workspace_id = e.workspace_id for update;

  if (select coalesce(array_agg(id order by id), '{}') from public.billing_checkout_sessions where price_row_id = any (e.price_ids))  -- G2
     is distinct from (select coalesce(array_agg(x order by x), '{}') from unnest(i.checkout_ids) x) then raise exception 'G2: checkouts dos preços do teste mudaram'; end if;
  if exists (select 1 from public.billing_checkout_sessions where workspace_id = e.workspace_id and id <> all (e.checkouts_antes) and id <> all (i.checkout_ids))
     then raise exception 'G2: checkout novo no workspace fora do inventário'; end if;
  if (select coalesce(array_agg(id order by id), '{}') from public.billing_payments where subscription_ref = i.asaas_sub)
     is distinct from (select coalesce(array_agg(x order by x), '{}') from unnest(i.payment_ids) x) then raise exception 'G2: pagamentos da assinatura do teste mudaram'; end if;
  if exists (select 1 from public.billing_payments where workspace_id = e.workspace_id and id <> all (e.pagamentos_antes) and id <> all (i.payment_ids))
     then raise exception 'G2: pagamento novo no workspace fora do inventário'; end if;
  if (select coalesce(array_agg(event_id order by event_id), '{}') from public.billing_events
       where object_id = i.asaas_sub or object_id = i.asaas_cus or object_id = any (i.payment_ids))
     is distinct from (select coalesce(array_agg(x order by x), '{}') from unnest(i.event_ids) x) then raise exception 'G2: eventos do teste mudaram (refaça o inventário)'; end if;
  if exists (select 1 from public.billing_events where workspace_id = e.workspace_id and received_at >= e.criado_em and event_id <> all (i.event_ids))
     then raise exception 'G2: evento novo no workspace fora do inventário'; end if;

  if exists (select 1 from public.subscriptions where workspace_id <> e.workspace_id and (plan = e.plan_code or plan_version_id = e.version_id   -- G3
       or asaas_price_row_id = any (e.price_ids) or asaas_subscription_id = i.asaas_sub or asaas_customer_id = i.asaas_cus))
     then raise exception 'G3: outro workspace usa IDs do teste'; end if;
  if exists (select 1 from public.billing_payments where id = any (i.payment_ids) and workspace_id is distinct from e.workspace_id)
     then raise exception 'G3: pagamento do inventário pertence a outro workspace'; end if;
  if exists (select 1 from public.billing_plan_versions where plan = e.plan_code and id <> e.version_id) then raise exception 'G3: outra versão do plano de teste'; end if;

  if (select (to_jsonb(s) - 'updated_at') <> (i.sub_durante - 'updated_at') from public.subscriptions s where s.workspace_id = e.workspace_id)  -- G4
     then raise exception 'G4: assinatura mudou desde o inventário (alteração concorrente); nada alterado'; end if;
  if i.sub_durante ->> 'asaas_customer_id' is distinct from i.asaas_cus                                                                -- G5
     or (i.sub_durante ->> 'asaas_subscription_id' is not null and i.sub_durante ->> 'asaas_subscription_id' <> i.asaas_sub)
     or e.sub_antes ->> 'asaas_customer_id' is not null or e.sub_antes ->> 'asaas_subscription_id' is not null
     then raise exception 'G5: retrato não corresponde ao teste ou o backup já tinha vínculo Asaas'; end if;

  delete from public.billing_events where event_id = any (i.event_ids);
  get diagnostics n = row_count; if n <> cardinality(i.event_ids) then raise exception 'eventos: % de %', n, cardinality(i.event_ids); end if;
  delete from public.billing_payments where id = any (i.payment_ids) and workspace_id = e.workspace_id and subscription_ref = i.asaas_sub;
  get diagnostics n = row_count; if n <> cardinality(i.payment_ids) then raise exception 'pagamentos: % de %', n, cardinality(i.payment_ids); end if;
  delete from public.billing_checkout_sessions where id = any (i.checkout_ids) and workspace_id = e.workspace_id and provider_ref = i.asaas_sub;
  get diagnostics n = row_count; if n <> cardinality(i.checkout_ids) then raise exception 'checkouts: % de %', n, cardinality(i.checkout_ids); end if;

  select array_agg(k order by k) into cols from jsonb_object_keys(i.sub_durante) k
   where k <> 'updated_at' and (e.sub_antes -> k) is distinct from (i.sub_durante -> k);
  if cols is not null then
    execute format('update public.subscriptions s set (%1$s) = (select %1$s from jsonb_populate_record(null::public.subscriptions, $1)) where s.workspace_id = $2',
                   (select string_agg(quote_ident(c), ', ') from unnest(cols) c)) using e.sub_antes, e.workspace_id;
    get diagnostics n = row_count; if n <> 1 then raise exception 'assinatura: % linhas', n; end if;
  end if;

  delete from public.billing_prices where id = any (e.price_ids) and plan_version_id = e.version_id;
  get diagnostics n = row_count; if n <> cardinality(e.price_ids) then raise exception 'preços: % de %', n, cardinality(e.price_ids); end if;
  delete from public.billing_plan_versions where id = e.version_id and plan = e.plan_code;
  get diagnostics n = row_count; if n <> 1 then raise exception 'versão: % linhas', n; end if;
  delete from public.billing_plans where code = e.plan_code;
  get diagnostics n = row_count; if n <> 1 then raise exception 'plano: % linhas', n; end if;

  res := jsonb_build_object('colunas_restauradas', to_jsonb(cols), 'eventos', cardinality(i.event_ids), 'pagamentos', cardinality(i.payment_ids),
    'checkouts', cardinality(i.checkout_ids),
    'assinatura_igual_backup', (select (to_jsonb(s) - 'updated_at') = (e.sub_antes - 'updated_at') from public.subscriptions s where s.workspace_id = e.workspace_id),
    'checkouts_antes_preservados', (select count(*) from public.billing_checkout_sessions where id = any (e.checkouts_antes)) = cardinality(e.checkouts_antes),
    'pagamentos_antes_preservados', (select count(*) from public.billing_payments where id = any (e.pagamentos_antes)) = cardinality(e.pagamentos_antes),
    'plano_teste_ausente', not exists (select 1 from public.billing_plans where code = e.plan_code),
    'pro_v3_inalterado', coalesce((select status from public.billing_plan_versions where plan = 'pro' and version = 3), 'inexistente') = e.pro_v3_status);
  if not ((res->>'assinatura_igual_backup')::boolean and (res->>'checkouts_antes_preservados')::boolean and (res->>'pagamentos_antes_preservados')::boolean
          and (res->>'plano_teste_ausente')::boolean and (res->>'pro_v3_inalterado')::boolean) then raise exception 'verificação final falhou: %', res; end if;
  update backup_plano_teste.execucao set revertido_em = now(), verificacao = res where run_id = e.run_id;
end $$;
select run_id, revertido_em, verificacao from backup_plano_teste.execucao order by criado_em desc limit 1;
