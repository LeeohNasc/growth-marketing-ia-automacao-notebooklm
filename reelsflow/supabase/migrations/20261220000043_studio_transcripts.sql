-- 43. Transcrição (legendas automáticas do Studio) — cota "transcribe" e cache de transcrições.  ADITIVA.
--
-- Fluxo previsto (M5): o usuário pede a transcrição de um vídeo da Biblioteca; a rota do servidor chama
-- transcribe_begin com a sessão do usuário (permissão, cache, cotas, orçamento), LÊ O ARQUIVO DIRETO DO STORAGE (o
-- navegador não envia áudio), confere o sha256 dos bytes com o da mídia, envia à Groq com a chave do servidor, descarta
-- os bytes e chama transcribe_finish — que SÓ o service_role executa: um usuário não consegue gravar texto no cache
-- chamando a RPC diretamente. Nada roda sem ação do usuário.
--
-- * Desligada por padrão (transcribe_settings.enabled = false): ligar é uma decisão explícita por ambiente.
-- * Cache por mídia + versão do arquivo (sha256) + idioma + modelo + versão do motor: o mesmo vídeo não é cobrado duas
--   vezes, inclusive em cortes diferentes. A transcrição é a referência bruta; as legendas EDITADAS ficam no projeto
--   (studio_projects.config), em tempo do arquivo de origem, e não são sobrescritas por uma nova transcrição.
-- * Limites em SEGUNDOS DE ÁUDIO (é o que o provedor cobra e limita): por pedido, usuário/dia, workspace/dia e mês,
--   global/dia; pedidos por minuto e por dia (global), concorrência por usuário.
-- * Teto ACUMULADO do ambiente (total_seconds_cap, padrão 600 s = 10 min na homologação): contador monotônico em
--   transcribe_settings.total_seconds_used, reservado no início de cada pedido e NUNCA devolvido (nem em erro, nem
--   quando o workspace/mídia/job é apagado) — apagar dados não libera cota. Só o service_role altera o teto.
-- * Custo: US$ 0,04/h (whisper-large-v3-turbo, docs Groq "Speech to Text", lidas em 15/12/2026), mínimo cobrado de
--   10 s por pedido. A reserva soma ao MESMO orçamento diário global da IA (ai_settings.global_daily_budget_micros).
-- * Exclusão: cascata com workspace e mídia; mídia enviada à lixeira apaga as transcrições na hora (o texto falado
--   pode conter dados pessoais). Nenhum áudio é guardado no banco ou no Storage.
-- Rollback: docs/rollback/20261220000043_down.sql.

-- ---------------------------------------------------------------- configuração global (só service_role)
create table public.transcribe_settings (
  id                          smallint primary key default 1 check (id = 1),
  enabled                     boolean not null default false,
  model                       text not null default 'whisper-large-v3-turbo' check (char_length(model) between 1 and 64),
  engine_version              int not null default 1 check (engine_version between 1 and 1000),
  price_micros_per_hour       bigint not null default 40000 check (price_micros_per_hour between 0 and 100000000),
  min_billed_seconds          int not null default 10 check (min_billed_seconds between 0 and 600),
  max_request_seconds         int not null default 300 check (max_request_seconds between 1 and 7200),
  user_per_minute             int not null default 3 check (user_per_minute between 1 and 60),
  user_concurrent             int not null default 1 check (user_concurrent between 1 and 10),
  user_daily_seconds          int not null default 600 check (user_daily_seconds between 0 and 864000),
  workspace_daily_seconds     int not null default 1200 check (workspace_daily_seconds between 0 and 864000),
  workspace_monthly_seconds   int not null default 12000 check (workspace_monthly_seconds between 0 and 26000000),
  -- abaixo dos limites publicados para a conta (10 pedidos/min, 100/dia, 7.200 s de áudio/dia por modelo)
  global_requests_per_minute  int not null default 8 check (global_requests_per_minute between 0 and 10000),
  global_daily_requests       int not null default 80 check (global_daily_requests between 0 and 1000000),
  global_daily_seconds        int not null default 3600 check (global_daily_seconds between 0 and 86400000),
  -- teto acumulado de TODO o ambiente (não por dia nem por usuário); null = sem teto acumulado
  total_seconds_cap           int default 600 check (total_seconds_cap is null or total_seconds_cap between 0 and 100000000),
  total_seconds_used          bigint not null default 0 check (total_seconds_used >= 0),
  stale_after                 interval not null default interval '10 minutes',
  updated_at                  timestamptz not null default now()
);
insert into public.transcribe_settings (id) values (1);
alter table public.transcribe_settings enable row level security;
revoke all on public.transcribe_settings from anon, authenticated;

