-- Zellon · Asaas: cobranças excluídas no histórico (migration 64, defeito D3).
-- A listagem de cobranças de uma assinatura no Asaas não devolve as excluídas (ex.: a pendente do mês seguinte,
-- removida quando o cliente cancela). O histórico ficava com essa cobrança "PENDING" para sempre.
-- Esta função marca como 'DELETED' as cobranças ABERTAS (PENDING/OVERDUE) da assinatura que não vieram na
-- listagem relida agora. Nunca altera cobranças pagas, estornadas ou observadas depois (p_observed_at).
-- Só acrescenta uma função (service_role). Reversão: supabase/rollback/20270110_rollback_migration_64.sql.
create function public.billing_payments_mark_missing(p_subscription text, p_present text[], p_observed_at timestamptz)
returns integer language sql security definer set search_path = '' as $$
  with u as (
    update public.billing_payments
       set status = 'DELETED', observed_at = p_observed_at, updated_at = now()
     where subscription_ref = p_subscription and status in ('PENDING', 'OVERDUE')
       and not (id = any (coalesce(p_present, '{}'::text[]))) and observed_at <= p_observed_at
    returning 1)
  select count(*)::integer from u
$$;
revoke all on function public.billing_payments_mark_missing(text, text[], timestamptz) from public, anon, authenticated;
grant execute on function public.billing_payments_mark_missing(text, text[], timestamptz) to service_role;
