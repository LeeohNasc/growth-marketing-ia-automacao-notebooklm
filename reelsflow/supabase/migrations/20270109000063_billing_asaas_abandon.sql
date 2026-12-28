-- Zellon · Asaas: cancelar assinaturas de checkouts abandonados (migration 63, defeito D1).
--
-- Antes: quem abria o checkout e desistia ficava com a assinatura viva no Asaas, recebendo uma cobrança
-- (e lembretes) por mês. O app só removia a assinatura pendente se o cliente tentasse outro checkout.
-- Agora a conciliação diária encontra esses checkouts, relê o Asaas e remove a assinatura quando
-- (a) nunca houve pagamento confirmado e (b) o prazo de compensação da 1ª cobrança passou (regra no app).
-- O banco só fornece candidatos, uma reserva (duas execuções simultâneas não processam o mesmo checkout)
-- e o registro do resultado com auditoria. Assinaturas pagas/renovações nunca são candidatas.
-- Só acrescenta duas colunas anuláveis e funções novas (service_role). Reversão:
-- supabase/rollback/20270109_rollback_migration_63.sql.

alter table public.billing_checkout_sessions
  add column if not exists abandoned_at timestamptz,
  add column if not exists abandon_claimed_at timestamptz;

-- Candidatos: checkout Asaas com assinatura criada, nunca concluído, com mais de p_min_age, sem pagamento
-- confirmado/estornado conhecido e que não seja a assinatura vigente (ativa/em atraso) do workspace.
create function public.billing_asaas_abandon_candidates(p_min_age interval default interval '24 hours', p_limit integer default 50)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('checkout_id', id, 'workspace_id', workspace_id, 'subscription_id', provider_ref,
                                               'billing_type', billing_type)), '[]'::jsonb)
    from (select c.id, c.workspace_id, c.provider_ref, c.billing_type
            from public.billing_checkout_sessions c
           where c.provider = 'asaas' and c.provider_ref is not null and c.abandoned_at is null
             and c.status in ('open', 'expired', 'failed') and c.created_at < now() - p_min_age
             and (c.abandon_claimed_at is null or c.abandon_claimed_at < now() - interval '10 minutes')
             and not exists (select 1 from public.subscriptions s
                              where s.workspace_id = c.workspace_id and s.asaas_subscription_id = c.provider_ref
                                and s.provider_status in ('active', 'past_due', 'trialing'))
             and not exists (select 1 from public.billing_payments bp
                              where bp.subscription_ref = c.provider_ref
                                and bp.status in ('RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED', 'REFUNDED',
                                                  'REFUND_REQUESTED', 'REFUND_IN_PROGRESS', 'CHARGEBACK_REQUESTED',
                                                  'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL'))
           order by c.created_at limit p_limit) t
$$;

-- Reserva de 10 min. Trava a linha da assinatura do workspace (a mesma que billing_asaas_apply trava), então
-- não corre junto com um webhook aplicando pagamento; recusa se a assinatura virou a vigente.
create function public.billing_asaas_abandon_claim(p_checkout uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare c public.billing_checkout_sessions; s public.subscriptions;
begin
  select * into c from public.billing_checkout_sessions where id = p_checkout and provider = 'asaas';
  if c.id is null then return false; end if;
  select * into s from public.subscriptions where workspace_id = c.workspace_id for update;
  select * into c from public.billing_checkout_sessions where id = p_checkout for update;
  if c.abandoned_at is not null or c.status not in ('open', 'expired', 'failed') or c.provider_ref is null
     or (c.abandon_claimed_at is not null and c.abandon_claimed_at >= now() - interval '10 minutes') then
    return false;
  end if;
  if s.asaas_subscription_id = c.provider_ref and s.provider_status in ('active', 'past_due', 'trialing') then return false; end if;
  update public.billing_checkout_sessions set abandon_claimed_at = now() where id = p_checkout;
  return true;
end $$;

-- Resultado: 'abandoned' (removida agora) | 'already_ended' (já estava removida/inativa no Asaas) |
-- 'conflict_paid' (pagamento confirmado durante a remoção: o app ressincroniza e o período pago é mantido) |
-- 'kept' (ainda no prazo ou com atividade de pagamento) | 'dry_run' | 'error'. Sempre libera a reserva.
create function public.billing_asaas_abandon_finish(p_checkout uuid, p_result text, p_detail jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.billing_checkout_sessions; s public.subscriptions;
begin
  if p_result not in ('abandoned', 'already_ended', 'conflict_paid', 'kept', 'dry_run', 'error') then
    raise exception 'invalid result' using errcode = '22023';
  end if;
  select * into c from public.billing_checkout_sessions where id = p_checkout and provider = 'asaas';
  if c.id is null then return; end if;
  select * into s from public.subscriptions where workspace_id = c.workspace_id for update;
  if p_result in ('abandoned', 'already_ended') then
    update public.billing_checkout_sessions
       set abandoned_at = now(), abandon_claimed_at = null, status = case when status = 'open' then 'expired' else status end
     where id = p_checkout;
    -- Se era a assinatura registrada no workspace (pendente), marca como encerrada; nunca mexe em plano pago.
    if s.asaas_subscription_id = c.provider_ref and s.provider_status not in ('active', 'past_due', 'trialing') then
      update public.subscriptions set provider_status = 'canceled', provider_synced_at = now() where workspace_id = c.workspace_id;
    end if;
    perform app.audit(c.workspace_id, 'billing.checkout_abandoned', 'subscription', c.provider_ref,
      coalesce(p_detail, '{}'::jsonb) || jsonb_build_object('result', p_result, 'checkout_id', c.id, 'billing_type', c.billing_type));
  else
    update public.billing_checkout_sessions set abandon_claimed_at = null where id = p_checkout;
    if p_result in ('conflict_paid', 'error') then
      perform app.audit(c.workspace_id, 'billing.checkout_abandon_' || p_result, 'subscription', c.provider_ref,
        coalesce(p_detail, '{}'::jsonb) || jsonb_build_object('checkout_id', c.id));
    end if;
  end if;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.billing_asaas_abandon_candidates(interval, integer)',
    'public.billing_asaas_abandon_claim(uuid)',
    'public.billing_asaas_abandon_finish(uuid, text, jsonb)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