-- teto opcional por workspace (admin do workspace pode reduzir; nunca aumentar acima do global)
alter table public.ai_workspace_settings
  add column transcribe_daily_seconds_cap int check (transcribe_daily_seconds_cap between 0 and 864000);

-- ---------------------------------------------------------------- pedidos (controle de cota e custo; sem conteúdo)
create table public.transcribe_jobs (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       uuid not null references public.workspaces (id) on delete cascade,
  user_id            uuid references auth.users (id) on delete set null,
  media_id           uuid references public.media_assets (id) on delete set null,
  language           text not null check (language in ('pt', 'en', 'es')),
  model              text not null,
  audio_seconds      numeric(8, 2) not null check (audio_seconds > 0),
  billed_seconds     int not null check (billed_seconds >= 0),
  est_cost_micros    bigint not null check (est_cost_micros >= 0),
  cost_micros        bigint not null default 0 check (cost_micros >= 0),
  status             text not null default 'running' check (status in ('running', 'ok', 'error', 'timeout')),
  error_code         text check (char_length(error_code) <= 64),
  latency_ms         int check (latency_ms between 0 and 600000),
  finish_token_hash  text not null,
  created_at         timestamptz not null default now(),
  finished_at        timestamptz
);
create index transcribe_jobs_created_idx on public.transcribe_jobs (created_at) include (status, billed_seconds, est_cost_micros, cost_micros);
create index transcribe_jobs_user_idx on public.transcribe_jobs (user_id, created_at);
create index transcribe_jobs_ws_idx on public.transcribe_jobs (workspace_id, created_at);
alter table public.transcribe_jobs enable row level security;
-- cada um vê os próprios pedidos; admin do workspace vê os do workspace (consumo)
create policy transcribe_jobs_select on public.transcribe_jobs for select to authenticated
  using (user_id = (select auth.uid()) or (select app.has_role(workspace_id, 'admin')));
revoke all on public.transcribe_jobs from anon, authenticated;
grant select (id, workspace_id, user_id, media_id, language, model, audio_seconds, billed_seconds, cost_micros,
              status, error_code, latency_ms, created_at, finished_at) on public.transcribe_jobs to authenticated;

-- ---------------------------------------------------------------- transcrições (cache)
create table public.studio_transcripts (
  id              uuid primary key default gen_random_uuid(),
  workspace_id    uuid not null references public.workspaces (id) on delete cascade,
  media_id        uuid not null references public.media_assets (id) on delete cascade,
  media_sha256    text not null check (media_sha256 ~ '^[0-9a-f]{64}$'),
  language        text not null check (language in ('pt', 'en', 'es')),
  model           text not null check (char_length(model) between 1 and 64),
  engine_version  int not null,
  duration_ms     int not null check (duration_ms between 0 and 7200000),
  -- [{ "s": início em s, "e": fim em s, "t": texto }] em tempo do arquivo de origem
  segments        jsonb not null check (jsonb_typeof(segments) = 'array' and jsonb_array_length(segments) <= 5000
                                        and octet_length(segments::text) <= 400000),
  job_id          uuid references public.transcribe_jobs (id) on delete set null,
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  unique (workspace_id, media_id, media_sha256, language, model, engine_version)
);
create index studio_transcripts_media_idx on public.studio_transcripts (media_id);
alter table public.studio_transcripts enable row level security;
-- leitura por membros do workspace, só enquanto a mídia não está na lixeira; escrita só pelas funções abaixo
create policy studio_transcripts_select on public.studio_transcripts for select to authenticated
  using ((select app.has_role(workspace_id, 'viewer'))
         and exists (select 1 from public.media_assets m where m.id = media_id and m.deleted_at is null));
