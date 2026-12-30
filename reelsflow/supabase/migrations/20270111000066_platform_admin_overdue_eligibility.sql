-- 66: Painel da plataforma — "atrasadas" com o mesmo critério de elegibilidade do worker.
--
-- Achado na homologação real: uma publicação de conta PAUSADA (espera intencional do cliente) aparecia como
-- atrasada e o painel indicava "Crítico". Agora:
--   overdue          = só pendentes elegíveis (conta ativa e não pausada, fila ligada, campanha ausente/ativa);
--   waiting_client   = pendentes bloqueadas por decisão do cliente, por motivo;
--   stuck_in_flight  = em envio sem progresso há 30 min.
-- Só redefine a função (create or replace). Não toca tabelas, dados, preços, planos ou limites.
--
-- ROLLBACK: reaplicar o bloco "create or replace function public.platform_admin_overview()" da migration 65
-- (20270111000065_platform_admin_panel.sql), com o revoke/grant que o acompanha.

create or replace function public.platform_admin_overview()
returns jsonb language plpgsql volatile security definer set search_path = '' set jit = off as $$
declare
  v_uid uuid := (select auth.uid());
  v_month date := date_trunc('month', now())::date;
  v_cron jsonb := '[]'::jsonb;
  r jsonb;
begin
  if v_uid is null or not app.is_platform_admin() then
    -- Mesma resposta para anônimo, cliente comum e administrador revogado: não revela que o painel existe.
    raise exception 'not found' using errcode = '42501';
  end if;
  insert into app.platform_admin_access_log (user_id, view) values (v_uid, 'overview');

  -- pg_cron só existe no Supabase; em bancos de teste a seção vem vazia.
  if to_regclass('cron.job_run_details') is not null then
    execute $q$
      select coalesce(jsonb_agg(x order by x->>'job'), '[]'::jsonb) from (
        select jsonb_build_object(
          'job', j.jobname, 'schedule', j.schedule, 'active', j.active,
          'last_run', (select max(d.start_time) from cron.job_run_details d where d.jobid = j.jobid),
          'last_status', (select d.status from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1),
          'runs_24h', (select count(*) from cron.job_run_details d where d.jobid = j.jobid and d.start_time > now() - interval '24 hours'),
          'failures_24h', (select count(*) from cron.job_run_details d where d.jobid = j.jobid and d.start_time > now() - interval '24 hours' and d.status = 'failed')
        ) x from cron.job j) s $q$ into v_cron;
  end if;

  with ws as (select id, is_demo, created_at from public.workspaces),
  real_ws as (select id from ws where not is_demo),
  -- Pendentes com o MESMO critério de elegibilidade do worker (scheduler.ts): conta ativa e não pausada,
  -- fila do workspace ligada, campanha ausente ou ativa. O que não é elegível espera decisão do cliente.
  pend as (
    -- Já agregado (poucas linhas): cada métrica abaixo lê este resumo em vez de varrer as publicações de novo.
    select x.blocked, x.status, count(*) n,
           count(*) filter (where x.next_attempt_at < now() - interval '5 minutes') late_n,
           min(x.next_attempt_at) filter (where x.next_attempt_at < now() - interval '5 minutes') oldest_late,
           count(*) filter (where x.updated_at < now() - interval '30 minutes') stale_n
      from (select j.status::text status, j.next_attempt_at, j.updated_at,
                   case when a.paused then 'conta_pausada' when a.status <> 'active' then 'conta_reconectar'
                        when w.queue_paused then 'fila_pausada' when c.id is not null and c.status <> 'active' then 'campanha_inativa' end blocked
              from public.publication_jobs j
              join public.workspaces w on w.id = j.workspace_id and not w.is_demo
              join public.social_accounts a on a.id = j.social_account_id
              left join public.campaigns c on c.id = j.campaign_id
             where j.status in ('scheduled', 'queued', 'failed_retryable', 'preparing', 'uploading', 'processing_remote', 'publishing')) x
     group by x.blocked, x.status
  ),
  subs as (
    select s.*, coalesce(pa.unit_amount, ps.unit_amount) unit_amount, coalesce(pa.currency, ps.currency) currency,
           coalesce(pa.billing_interval, ps.billing_interval, s.billing_interval) interval, coalesce(pa.livemode, ps.livemode) livemode
      from public.subscriptions s
      join real_ws w on w.id = s.workspace_id
      left join public.billing_prices pa on pa.id = s.asaas_price_row_id
      left join public.billing_prices ps on ps.stripe_price_id = s.stripe_price_id and s.asaas_price_row_id is null
  )
  select jsonb_build_object(
    'generated_at', now(),
    'clients', jsonb_build_object(
      'workspaces', (select count(*) from ws where not is_demo),
      'demo_workspaces', (select count(*) from ws where is_demo),
      'new_7d', (select count(*) from ws where not is_demo and created_at > now() - interval '7 days'),
      'new_30d', (select count(*) from ws where not is_demo and created_at > now() - interval '30 days'),
      'members', (select count(*) from public.workspace_members m join real_ws w on w.id = m.workspace_id),
      'users', (select count(*) from auth.users where deleted_at is null),
      'active_7d', (select count(*) from real_ws w where
          exists (select 1 from public.media_assets a where a.workspace_id = w.id and a.created_at > now() - interval '7 days')
       or exists (select 1 from public.publication_jobs j where j.workspace_id = w.id and j.created_at > now() - interval '7 days'))
    ),
    'subscriptions', jsonb_build_object(
      'by_plan_status', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
          select jsonb_build_object('plan', plan, 'status', status, 'provider', coalesce(provider, 'none'), 'n', count(*)) x
            from subs group by plan, status, provider order by count(*) desc) t),
      'past_due', (select count(*) from subs where status = 'past_due'),
      'cancel_at_period_end', (select count(*) from subs where cancel_at_period_end),
      -- MRR contratado: preço oficial vinculado à assinatura ativa (anual ÷ 12). Separado por moeda e por modo (teste × real).
      'mrr', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
          select jsonb_build_object('currency', currency, 'livemode', coalesce(livemode, false), 'subscriptions', count(*),
                   'cents', sum(case when interval in ('year', 'yearly', 'annual') then unit_amount / 12 else unit_amount end)) x
            from subs where status in ('active', 'trialing') and unit_amount is not null group by currency, livemode) t),
      -- Receita confirmada (pagamentos observados no provedor), 30 dias.
      'revenue_30d', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
          select jsonb_build_object('provider', p.provider, 'livemode', p.livemode, 'payments', count(*),
                   'gross_cents', sum(p.value_cents), 'net_cents', sum(coalesce(p.net_value_cents, p.value_cents))) x
            from public.billing_payments p join real_ws w on w.id = p.workspace_id
           where p.status in ('RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH') and coalesce(p.paid_at, p.due_date) > (now() - interval '30 days')::date
           group by p.provider, p.livemode) t),
      'refunded_30d', (select count(*) from public.billing_payments p join real_ws w on w.id = p.workspace_id
                        where p.status like 'REFUND%' and p.updated_at > now() - interval '30 days')
    ),
    'accounts', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
        select jsonb_build_object('provider', a.provider, 'platform', a.platform, 'status', a.status, 'paused', a.paused, 'n', count(*)) x
          from public.social_accounts a join real_ws w on w.id = a.workspace_id
         group by a.provider, a.platform, a.status, a.paused order by count(*) desc) t),
    'storage', jsonb_build_object(
      'bytes', (select coalesce(sum(a.size_bytes), 0) from public.media_assets a join real_ws w on w.id = a.workspace_id where a.deleted_at is null),
      'assets', (select count(*) from public.media_assets a join real_ws w on w.id = a.workspace_id where a.deleted_at is null),
      'by_backend', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
          select jsonb_build_object('backend', w.storage_backend, 'workspaces', count(distinct w.id),
                   'bytes', coalesce(sum(a.size_bytes) filter (where a.deleted_at is null), 0)) x
            from public.workspaces w left join public.media_assets a on a.workspace_id = w.id
           where not w.is_demo group by w.storage_backend) t),
      -- Maiores consumidores: só nome do workspace, plano e totais (sem arquivos, e-mails ou conteúdo).
      'top_workspaces', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
          select jsonb_build_object('name', w.name, 'plan', s.plan, 'bytes', t.bytes, 'assets', t.n) x
            from (select a.workspace_id, sum(a.size_bytes) bytes, count(*) n from public.media_assets a join real_ws rw on rw.id = a.workspace_id
                   where a.deleted_at is null group by a.workspace_id order by sum(a.size_bytes) desc limit 10) t
            join public.workspaces w on w.id = t.workspace_id
            left join public.subscriptions s on s.workspace_id = w.id
           order by t.bytes desc) q),
      'database_bytes', pg_database_size(current_database()),
      'egress_month_bytes', (select coalesce(sum(e.bytes), 0) from public.egress_measurements e where e.period_start >= v_month)
    ),
    'publications', jsonb_build_object(
      'by_status', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (
          select j.status::text status, count(*) n from public.publication_jobs j join real_ws w on w.id = j.workspace_id
           where j.status not in ('published', 'cancelled', 'draft') group by j.status) t),
      'published_24h', (select count(*) from public.publication_jobs j where j.status = 'published' and j.published_at > now() - interval '24 hours'),
      'published_7d', (select count(*) from public.publication_jobs j where j.status = 'published' and j.published_at > now() - interval '7 days'),
      'failed_24h', (select count(*) from public.publication_jobs j where j.status = 'failed_permanent' and j.updated_at > now() - interval '24 hours'),
      -- Atrasadas = elegíveis que o worker já deveria ter pego (indica pane). Esperas por decisão do cliente ficam à parte.
      'overdue', (select coalesce(sum(p.late_n), 0) from pend p where p.blocked is null and p.status in ('queued', 'failed_retryable')),
      'oldest_overdue_seconds', (select extract(epoch from now() - min(p.oldest_late))::bigint from pend p
                                  where p.blocked is null and p.status in ('queued', 'failed_retryable')),
      'waiting_client', (select coalesce(jsonb_object_agg(blocked, n), '{}'::jsonb) from (
          select p.blocked, sum(p.n) n from pend p where p.blocked is not null and p.status in ('scheduled', 'queued', 'failed_retryable') group by p.blocked) t),
      -- Em andamento sem progresso há 30 min (o worker reconcilia por lease; se ficou aqui, algo não fechou).
      'stuck_in_flight', (select coalesce(sum(p.stale_n), 0) from pend p where p.status in ('preparing', 'uploading', 'processing_remote', 'publishing')),
      'top_errors_24h', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
          select jsonb_build_object('code', coalesce(t.error_code, t.error_class, 'desconhecido'), 'n', count(*)) x
            from public.publication_attempts t where t.started_at > now() - interval '24 hours' and t.outcome is distinct from 'published'
             and (t.error_code is not null or t.error_class is not null)
           group by coalesce(t.error_code, t.error_class, 'desconhecido') order by count(*) desc limit 8) q)
    ),
    'media_jobs', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (
        select m.status, count(*) n from public.media_jobs m where m.status <> 'succeeded' or m.updated_at > now() - interval '24 hours' group by m.status) t),
    'worker', jsonb_build_object(
      'last_seen_at', (select max(h.last_seen_at) from public.worker_heartbeats h),
      'instances_5min', (select count(*) from public.worker_heartbeats h where h.last_seen_at > now() - interval '5 minutes'),
      'cron', v_cron
    ),
    'integrations', jsonb_build_object(
      'zernio_accounts_active', (select count(*) from public.social_accounts a join real_ws w on w.id = a.workspace_id where a.provider = 'zernio' and a.status = 'active'),
      'zernio_needs_reauth', (select count(*) from public.social_accounts a join real_ws w on w.id = a.workspace_id where a.provider = 'zernio' and a.status = 'needs_reauth'),
      'zernio_last_check', (select max((a.settings ->> 'zernio_checked_at')::timestamptz) from public.social_accounts a where a.provider = 'zernio'),
      'native_tokens_expiring_7d', (select count(*) from public.social_accounts a where a.provider = 'native' and a.token_expires_at between now() and now() + interval '7 days'),
      'billing_events_failed_24h', (select count(*) from public.billing_events e where e.status = 'failed' and e.received_at > now() - interval '24 hours'),
      'billing_events_stuck', (select count(*) from public.billing_events e where e.status = 'processing' and e.received_at < now() - interval '30 minutes'),
      'ai_errors_24h', (select count(*) from public.ai_requests r where r.created_at > now() - interval '24 hours' and r.status in ('failed', 'error')),
      'transcribe_errors_24h', (select count(*) from public.transcribe_jobs t where t.created_at > now() - interval '24 hours' and t.status in ('failed', 'error'))
    ),
    -- Custos variáveis REAIS registrados (provedor de IA e transcrição). Custos fixos de infraestrutura não estão no banco.
    'costs', jsonb_build_object(
      'ai_cost_micros_month', (select coalesce(sum(r.cost_micros), 0) from public.ai_requests r where r.created_at >= v_month),
      'ai_requests_month', (select count(*) from public.ai_requests r where r.created_at >= v_month),
      'transcribe_cost_micros_month', (select coalesce(sum(t.cost_micros), 0) from public.transcribe_jobs t where t.created_at >= v_month),
      'transcribe_seconds_month', (select coalesce(sum(t.billed_seconds), 0) from public.transcribe_jobs t where t.created_at >= v_month),
      'ai_monthly_cap_micros', (select s.global_monthly_budget_micros from public.ai_settings s where s.id = 1)
    ),
    'security', jsonb_build_object(
      'auth_rate_hits_24h', (select coalesce(jsonb_object_agg(bucket, n), '{}'::jsonb) from (
          select l.bucket, sum(l.hits) n from public.auth_rate_limits l where l.window_start > now() - interval '24 hours' group by l.bucket) t),
      'client_errors_24h', (select count(*) from public.client_errors e where e.created_at > now() - interval '24 hours'),
      'platform_admins', (select count(*) from app.platform_admins p where p.revoked_at is null),
      'admin_views_24h', (select count(*) from app.platform_admin_access_log g where g.at > now() - interval '24 hours'),
      'beta_invite_only', (select b.invite_only from app.beta_settings b limit 1),
      'plan_quotas_enforced', (select s.enforce_plan_quotas from public.ai_settings s where s.id = 1)
    ),
    'alerts', jsonb_build_object(
      'open', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
          select jsonb_build_object('kind', o.kind, 'severity', o.severity, 'message', o.message, 'occurrences', o.occurrences,
                   'first_seen_at', o.first_seen_at, 'last_seen_at', o.last_seen_at, 'workspace', w.name) x
            from public.ops_alerts o left join public.workspaces w on w.id = o.workspace_id
           where o.resolved_at is null
           order by case o.severity when 'critical' then 0 when 'error' then 1 else 2 end, o.last_seen_at desc limit 50) t),
      'resolved_24h', (select count(*) from public.ops_alerts o where o.resolved_at > now() - interval '24 hours')
    )
  ) into r;
  return r;
end $$;
revoke all on function public.platform_admin_overview() from public, anon;
grant execute on function public.platform_admin_overview() to authenticated;
