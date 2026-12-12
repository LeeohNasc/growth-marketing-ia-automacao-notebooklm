-- 36. IA (Beta gratuito controlado): limites, registro de uso e orçamento.
--
-- Princípios:
-- - NENHUM prompt ou resposta é guardado: só métricas (tokens, custo estimado, latência, status).
-- - Toda chamada ao provedor passa por public.ai_begin (reserva) e public.ai_finish (fechamento), que rodam no banco
--   com trava (advisory lock global): contagens corretas mesmo com requisições simultâneas.
-- - Limites ajustáveis sem deploy (public.ai_settings, uma linha) e por workspace (public.ai_workspace_settings).
-- - Só editor/admin/owner do workspace usa a IA; viewer só vê o consumo.

-- 1. Configuração global (uma linha). Sem policies: só service_role/SECURITY DEFINER leem e escrevem.
create table public.ai_settings (
  id                          smallint primary key default 1 check (id = 1),
  enabled                     boolean not null default true,
  user_per_minute             int not null default 6   check (user_per_minute between 1 and 120),
  user_concurrent             int not null default 2   check (user_concurrent between 1 and 20),
  user_daily_requests         int not null default 30  check (user_daily_requests between 0 and 10000),
  workspace_daily_requests    int not null default 80  check (workspace_daily_requests between 0 and 100000),
  workspace_monthly_requests  int not null default 800 check (workspace_monthly_requests between 0 and 1000000),
  -- Abaixo do limite diário do plano gratuito da Groq (1.000 req/dia por modelo, lido em 12/12/2026).
  global_daily_requests       int not null default 900 check (global_daily_requests between 0 and 10000000),
  -- Orçamento diário em micro-dólares (1.000.000 = US$ 1,00). Reservas em andamento contam pela estimativa.
  global_daily_budget_micros  bigint not null default 2000000 check (global_daily_budget_micros >= 0),
  stale_after                 interval not null default interval '2 minutes',
  updated_at                  timestamptz not null default now()
);
insert into public.ai_settings (id) values (1);
alter table public.ai_settings enable row level security;
revoke all on public.ai_settings from anon, authenticated;

-- 2. Preferências por workspace (idioma padrão, voz da marca, liga/desliga, limites próprios mais baixos).
create table public.ai_workspace_settings (
  workspace_id               uuid primary key references public.workspaces (id) on delete cascade,
  enabled                    boolean not null default true,
  default_language           text not null default 'pt-BR' check (default_language in ('pt-BR', 'en', 'es')),
  brand_voice                text check (char_length(brand_voice) <= 300),
  -- Só podem REDUZIR o limite global (aplicado com least() em ai_begin).
  daily_requests_cap         int check (daily_requests_cap between 0 and 100000),
  monthly_requests_cap       int check (monthly_requests_cap between 0 and 1000000),
  updated_at                 timestamptz not null default now()
);
alter table public.ai_workspace_settings enable row level security;
create policy ai_ws_settings_select on public.ai_workspace_settings for select to authenticated
  using ((select app.has_role(workspace_id, 'viewer')));
create policy ai_ws_settings_insert on public.ai_workspace_settings for insert to authenticated
  with check ((select app.has_role(workspace_id, 'admin')));
create policy ai_ws_settings_update on public.ai_workspace_settings for update to authenticated
  using ((select app.has_role(workspace_id, 'admin'))) with check ((select app.has_role(workspace_id, 'admin')));
revoke all on public.ai_workspace_settings from anon;
grant select, insert, update on public.ai_workspace_settings to authenticated;

-- 3. Registro de cada chamada (sem conteúdo).
create table public.ai_requests (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       uuid not null references public.workspaces (id) on delete cascade,
  user_id            uuid not null references auth.users (id) on delete cascade,
  feature            text not null check (feature in
                       ('caption', 'rewrite', 'adapt', 'hashtags', 'plan', 'assistant', 'analyze')),
  tier               text not null check (tier in ('fast', 'smart')),
  model              text,
  status             text not null default 'running' check (status in ('running', 'ok', 'error', 'timeout')),
  input_tokens       int check (input_tokens >= 0),
  output_tokens      int check (output_tokens >= 0),
  est_cost_micros    bigint not null default 0 check (est_cost_micros >= 0),
  cost_micros        bigint not null default 0 check (cost_micros >= 0),
  latency_ms         int check (latency_ms >= 0),
  error_code         text check (char_length(error_code) <= 64),
  finish_token_hash  text not null,
  created_at         timestamptz not null default now(),
  finished_at        timestamptz
);
create index ai_requests_user_idx on public.ai_requests (user_id, created_at);
create index ai_requests_ws_idx on public.ai_requests (workspace_id, created_at);
create index ai_requests_day_idx on public.ai_requests (created_at);
create index ai_requests_running_idx on public.ai_requests (created_at) where status = 'running';

alter table public.ai_requests enable row level security;
create policy ai_requests_select on public.ai_requests for select to authenticated
  using ((select app.has_role(workspace_id, 'viewer')));
