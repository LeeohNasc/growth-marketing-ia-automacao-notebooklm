-- Rollback da migration 38: volta ai_begin/ai_finish às assinaturas das migrations 37/36 e remove o orçamento de tokens.
-- Sem perda de dados de negócio: só some a estimativa de tokens e os limites do provedor gravados por chamada.
drop function public.ai_begin(uuid, text, text, bigint, int);
drop function public.ai_finish(uuid, text, text, text, int, int, bigint, int, text, int, int, int, int);
drop index if exists public.ai_requests_minute_idx;
alter table public.ai_requests drop column est_tokens, drop column rl_limit_requests, drop column rl_remaining_requests,
  drop column rl_limit_tokens, drop column rl_remaining_tokens;
alter table public.ai_settings drop column global_tokens_per_minute, drop column global_tokens_per_day;

create or replace function public.ai_begin(
  p_workspace uuid, p_feature text, p_tier text, p_est_cost_micros bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  s public.ai_settings;
  w public.ai_workspace_settings;
  v_day timestamptz := app.ai_day_start();
  v_month timestamptz := app.ai_month_start();
  v_ws_day_limit int; v_ws_month_limit int;
  v_n bigint; v_cost bigint; v_id uuid; v_token text;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_feature is null or p_feature not in ('caption', 'rewrite', 'adapt', 'hashtags', 'plan', 'assistant', 'analyze', 'agent')
     or p_tier is null or p_tier not in ('fast', 'smart')
     or p_est_cost_micros is null or p_est_cost_micros < 0 or p_est_cost_micros > 1000000 then
    raise exception 'invalid ai request' using errcode = '22023';
  end if;
  -- O assistente ('agent') também atende leitores, mas só com ferramentas de consulta (decidido no servidor) e
  -- dentro das mesmas cotas; as demais funções de IA continuam exigindo editor.
  if not app.has_role(p_workspace, (case when p_feature = 'agent' then 'viewer' else 'editor' end)::public.workspace_role) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  -- Serializa as reservas: as contagens abaixo não podem ser lidas por duas transações ao mesmo tempo.
  perform pg_advisory_xact_lock(hashtextextended('rf:ai:begin', 0));
  select * into s from public.ai_settings where id = 1;
  select * into w from public.ai_workspace_settings where workspace_id = p_workspace;
  if not coalesce(s.enabled, false) or not coalesce(w.enabled, true) then
    return jsonb_build_object('ok', false, 'reason', 'disabled');
  end if;

  -- Chamadas que ficaram abertas (processo morto, timeout do servidor): fecham como timeout, sem custo real conhecido.
  update public.ai_requests set status = 'timeout', error_code = 'stale', finished_at = now(),
         cost_micros = est_cost_micros
   where status = 'running' and created_at < now() - s.stale_after;

  select count(*) into v_n from public.ai_requests where user_id = v_uid and created_at > now() - interval '1 minute';
  if v_n >= s.user_per_minute then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited', 'retry_after', 60);
  end if;
  select count(*) into v_n from public.ai_requests where user_id = v_uid and status = 'running';
  if v_n >= s.user_concurrent then
    return jsonb_build_object('ok', false, 'reason', 'busy', 'retry_after', 5);
  end if;
  -- Erros do provedor não gastam a cota diária do usuário; contam no ritmo (acima) e no total global (abaixo).
  select count(*) into v_n from public.ai_requests
   where user_id = v_uid and created_at >= v_day and status in ('running', 'ok');
  if v_n >= s.user_daily_requests then
    return jsonb_build_object('ok', false, 'reason', 'user_daily_limit', 'limit', s.user_daily_requests);
  end if;
  v_ws_day_limit := least(s.workspace_daily_requests, coalesce(w.daily_requests_cap, s.workspace_daily_requests));
  select count(*) into v_n from public.ai_requests
   where workspace_id = p_workspace and created_at >= v_day and status in ('running', 'ok');
  if v_n >= v_ws_day_limit then
    return jsonb_build_object('ok', false, 'reason', 'workspace_daily_limit', 'limit', v_ws_day_limit);
  end if;
  v_ws_month_limit := least(s.workspace_monthly_requests, coalesce(w.monthly_requests_cap, s.workspace_monthly_requests));
  select count(*) into v_n from public.ai_requests
   where workspace_id = p_workspace and created_at >= v_month and status in ('running', 'ok');
  if v_n >= v_ws_month_limit then
    return jsonb_build_object('ok', false, 'reason', 'workspace_monthly_limit', 'limit', v_ws_month_limit);
  end if;
  select count(*), coalesce(sum(case when status = 'running' then est_cost_micros else cost_micros end), 0)
    into v_n, v_cost from public.ai_requests where created_at >= v_day;
  if v_n >= s.global_daily_requests then
    return jsonb_build_object('ok', false, 'reason', 'global_limit');
  end if;
  if v_cost + p_est_cost_micros > s.global_daily_budget_micros then
    return jsonb_build_object('ok', false, 'reason', 'budget_exhausted');
  end if;

  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.ai_requests (workspace_id, user_id, feature, tier, est_cost_micros, finish_token_hash)
  values (p_workspace, v_uid, p_feature, p_tier, p_est_cost_micros, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'))
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'token', v_token);
end $$;

create or replace function public.ai_finish(
  p_id uuid, p_token text, p_status text, p_model text, p_input_tokens int, p_output_tokens int,
  p_cost_micros bigint, p_latency_ms int, p_error_code text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_status not in ('ok', 'error', 'timeout')
     or coalesce(p_input_tokens, 0) not between 0 and 1000000 or coalesce(p_output_tokens, 0) not between 0 and 1000000
     or coalesce(p_cost_micros, 0) not between 0 and 100000000 or coalesce(p_latency_ms, 0) not between 0 and 600000 then
    raise exception 'invalid ai finish' using errcode = '22023';
  end if;
  update public.ai_requests
     set status = p_status, model = left(p_model, 80), input_tokens = p_input_tokens, output_tokens = p_output_tokens,
         cost_micros = coalesce(p_cost_micros, 0), latency_ms = p_latency_ms, error_code = left(p_error_code, 64),
         finished_at = now()
   where id = p_id and user_id = auth.uid() and status = 'running'
     and finish_token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  get diagnostics v_n = row_count;
  return case when v_n = 1 then 'finished' else 'not_found' end;
end $$;

revoke all on function public.ai_begin(uuid, text, text, bigint) from public, anon;
revoke all on function public.ai_finish(uuid, text, text, text, int, int, bigint, int, text) from public, anon;
grant execute on function public.ai_begin(uuid, text, text, bigint) to authenticated;
grant execute on function public.ai_finish(uuid, text, text, text, int, int, bigint, int, text) to authenticated;
