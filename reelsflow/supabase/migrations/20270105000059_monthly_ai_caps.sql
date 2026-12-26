-- 59 · Teto MENSAL global e configurável para IA (custo) e transcrição (segundos): proteção contra gasto excessivo
-- quando houver clientes pagantes. Nulo = sem teto mensal (valem só os tetos diários/por workspace já existentes).
-- Aplicado nos wrappers públicos (`ai_begin`, `transcribe_begin`), antes da lógica interna, que não muda.
-- Recusa com reason = 'global_monthly_limit' (o app mostra mensagem própria). Mês = fuso America/Sao_Paulo
-- (`app.ai_month_start`). Conta pedidos em andamento pelo custo estimado e concluídos pelo custo real.
-- Valores desta migration NÃO aumentam o orçamento: ficam nulos; a homologação recebe valores pelo script
-- `scripts/billing/quotas_homolog.sql` e a fase comercial por `scripts/billing/quotas_comerciais.sql`.
-- Rollback: docs/rollback/m59_homologacao.sql.
alter table public.ai_settings add column if not exists global_monthly_budget_micros bigint
  check (global_monthly_budget_micros is null or global_monthly_budget_micros between 0 and 100000000000);
alter table public.transcribe_settings add column if not exists global_monthly_seconds int
  check (global_monthly_seconds is null or global_monthly_seconds between 0 and 100000000);

create or replace function app.ai_month_usage_micros() returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case when status = 'running' then est_cost_micros else cost_micros end), 0)::bigint
    from public.ai_requests where created_at >= app.ai_month_start()
$$;
create or replace function app.transcribe_month_seconds() returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(billed_seconds), 0)::bigint from public.transcribe_jobs
   where created_at >= app.ai_month_start() and status in ('running', 'ok', 'timeout')
$$;
revoke all on function app.ai_month_usage_micros() from public, anon, authenticated;
revoke all on function app.transcribe_month_seconds() from public, anon, authenticated;

create or replace function public.ai_begin(p_workspace uuid, p_feature text, p_tier text, p_est_cost_micros bigint,
  p_est_tokens integer default 0, p_est_requests integer default 1, p_server_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_cap bigint; v_used bigint;
begin
  if not app.server_key_ok(p_server_key) then raise exception 'server key required' using errcode = '42501'; end if;
  select global_monthly_budget_micros into v_cap from public.ai_settings where id = 1;
  if v_cap is not null then
    perform pg_advisory_xact_lock(hashtext('ai_month_cap'));
    v_used := app.ai_month_usage_micros();
    if v_used + greatest(coalesce(p_est_cost_micros, 0), 0) > v_cap then
      return jsonb_build_object('ok', false, 'reason', 'global_monthly_limit', 'limit', v_cap, 'used', v_used);
    end if;
  end if;
  return app.ai_begin(p_workspace, p_feature, p_tier, p_est_cost_micros, p_est_tokens, p_est_requests);
end $$;

create or replace function public.transcribe_begin(p_workspace uuid, p_media uuid, p_language text, p_audio_seconds numeric,
  p_server_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_cap int; v_min int; v_used bigint; v_need int;
begin
  if not app.server_key_ok(p_server_key) then raise exception 'server key required' using errcode = '42501'; end if;
  select global_monthly_seconds, min_billed_seconds into v_cap, v_min from public.transcribe_settings where id = 1;
  if v_cap is not null then
    perform pg_advisory_xact_lock(hashtext('transcribe_month_cap'));
    v_used := app.transcribe_month_seconds();
    v_need := greatest(ceil(coalesce(p_audio_seconds, 0))::int, coalesce(v_min, 0));
    if v_used + v_need > v_cap then
      return jsonb_build_object('ok', false, 'reason', 'global_monthly_limit', 'limit', v_cap, 'used', v_used);
    end if;
  end if;
  return app.transcribe_begin(p_workspace, p_media, p_language, p_audio_seconds);
end $$;
