-- CriaFlow · Gestão da assinatura (portal, troca de plano, cancelamento, reativação, faturas).
-- Só acrescenta uma função de servidor: devolve os identificadores da Stripe do workspace SOMENTE para
-- owner/admin. O navegador nunca recebe esses IDs; todas as ações passam por esta checagem no banco.
create or replace function public.billing_manage_context(p_workspace uuid, p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.subscriptions;
begin
  if not app.can_manage_billing(p_workspace, p_user) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  select * into s from public.subscriptions where workspace_id = p_workspace;
  if s.workspace_id is null then raise exception 'workspace not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('customer_id', s.stripe_customer_id, 'subscription_id', s.stripe_subscription_id,
                            'provider_status', s.provider_status, 'cancel_at_period_end', s.cancel_at_period_end,
                            'plan', s.plan, 'interval', s.billing_interval);
end $$;
revoke all on function public.billing_manage_context(uuid, uuid) from public, anon, authenticated;
grant execute on function public.billing_manage_context(uuid, uuid) to service_role;
