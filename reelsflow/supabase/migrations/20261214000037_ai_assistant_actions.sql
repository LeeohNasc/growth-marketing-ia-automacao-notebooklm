-- 37. Zellon Assistant (agente com ferramentas): ações preparadas pela IA que só gravam após confirmação humana.
--
-- Regras:
-- - A IA nunca grava direto. Uma ferramenta "prepare_*" registra aqui a operação EXATA (tipo + parâmetros) e devolve
--   um cartão de confirmação. Só o próprio usuário, pela interface, confirma (rota separada da conversa); a execução
--   usa os parâmetros gravados aqui, nunca os enviados pelo navegador ou pelo modelo.
-- - Confirmação vinculada: usuário + workspace + id + hash dos parâmetros; expira em 15 minutos; executa uma única vez
--   (pedido repetido devolve o mesmo resultado).
-- - Nível B (cria/altera dados): editor+. Nível C (afeta publicação real, cancela, arquiva): admin+ e texto de confirmação.
--   O nível mínimo de cada tipo é imposto pelo banco; o modelo não consegue rebaixar.
-- - Histórico de conversa NÃO é gravado no servidor (fica só no navegador do usuário, com validade).

alter table public.ai_requests drop constraint ai_requests_feature_check;
alter table public.ai_requests add constraint ai_requests_feature_check check (feature in
  ('caption', 'rewrite', 'adapt', 'hashtags', 'plan', 'assistant', 'analyze', 'agent'));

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

create table public.ai_actions (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces (id) on delete cascade,
  user_id       uuid not null references auth.users (id) on delete cascade,
  kind          text not null check (kind in ('create_campaign', 'update_captions', 'reschedule', 'campaign_pause',
                  'campaign_resume', 'campaign_archive', 'schedule_campaign', 'retry_jobs', 'cancel_jobs')),
  level         text not null check (level in ('B', 'C')),
  params        jsonb not null check (jsonb_typeof(params) = 'object' and pg_column_size(params) <= 32768),
  params_hash   text not null,
  summary       jsonb not null check (jsonb_typeof(summary) = 'object' and pg_column_size(summary) <= 32768),
  status        text not null default 'pending'
                  check (status in ('pending', 'executing', 'done', 'failed', 'cancelled', 'expired')),
  result        jsonb check (result is null or pg_column_size(result) <= 16384),
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null default now() + interval '15 minutes',
  claimed_at    timestamptz,
  finished_at   timestamptz
);
create index ai_actions_user_idx on public.ai_actions (user_id, created_at);
create index ai_actions_ws_idx on public.ai_actions (workspace_id, created_at);
alter table public.ai_actions enable row level security;
-- Cada um vê só as próprias ações (e só enquanto for membro do workspace).
create policy ai_actions_select on public.ai_actions for select to authenticated
  using (user_id = (select auth.uid()) and (select app.has_role(workspace_id, 'viewer')));
revoke all on public.ai_actions from anon, authenticated;
grant select on public.ai_actions to authenticated;

-- Nível mínimo por tipo (fonte única; o modelo não escolhe o nível).
create or replace function app.ai_action_min_level(p_kind text)
returns text language sql immutable set search_path = '' as $$
  select case when p_kind in ('create_campaign', 'update_captions', 'reschedule', 'campaign_pause') then 'B'
              when p_kind in ('campaign_resume', 'campaign_archive', 'schedule_campaign', 'retry_jobs', 'cancel_jobs') then 'C'
         end
$$;

