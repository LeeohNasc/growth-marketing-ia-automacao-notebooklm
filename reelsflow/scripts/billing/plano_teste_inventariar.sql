-- Passo 2 (depois do checkout e da confirmação no Sandbox, ANTES de reverter). Não altera dados de negócio:
-- só grava em backup_plano_teste.inventario os IDs exatos que o teste criou e o retrato da assinatura "durante".
-- Revise a saída antes de reverter. Pode ser refeito (sobrescreve só o inventário da execução aberta) se chegarem eventos novos.
create table if not exists backup_plano_teste.ids_asaas (run_id text not null references backup_plano_teste.execucao(run_id), tipo text not null,
  id text not null, criado_em timestamptz not null default now(), removido_em timestamptz, primary key (run_id, tipo, id));
create table if not exists backup_plano_teste.inventario (
  run_id text primary key references backup_plano_teste.execucao(run_id),
  asaas_sub text not null, asaas_cus text not null,
  checkout_ids uuid[] not null, payment_ids text[] not null, event_ids text[] not null,
  sub_durante jsonb not null, inventariado_em timestamptz not null default now(), limpeza_pos jsonb);
do $$
declare e backup_plano_teste.execucao; sub text; cus text; chk uuid[]; pay text[]; evt text[]; outros int;
begin
  select * into e from backup_plano_teste.execucao where revertido_em is null;
  if e.run_id is null then raise exception 'nenhuma execução aberta'; end if;
  -- checkouts do teste: preço do teste, workspace do teste, inexistentes antes
  select array_agg(id order by created_at) into chk from public.billing_checkout_sessions
   where workspace_id = e.workspace_id and price_row_id = any (e.price_ids) and id <> all (e.checkouts_antes);
  if coalesce(cardinality(chk), 0) <> 1 then raise exception 'esperado 1 checkout do teste, há %', coalesce(cardinality(chk), 0); end if;
  select provider_ref into sub from public.billing_checkout_sessions where id = chk[1];
  select asaas_customer_id into cus from public.subscriptions where workspace_id = e.workspace_id;
  if sub !~ '^sub_[A-Za-z0-9]+$' or cus !~ '^cus_[A-Za-z0-9]+$' then raise exception 'IDs Asaas inválidos (sub %, cus %)', sub, cus; end if;
  select coalesce(array_agg(id order by id), '{}') into pay from public.billing_payments
   where workspace_id = e.workspace_id and subscription_ref = sub and id <> all (e.pagamentos_antes);
  select coalesce(array_agg(event_id order by event_id), '{}') into evt from public.billing_events
   where received_at >= e.criado_em and (object_id = sub or object_id = any (pay));
  -- nada além do teste mudou no workspace desde a criação
  select count(*) into outros from public.billing_checkout_sessions where workspace_id = e.workspace_id and id <> all (e.checkouts_antes) and id <> all (chk);
  if outros > 0 then raise exception 'há % checkout(s) novos que não são do teste', outros; end if;
  select count(*) into outros from public.billing_payments where workspace_id = e.workspace_id and id <> all (e.pagamentos_antes) and id <> all (pay);
  if outros > 0 then raise exception 'há % pagamento(s) novos que não são do teste', outros; end if;
  select count(*) into outros from public.billing_events where workspace_id = e.workspace_id and received_at >= e.criado_em and event_id <> all (evt);
  if outros > 0 then raise exception 'há % evento(s) novos no workspace que não são do teste', outros; end if;
  insert into backup_plano_teste.inventario (run_id, asaas_sub, asaas_cus, checkout_ids, payment_ids, event_ids, sub_durante)
  select e.run_id, sub, cus, chk, pay, evt, to_jsonb(s) from public.subscriptions s where s.workspace_id = e.workspace_id
  on conflict (run_id) do update set asaas_sub = excluded.asaas_sub, asaas_cus = excluded.asaas_cus, checkout_ids = excluded.checkout_ids,
    payment_ids = excluded.payment_ids, event_ids = excluded.event_ids, sub_durante = excluded.sub_durante, inventariado_em = now();
  insert into backup_plano_teste.ids_asaas (run_id, tipo, id) values (e.run_id, 'subscription', sub), (e.run_id, 'customer', cus) on conflict do nothing;
end $$;
select i.run_id, i.asaas_sub, i.asaas_cus, i.checkout_ids, i.payment_ids, i.event_ids,
  (select jsonb_object_agg(k, jsonb_build_array(e.sub_antes -> k, i.sub_durante -> k)) from jsonb_object_keys(i.sub_durante) k
    where k <> 'updated_at' and (e.sub_antes -> k) is distinct from (i.sub_durante -> k)) colunas_mudadas_antes_durante
from backup_plano_teste.inventario i join backup_plano_teste.execucao e using (run_id) where e.revertido_em is null;
