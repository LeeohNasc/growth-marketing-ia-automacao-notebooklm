-- 39. Orçamento global de tokens/min como BALDE que reabastece continuamente (como a Groq), em vez de soma fixa de 60 s.
--
-- Medido em 14/12 (rodada real): com a soma fixa, o banco recusou pedidos quando a própria Groq ainda informava
-- 5–6,5 mil de 8 mil tokens livres (x-ratelimit-remaining-tokens). Agora cada chamada encerrada pesa
-- (1 - idade/60 s); chamadas em andamento continuam pesando inteiras pela estimativa. O tempo de espera devolvido
-- é o necessário para liberar o que falta, no ritmo de liberação da janela. Só muda o bloco de tokens/min de ai_begin;
-- assinatura e permissões são as mesmas da migration 38.

create or replace function public.ai_begin(
  p_workspace uuid, p_feature text, p_tier text, p_est_cost_micros bigint, p_est_tokens int default 0)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  s public.ai_settings;
  w public.ai_workspace_settings;
  v_day timestamptz := app.ai_day_start();
  v_month timestamptz := app.ai_month_start();
  v_ws_day_limit int; v_ws_month_limit int;
  v_n bigint; v_cost bigint; v_id uuid; v_token text; v_tok bigint; v_w numeric; v_raw numeric;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_feature is null or p_feature not in ('caption', 'rewrite', 'adapt', 'hashtags', 'plan', 'assistant', 'analyze', 'agent')
     or p_tier is null or p_tier not in ('fast', 'smart')
     or p_est_cost_micros is null or p_est_cost_micros < 0 or p_est_cost_micros > 1000000
     or p_est_tokens is null or p_est_tokens < 0 or p_est_tokens > 200000 then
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

  -- Capacidade do PROVEDOR (conta inteira, todos os usuários e funções somados): tokens por minuto e por 24 h.
  -- Chamadas em andamento contam pela estimativa; as encerradas, pelo uso real. Sem isto, picos de poucos usuários
  -- estouram o limite de tokens/min da conta e todos recebem erro do provedor.
  if s.global_tokens_per_minute > 0 then
    -- Balde que reabastece continuamente (como o provedor): cada chamada encerrada pesa (1 - idade/60 s); as em
    -- andamento pesam inteiras pela estimativa. v_raw guarda o total bruto encerrado na janela (ritmo de liberação).
    select coalesce(sum(case when status = 'running' then est_tokens
                             else (coalesce(input_tokens, 0) + coalesce(output_tokens, 0))
                                  * greatest(0, 1 - extract(epoch from (now() - created_at)) / 60) end), 0),
           coalesce(sum(case when status = 'running' then 0
                             else coalesce(input_tokens, 0) + coalesce(output_tokens, 0) end), 0)
      into v_w, v_raw
      from public.ai_requests where created_at > now() - interval '1 minute';
    -- Janela vazia sempre deixa passar (um pedido sozinho maior que o limite não fica bloqueado para sempre).
    if v_w > 0 and v_w + p_est_tokens > s.global_tokens_per_minute then
      return jsonb_build_object('ok', false, 'reason', 'provider_busy', 'retry_after',
        case when v_raw > 0
             then greatest(2, least(60, ceil((v_w + p_est_tokens - s.global_tokens_per_minute) / (v_raw / 60.0))::int))
             else 5 end);
    end if;
  end if;

  if s.global_tokens_per_day > 0 then
    select coalesce(sum(case when status = 'running' then est_tokens
                             else coalesce(input_tokens, 0) + coalesce(output_tokens, 0) end), 0)
      into v_tok
      from public.ai_requests where created_at > now() - interval '24 hours';
    if v_tok + p_est_tokens > s.global_tokens_per_day then
      return jsonb_build_object('ok', false, 'reason', 'global_limit');
    end if;
  end if;

  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.ai_requests (workspace_id, user_id, feature, tier, est_cost_micros, est_tokens, finish_token_hash)
  values (p_workspace, v_uid, p_feature, p_tier, p_est_cost_micros, p_est_tokens, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'))
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'token', v_token);
end $$;