create or replace function public.ai_action_prepare(
  p_workspace uuid, p_kind text, p_level text, p_params jsonb, p_summary jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_min text := app.ai_action_min_level(p_kind); v_id uuid := gen_random_uuid();
        v_hash text; v_n int; v_exp timestamptz := now() + interval '15 minutes';
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if v_min is null or p_level not in ('B', 'C') or (v_min = 'C' and p_level <> 'C')
     or p_params is null or jsonb_typeof(p_params) <> 'object' or p_summary is null or jsonb_typeof(p_summary) <> 'object' then
    raise exception 'invalid ai action' using errcode = '22023';
  end if;
  if not app.has_role(p_workspace, case when p_level = 'C' then 'admin' else 'editor' end::public.workspace_role) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;
  -- Retenção: ações do próprio usuário com mais de 30 dias são apagadas.
  delete from public.ai_actions where user_id = v_uid and created_at < now() - interval '30 days';
  update public.ai_actions set status = 'expired' where user_id = v_uid and status = 'pending' and expires_at < now();
  select count(*) into v_n from public.ai_actions where user_id = v_uid and status = 'pending';
  if v_n >= 10 then return jsonb_build_object('ok', false, 'reason', 'too_many_pending'); end if;
  v_hash := encode(sha256(convert_to(v_id::text || '|' || p_workspace::text || '|' || v_uid::text || '|' || p_kind || '|'
                                     || p_level || '|' || p_params::text, 'UTF8')), 'hex');
  insert into public.ai_actions (id, workspace_id, user_id, kind, level, params, params_hash, summary, expires_at)
  values (v_id, p_workspace, v_uid, p_kind, p_level, p_params, v_hash, p_summary, v_exp);
  perform app.audit(p_workspace, 'ai.action.prepared', 'ai_action', v_id::text, jsonb_build_object('kind', p_kind, 'level', p_level));
  return jsonb_build_object('ok', true, 'id', v_id, 'hash', v_hash, 'level', p_level, 'expires_at', v_exp);
end $$;

-- Confirmação humana: trava a ação (pending → executing) e devolve os parâmetros GRAVADOS para execução.
-- Repetição (clique duplo, nova aba) devolve o resultado já registrado, sem executar de novo.
create or replace function public.ai_action_claim(p_id uuid, p_hash text, p_confirm text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); a public.ai_actions;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select * into a from public.ai_actions where id = p_id and user_id = v_uid for update;
  if a.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if a.status in ('done', 'failed') then
    return jsonb_build_object('ok', true, 'replay', true, 'status', a.status, 'result', a.result);
  end if;
  if a.status = 'executing' then return jsonb_build_object('ok', false, 'reason', 'in_progress'); end if;
  if a.status in ('cancelled', 'expired') then return jsonb_build_object('ok', false, 'reason', a.status); end if;
  if a.expires_at < now() then
    update public.ai_actions set status = 'expired' where id = a.id;
    return jsonb_build_object('ok', false, 'reason', 'expired');
  end if;
  if p_hash is distinct from a.params_hash then return jsonb_build_object('ok', false, 'reason', 'mismatch'); end if;
  if not app.has_role(a.workspace_id, case when a.level = 'C' then 'admin' else 'editor' end::public.workspace_role) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;
  if a.level = 'C' and coalesce(p_confirm, '') <> 'CONFIRMAR' then
    return jsonb_build_object('ok', false, 'reason', 'confirmation_required');
  end if;
  update public.ai_actions set status = 'executing', claimed_at = now() where id = a.id;
  perform app.audit(a.workspace_id, 'ai.action.confirmed', 'ai_action', a.id::text, jsonb_build_object('kind', a.kind, 'level', a.level));
  return jsonb_build_object('ok', true, 'replay', false, 'id', a.id, 'workspace_id', a.workspace_id, 'kind', a.kind,
                            'level', a.level, 'params', a.params);
end $$;

create or replace function public.ai_action_finish(p_id uuid, p_ok boolean, p_result jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); a public.ai_actions;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  update public.ai_actions set status = case when p_ok then 'done' else 'failed' end,
         result = coalesce(p_result, '{}'::jsonb), finished_at = now()
   where id = p_id and user_id = v_uid and status = 'executing'
  returning * into a;
  if a.id is null then return 'not_found'; end if;
  perform app.audit(a.workspace_id, case when p_ok then 'ai.action.done' else 'ai.action.failed' end, 'ai_action', a.id::text,
                    jsonb_build_object('kind', a.kind));
  return 'finished';
end $$;

create or replace function public.ai_action_cancel(p_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_n int;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  update public.ai_actions set status = 'cancelled', finished_at = now()
   where id = p_id and user_id = v_uid and status = 'pending';
  get diagnostics v_n = row_count;
  return case when v_n = 1 then 'cancelled' else 'not_found' end;
end $$;

-- Limpeza geral (operação/agendador): ações > 30 dias e métricas de uso da IA > 180 dias.
create or replace function app.ai_purge()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_a int; v_r int;
begin
  delete from public.ai_actions where created_at < now() - interval '30 days';
  get diagnostics v_a = row_count;
  delete from public.ai_requests where created_at < now() - interval '180 days' and status <> 'running';
  get diagnostics v_r = row_count;
  return jsonb_build_object('actions', v_a, 'requests', v_r);
end $$;

revoke all on function public.ai_action_prepare(uuid, text, text, jsonb, jsonb) from public, anon;
revoke all on function public.ai_action_claim(uuid, text, text) from public, anon;
revoke all on function public.ai_action_finish(uuid, boolean, jsonb) from public, anon;
revoke all on function public.ai_action_cancel(uuid) from public, anon;
grant execute on function public.ai_action_prepare(uuid, text, text, jsonb, jsonb) to authenticated;
grant execute on function public.ai_action_claim(uuid, text, text) to authenticated;
grant execute on function public.ai_action_finish(uuid, boolean, jsonb) to authenticated;
grant execute on function public.ai_action_cancel(uuid) to authenticated;
revoke all on function app.ai_purge() from public, anon, authenticated;
grant execute on function app.ai_purge() to service_role;
revoke all on function app.ai_action_min_level(text) from public;
grant execute on function app.ai_action_min_level(text) to authenticated, service_role;

-- Retenção automática (política de privacidade): propostas 30 dias, registros de uso da IA 180 dias. Diário, 03:17 UTC.
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron ausente: limpeza da IA não agendada';
    return;
  end if;
  if exists (select 1 from cron.job where jobname = 'zellon-ai-purge') then
    perform cron.unschedule('zellon-ai-purge');
  end if;
  perform cron.schedule('zellon-ai-purge', '17 3 * * *', $c$select app.ai_purge()$c$);
end $$;