-- Nada de insert/update/delete direto; e o hash do token de fechamento não é legível.
revoke all on public.ai_requests from anon, authenticated;
grant select (id, workspace_id, user_id, feature, tier, model, status, input_tokens, output_tokens,
              est_cost_micros, cost_micros, latency_ms, error_code, created_at, finished_at)
  on public.ai_requests to authenticated;

-- Início do dia e do mês no fuso do produto (Brasil).
create or replace function app.ai_day_start(p_at timestamptz default now())
returns timestamptz language sql stable set search_path = '' as $$
  select (date_trunc('day', p_at at time zone 'America/Sao_Paulo')) at time zone 'America/Sao_Paulo'
$$;
create or replace function app.ai_month_start(p_at timestamptz default now())
returns timestamptz language sql stable set search_path = '' as $$
  select (date_trunc('month', p_at at time zone 'America/Sao_Paulo')) at time zone 'America/Sao_Paulo'
$$;

-- 4. Reserva. Retorna {ok:true, id, token, ...} ou {ok:false, reason, retry_after?}.
-- Ordem das verificações: autenticação → permissão → ligado → ritmo → concorrência → cotas → orçamento.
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
  if p_feature is null or p_feature not in ('caption', 'rewrite', 'adapt', 'hashtags', 'plan', 'assistant', 'analyze')
     or p_tier is null or p_tier not in ('fast', 'smart')
     or p_est_cost_micros is null or p_est_cost_micros < 0 or p_est_cost_micros > 1000000 then
    raise exception 'invalid ai request' using errcode = '22023';
  end if;
  if not app.has_role(p_workspace, 'editor') then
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

-- 5. Fechamento: só quem abriu (mesmo usuário + token secreto devolvido ao servidor) e só uma vez.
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

-- 6. Resumo para o indicador de uso na interface (viewer+).
create or replace function public.ai_usage_summary(p_workspace uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.ai_settings; w public.ai_workspace_settings; v_uid uuid := auth.uid();
        v_day timestamptz := app.ai_day_start(); v_month timestamptz := app.ai_month_start();
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not app.has_role(p_workspace, 'viewer') then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  select * into s from public.ai_settings where id = 1;
  select * into w from public.ai_workspace_settings where workspace_id = p_workspace;
  return jsonb_build_object(
    'ok', true,
    'enabled', coalesce(s.enabled, false) and coalesce(w.enabled, true),
    'can_use', app.has_role(p_workspace, 'editor'),
    'default_language', coalesce(w.default_language, 'pt-BR'),
    'user_day_used', (select count(*) from public.ai_requests where user_id = v_uid and created_at >= v_day and status in ('running', 'ok')),
    'user_day_limit', s.user_daily_requests,
    'workspace_month_used', (select count(*) from public.ai_requests where workspace_id = p_workspace and created_at >= v_month and status in ('running', 'ok')),
    'workspace_month_limit', least(s.workspace_monthly_requests, coalesce(w.monthly_requests_cap, s.workspace_monthly_requests)));
end $$;

revoke all on function public.ai_begin(uuid, text, text, bigint) from public, anon;
revoke all on function public.ai_finish(uuid, text, text, text, int, int, bigint, int, text) from public, anon;
revoke all on function public.ai_usage_summary(uuid) from public, anon;
grant execute on function public.ai_begin(uuid, text, text, bigint) to authenticated;
grant execute on function public.ai_finish(uuid, text, text, text, int, int, bigint, int, text) to authenticated;
grant execute on function public.ai_usage_summary(uuid) to authenticated;
revoke all on function app.ai_day_start(timestamptz) from public;
revoke all on function app.ai_month_start(timestamptz) from public;
grant execute on function app.ai_day_start(timestamptz) to authenticated, service_role;
grant execute on function app.ai_month_start(timestamptz) to authenticated, service_role;

-- 7. Melhores horários a partir dos dados REAIS do workspace (determinístico, sem IA).
-- Usa só posts com métrica de engajamento; mínimo de amostra decidido pela aplicação.
create or replace function public.ai_posting_stats(p_workspace uuid, p_timezone text default 'America/Sao_Paulo')
returns table (platform public.social_platform, weekday int, hour int, posts bigint, avg_engagement_rate numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not app.has_role(p_workspace, 'viewer') then return; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone) then
    raise exception 'invalid timezone' using errcode = '22023';
  end if;
  return query
    select sp.platform,
           extract(isodow from sp.published_at at time zone p_timezone)::int,
           extract(hour from sp.published_at at time zone p_timezone)::int,
           count(*),
           round(avg(sp.engagement_rate), 4)
      from public.social_posts sp
     where sp.workspace_id = p_workspace and sp.engagement_rate is not null
       and sp.published_at > now() - interval '180 days'
     group by 1, 2, 3;
end $$;
revoke all on function public.ai_posting_stats(uuid, text) from public, anon;
grant execute on function public.ai_posting_stats(uuid, text) to authenticated;
