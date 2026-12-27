-- 61 — Monitoramento automático da operação (sem intervenção do fundador).
-- Aditiva: uma função de verificação e um agendamento (pg_cron, a cada 15 min) que abrem/resolvem alertas em
-- public.ops_alerts (deduplicados por dedupe_key; reabertos se voltarem). Nenhum dado existente é alterado.
-- Verificações: consumo mensal de IA e de transcrição frente aos tetos (80% aviso, 100% crítico); eventos de cobrança
-- com falha (24 h); evento de cobrança preso em processamento (> 30 min); assinaturas em atraso; assinaturas Asaas sem
-- conciliação há 48 h (indica agendador parado); jobs de vídeo presos (lease vencido há 15 min) e onda de falhas (1 h).
-- Leitura do painel: scripts/ops/painel.sql. Reversão: docs/rollback/m61_homologacao.sql.

create or replace function app.ops_health_check()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_cap bigint; v_used bigint; v_tcap int; v_tused bigint; v_n int; v_open int := 0;
begin
  -- 1. custo de IA no mês
  select global_monthly_budget_micros into v_cap from public.ai_settings where id = 1;
  v_used := app.ai_month_usage_micros();
  if v_cap is not null and v_cap > 0 and v_used >= v_cap * 0.8 then
    perform app.raise_ops_alert('ai_monthly_budget', case when v_used >= v_cap then 'critical' else 'warning' end, null,
      format('IA: %s%% do teto mensal usado (US$ %s de US$ %s).', round(100.0 * v_used / v_cap), round(v_used / 1e6, 2), round(v_cap / 1e6, 2)),
      jsonb_build_object('used_micros', v_used, 'cap_micros', v_cap), 'ai_monthly_budget');
  else
    perform app.resolve_ops_alert('ai_monthly_budget');
  end if;

  -- 2. transcrição no mês
  select global_monthly_seconds into v_tcap from public.transcribe_settings where id = 1;
  v_tused := app.transcribe_month_seconds();
  if v_tcap is not null and v_tcap > 0 and v_tused >= v_tcap * 0.8 then
    perform app.raise_ops_alert('transcribe_monthly', case when v_tused >= v_tcap then 'critical' else 'warning' end, null,
      format('Transcrição: %s de %s segundos do teto mensal usados.', v_tused, v_tcap),
      jsonb_build_object('used_seconds', v_tused, 'cap_seconds', v_tcap), 'transcribe_monthly');
  else
    perform app.resolve_ops_alert('transcribe_monthly');
  end if;

  -- 3. eventos de cobrança com falha nas últimas 24 h / presos em processamento
  select count(*) into v_n from public.billing_events where status = 'failed' and received_at > now() - interval '24 hours';
  if v_n > 0 then
    perform app.raise_ops_alert('billing_events_failed', 'error', null, format('%s evento(s) de cobrança falharam nas últimas 24 h.', v_n),
      jsonb_build_object('count', v_n), 'billing_events_failed');
  else
    perform app.resolve_ops_alert('billing_events_failed');
  end if;
  select count(*) into v_n from public.billing_events where status = 'processing' and received_at < now() - interval '30 minutes';
  if v_n > 0 then
    perform app.raise_ops_alert('billing_events_stuck', 'error', null, format('%s evento(s) de cobrança presos em processamento há mais de 30 min.', v_n),
      jsonb_build_object('count', v_n), 'billing_events_stuck');
  else
    perform app.resolve_ops_alert('billing_events_stuck');
  end if;

  -- 4. assinaturas em atraso (informativo: a carência e o rebaixamento são automáticos)
  select count(*) into v_n from public.subscriptions where status = 'past_due';
  if v_n > 0 then
    perform app.raise_ops_alert('subscriptions_past_due', 'warning', null, format('%s assinatura(s) em atraso (carência de 7 dias em andamento).', v_n),
      jsonb_build_object('count', v_n), 'subscriptions_past_due');
  else
    perform app.resolve_ops_alert('subscriptions_past_due');
  end if;

  -- 5. conciliação parada: assinatura Asaas ativa sem sincronizar há 48 h
  select count(*) into v_n from public.subscriptions
   where asaas_subscription_id is not null and status in ('active', 'past_due', 'trialing')
     and (provider_synced_at is null or provider_synced_at < now() - interval '48 hours');
  if v_n > 0 then
    perform app.raise_ops_alert('billing_reconcile_stale', 'error', null, format('%s assinatura(s) Asaas sem conciliação há mais de 48 h: verifique o agendador e as chaves.', v_n),
      jsonb_build_object('count', v_n), 'billing_reconcile_stale');
  else
    perform app.resolve_ops_alert('billing_reconcile_stale');
  end if;

  -- 6. processamento de vídeo: jobs presos e onda de falhas
  select count(*) into v_n from public.media_jobs where status = 'running' and lease_expires_at < now() - interval '15 minutes';
  if v_n > 0 then
    perform app.raise_ops_alert('media_jobs_stuck', 'error', null, format('%s job(s) de vídeo presos (lease vencido há mais de 15 min).', v_n),
      jsonb_build_object('count', v_n), 'media_jobs_stuck');
  else
    perform app.resolve_ops_alert('media_jobs_stuck');
  end if;
  select count(*) into v_n from public.media_jobs where status = 'failed' and updated_at > now() - interval '1 hour';
  if v_n >= 5 then
    perform app.raise_ops_alert('media_jobs_failing', 'error', null, format('%s jobs de vídeo falharam na última hora.', v_n),
      jsonb_build_object('count', v_n), 'media_jobs_failing');
  else
    perform app.resolve_ops_alert('media_jobs_failing');
  end if;

  select count(*) into v_open from public.ops_alerts where resolved_at is null;
  return jsonb_build_object('ok', true, 'open_alerts', v_open, 'checked_at', now());
end $$;
revoke all on function app.ops_health_check() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('zellon-ops-health') where exists (select 1 from cron.job where jobname = 'zellon-ops-health');
    perform cron.schedule('zellon-ops-health', '*/15 * * * *', $c$select app.ops_health_check()$c$);
  end if;
end $$;