revoke all on public.studio_transcripts from anon, authenticated;
grant select on public.studio_transcripts to authenticated;

-- mídia enviada à lixeira: apaga as transcrições na hora (a exclusão definitiva já cascateia)
create or replace function app.media_trash_drop_transcripts() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    delete from public.studio_transcripts where media_id = new.id;
  end if;
  return new;
end $$;
revoke all on function app.media_trash_drop_transcripts() from public, anon, authenticated;
create trigger media_trash_drop_transcripts after update of deleted_at on public.media_assets
  for each row execute function app.media_trash_drop_transcripts();

-- ---------------------------------------------------------------- reserva
create or replace function public.transcribe_begin(p_workspace uuid, p_media uuid, p_language text, p_audio_seconds numeric)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  s public.transcribe_settings;
  a public.ai_settings;
  w public.ai_workspace_settings;
  m public.media_assets;
  v_day timestamptz := app.ai_day_start();
  v_month timestamptz := app.ai_month_start();
  v_billed int; v_est bigint; v_n bigint; v_sec numeric; v_cost bigint; v_cap int;
  v_cached uuid; v_id uuid; v_token text; v_tcap int; v_tused bigint;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_language is null or p_language not in ('pt', 'en', 'es')
     or p_audio_seconds is null or p_audio_seconds <= 0 or p_audio_seconds > 7200 then
    raise exception 'invalid transcribe request' using errcode = '22023';
  end if;
  if not app.has_role(p_workspace, 'editor') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;
  select * into m from public.media_assets where id = p_media and workspace_id = p_workspace and deleted_at is null;
  if m.id is null or m.status <> 'ready' then
    return jsonb_build_object('ok', false, 'reason', 'media_unavailable');
  end if;
  if m.has_audio is false then
    return jsonb_build_object('ok', false, 'reason', 'no_audio');
  end if;
  -- a duração declarada não pode passar da duração real da mídia (+1 s de tolerância)
  if m.duration_ms is not null and p_audio_seconds > m.duration_ms / 1000.0 + 1 then
    raise exception 'invalid transcribe request' using errcode = '22023';
  end if;

  select * into s from public.transcribe_settings where id = 1;
  select * into a from public.ai_settings where id = 1;
  select * into w from public.ai_workspace_settings where workspace_id = p_workspace;

  -- cache: mesma mídia, mesma versão do arquivo, idioma, modelo e motor → sem custo
  select id into v_cached from public.studio_transcripts
   where workspace_id = p_workspace and media_id = p_media and media_sha256 = m.sha256 and language = p_language
     and model = s.model and engine_version = s.engine_version;
  if v_cached is not null then
    return jsonb_build_object('ok', true, 'cached', true, 'transcript_id', v_cached);
  end if;

  if not coalesce(s.enabled, false) or not coalesce(a.enabled, false) or not coalesce(w.enabled, true) then
    return jsonb_build_object('ok', false, 'reason', 'disabled');
  end if;
  if p_audio_seconds > s.max_request_seconds then
    return jsonb_build_object('ok', false, 'reason', 'too_long', 'limit', s.max_request_seconds);
  end if;

  perform pg_advisory_xact_lock(hashtextextended('rf:transcribe:begin', 0));
  update public.transcribe_jobs set status = 'timeout', error_code = 'stale', finished_at = now(), cost_micros = est_cost_micros
   where status = 'running' and created_at < now() - s.stale_after;

  v_billed := greatest(s.min_billed_seconds, ceil(p_audio_seconds)::int);
  v_est := ceil(v_billed * s.price_micros_per_hour / 3600.0)::bigint;

  -- teto acumulado do ambiente (relido sob o lock: o valor de s pode ser anterior a outro pedido concorrente)
  select total_seconds_cap, total_seconds_used into v_tcap, v_tused from public.transcribe_settings where id = 1;
  if v_tcap is not null and v_tused + v_billed > v_tcap then
    return jsonb_build_object('ok', false, 'reason', 'total_limit', 'limit', v_tcap, 'used', v_tused);
  end if;

  select count(*) into v_n from public.transcribe_jobs where user_id = v_uid and created_at > now() - interval '1 minute';
  if v_n >= s.user_per_minute then return jsonb_build_object('ok', false, 'reason', 'rate_limited', 'retry_after', 60); end if;
  select count(*) into v_n from public.transcribe_jobs where user_id = v_uid and status = 'running';
  if v_n >= s.user_concurrent then return jsonb_build_object('ok', false, 'reason', 'busy', 'retry_after', 10); end if;
  -- erros do provedor não gastam cota de segundos do usuário/workspace; contam no global (o provedor pode ter cobrado)
  select coalesce(sum(billed_seconds), 0) into v_sec from public.transcribe_jobs
   where user_id = v_uid and created_at >= v_day and status in ('running', 'ok');
  if v_sec + v_billed > s.user_daily_seconds then
    return jsonb_build_object('ok', false, 'reason', 'user_daily_limit', 'limit', s.user_daily_seconds, 'used', v_sec);
  end if;
  v_cap := least(s.workspace_daily_seconds, coalesce(w.transcribe_daily_seconds_cap, s.workspace_daily_seconds));
  select coalesce(sum(billed_seconds), 0) into v_sec from public.transcribe_jobs
   where workspace_id = p_workspace and created_at >= v_day and status in ('running', 'ok');
  if v_sec + v_billed > v_cap then
    return jsonb_build_object('ok', false, 'reason', 'workspace_daily_limit', 'limit', v_cap, 'used', v_sec);
  end if;
  select coalesce(sum(billed_seconds), 0) into v_sec from public.transcribe_jobs
   where workspace_id = p_workspace and created_at >= v_month and status in ('running', 'ok');
  if v_sec + v_billed > s.workspace_monthly_seconds then
    return jsonb_build_object('ok', false, 'reason', 'workspace_monthly_limit', 'limit', s.workspace_monthly_seconds, 'used', v_sec);
  end if;
  select count(*) into v_n from public.transcribe_jobs where created_at > now() - interval '1 minute';
  if v_n >= s.global_requests_per_minute then return jsonb_build_object('ok', false, 'reason', 'rate_limited', 'retry_after', 60); end if;
  select count(*), coalesce(sum(billed_seconds), 0) into v_n, v_sec from public.transcribe_jobs where created_at >= v_day;
  if v_n >= s.global_daily_requests or v_sec + v_billed > s.global_daily_seconds then
    return jsonb_build_object('ok', false, 'reason', 'global_limit');
  end if;
  -- orçamento diário ÚNICO da IA: chamadas de texto + transcrições (as em andamento pela estimativa)
  select coalesce(sum(case when status = 'running' then est_cost_micros else cost_micros end), 0) into v_cost
    from public.ai_requests where created_at >= v_day;
  select v_cost + coalesce(sum(case when status = 'running' then est_cost_micros else cost_micros end), 0) into v_cost
    from public.transcribe_jobs where created_at >= v_day;
  if v_cost + v_est > a.global_daily_budget_micros then
    return jsonb_build_object('ok', false, 'reason', 'budget_exhausted');
  end if;

  update public.transcribe_settings set total_seconds_used = total_seconds_used + v_billed where id = 1;
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.transcribe_jobs (workspace_id, user_id, media_id, language, model, audio_seconds, billed_seconds,
                                      est_cost_micros, finish_token_hash)
  values (p_workspace, v_uid, p_media, p_language, s.model, p_audio_seconds, v_billed, v_est,
          encode(sha256(convert_to(v_token, 'UTF8')), 'hex'))
  returning id into v_id;
  return jsonb_build_object('ok', true, 'cached', false, 'job_id', v_id, 'token', v_token, 'model', s.model,
                            'billed_seconds', v_billed, 'est_cost_micros', v_est);
