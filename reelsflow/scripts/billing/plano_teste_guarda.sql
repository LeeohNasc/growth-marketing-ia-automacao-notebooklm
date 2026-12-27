-- Trava no servidor (banco): o plano temporário teste_homolog só pode ser contratado/ativado pelo workspace de regressão.
-- Vale para qualquer caminho (rota de checkout, webhook, conciliação, SQL), pois age nas tabelas. Removida pela reversão.
create or replace function backup_plano_teste.guarda_teste_homolog() returns trigger
language plpgsql security definer set search_path = '' as $$
declare autorizado constant uuid := 'e9fa33fd-0fe1-4415-8bae-b672476f64f2'; r jsonb := to_jsonb(new);
begin
  -- to_jsonb(new): as duas tabelas têm colunas diferentes e o PL/pgSQL não avalia campos de record em curto-circuito.
  if (r ->> 'workspace_id')::uuid is distinct from autorizado and (
       r ->> 'plan' = 'teste_homolog'
       or exists (select 1 from public.billing_prices pr join public.billing_plan_versions v on v.id = pr.plan_version_id
                   where pr.id = (r ->> 'price_row_id')::uuid and v.plan = 'teste_homolog')
       or exists (select 1 from public.billing_prices pr join public.billing_plan_versions v on v.id = pr.plan_version_id
                   where pr.id = (r ->> 'asaas_price_row_id')::uuid and v.plan = 'teste_homolog')
       or exists (select 1 from public.billing_plan_versions v where v.id = (r ->> 'plan_version_id')::uuid and v.plan = 'teste_homolog')
     ) then
    raise exception 'plano de teste restrito ao workspace de regressão' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function backup_plano_teste.guarda_teste_homolog() from public, anon, authenticated;
create trigger zz_guarda_teste_homolog before insert or update on public.billing_checkout_sessions for each row execute function backup_plano_teste.guarda_teste_homolog();
create trigger zz_guarda_teste_homolog before insert or update on public.subscriptions for each row execute function backup_plano_teste.guarda_teste_homolog();
