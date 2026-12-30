-- Passo 5 (depois de excluir assinatura e cliente no Sandbox). Essas exclusões disparam webhooks que, com o vínculo já desfeito,
-- o app grava como 'ignored' sem workspace. Remove só esses eventos tardios dos IDs do teste; aborta se algum tocou dados.
do $$
declare e backup_plano_teste.execucao; i backup_plano_teste.inventario; ids text[]; n int;
begin
  select * into e from backup_plano_teste.execucao where revertido_em is not null order by criado_em desc limit 1;
  select * into i from backup_plano_teste.inventario where run_id = e.run_id for update;
  if i.run_id is null or i.limpeza_pos is not null then raise exception 'sem inventário revertido pendente de limpeza'; end if;
  ids := array[i.asaas_sub, i.asaas_cus] || i.payment_ids;
  if exists (select 1 from public.billing_events where object_id = any (ids) and received_at > e.revertido_em
               and (workspace_id is not null or status is distinct from 'ignored')) then raise exception 'evento tardio com efeito; investigar antes'; end if;
  if exists (select 1 from public.subscriptions where asaas_subscription_id = i.asaas_sub or asaas_customer_id = i.asaas_cus)
     or exists (select 1 from public.billing_payments where subscription_ref = i.asaas_sub) then raise exception 'há dados vinculados aos IDs do teste'; end if;
  delete from public.billing_events where object_id = any (ids) and received_at > e.revertido_em and workspace_id is null and status = 'ignored';
  get diagnostics n = row_count;
  update backup_plano_teste.inventario set limpeza_pos = jsonb_build_object('eventos_tardios_removidos', n, 'em', now()) where run_id = i.run_id;
  update backup_plano_teste.ids_asaas set removido_em = now() where run_id = i.run_id and removido_em is null;
end $$;
select run_id, limpeza_pos from backup_plano_teste.inventario order by inventariado_em desc limit 1;