end $$;

-- ---------------------------------------------------------------- fechamento (grava o resultado no cache)
-- Só service_role (rota do servidor). p_user é o usuário autenticado pela rota e precisa ser o dono do pedido.
create or replace function public.transcribe_finish(
  p_job uuid, p_user uuid, p_token text, p_status text, p_segments jsonb, p_duration_ms int, p_latency_ms int, p_error_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := p_user;
  j public.transcribe_jobs;
  m public.media_assets;
  s public.transcribe_settings;
  v_tid uuid;
begin
  if v_uid is null then raise exception 'invalid transcribe request' using errcode = '22023'; end if;
  if p_status is null or p_status not in ('ok', 'error') or p_token is null then
    raise exception 'invalid transcribe request' using errcode = '22023';
  end if;
  select * into j from public.transcribe_jobs where id = p_job for update;
  if j.id is null or j.user_id is distinct from v_uid or j.status <> 'running'
     or j.finish_token_hash <> encode(sha256(convert_to(p_token, 'UTF8')), 'hex') then
    return jsonb_build_object('ok', false, 'reason', 'invalid_job');
  end if;
  update public.transcribe_jobs
     set status = p_status, finished_at = now(), latency_ms = p_latency_ms, error_code = left(p_error_code, 64),
         -- o provedor cobra pelo áudio enviado, também em falhas depois do envio
         cost_micros = est_cost_micros
   where id = j.id;
  if p_status <> 'ok' then return jsonb_build_object('ok', true, 'transcript_id', null); end if;
  if p_segments is null or jsonb_typeof(p_segments) <> 'array' or p_duration_ms is null then
    raise exception 'invalid transcribe request' using errcode = '22023';
  end if;
  select * into s from public.transcribe_settings where id = 1;
  select * into m from public.media_assets where id = j.media_id and deleted_at is null;
  if m.id is null then return jsonb_build_object('ok', false, 'reason', 'media_unavailable'); end if;
  insert into public.studio_transcripts (workspace_id, media_id, media_sha256, language, model, engine_version,
                                         duration_ms, segments, job_id, created_by)
  values (j.workspace_id, m.id, m.sha256, j.language, j.model, s.engine_version, p_duration_ms, p_segments, j.id, v_uid)
  on conflict (workspace_id, media_id, media_sha256, language, model, engine_version) do nothing
  returning id into v_tid;
  if v_tid is null then
    select id into v_tid from public.studio_transcripts
     where workspace_id = j.workspace_id and media_id = m.id and media_sha256 = m.sha256 and language = j.language
       and model = j.model and engine_version = s.engine_version;
  end if;
  return jsonb_build_object('ok', true, 'transcript_id', v_tid);
end $$;

-- ---------------------------------------------------------------- consumo (para a interface)
create or replace function public.transcribe_usage(p_workspace uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  s public.transcribe_settings;
  w public.ai_workspace_settings;
begin
  if v_uid is null or not app.has_role(p_workspace, 'viewer') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;
  select * into s from public.transcribe_settings where id = 1;
  select * into w from public.ai_workspace_settings where workspace_id = p_workspace;
  return jsonb_build_object(
    'ok', true, 'enabled', s.enabled and coalesce(w.enabled, true), 'max_request_seconds', s.max_request_seconds,
    'user_daily_seconds', s.user_daily_seconds,
    'total_seconds_cap', s.total_seconds_cap, 'total_seconds_used', s.total_seconds_used,
    'user_used_seconds', (select coalesce(sum(billed_seconds), 0) from public.transcribe_jobs
                           where user_id = v_uid and created_at >= app.ai_day_start() and status in ('running', 'ok')),
    'workspace_daily_seconds', least(s.workspace_daily_seconds, coalesce(w.transcribe_daily_seconds_cap, s.workspace_daily_seconds)),
    'workspace_used_seconds', (select coalesce(sum(billed_seconds), 0) from public.transcribe_jobs
                                where workspace_id = p_workspace and created_at >= app.ai_day_start() and status in ('running', 'ok')));
end $$;

revoke all on function public.transcribe_begin(uuid, uuid, text, numeric) from public, anon, authenticated;
-- os privilégios padrão do Supabase dão EXECUTE a anon/authenticated em funções novas: revogar explicitamente
revoke all on function public.transcribe_finish(uuid, uuid, text, text, jsonb, int, int, text) from public, anon, authenticated;
revoke all on function public.transcribe_usage(uuid) from public, anon, authenticated;
grant execute on function public.transcribe_begin(uuid, uuid, text, numeric) to authenticated;
grant execute on function public.transcribe_finish(uuid, uuid, text, text, jsonb, int, int, text) to service_role;
grant execute on function public.transcribe_usage(uuid) to authenticated;
