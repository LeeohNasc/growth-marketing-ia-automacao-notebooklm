-- Reversão da migration 60 (homologação). Remove os caches "auto" (são só cache: a próxima transcrição refaz),
-- restaura as checagens e a função anterior. Não toca nos projetos (legendas já aplicadas ficam).
begin;
drop function if exists public.transcribe_set_detected_language(uuid, text, text);
delete from public.studio_transcripts where language = 'auto';
update public.transcribe_jobs set language = 'pt' where language = 'auto'; -- histórico de custo preservado
alter table public.studio_transcripts drop column if exists detected_language;
alter table public.studio_transcripts drop constraint studio_transcripts_language_check;
alter table public.studio_transcripts add constraint studio_transcripts_language_check check (language in ('pt', 'en', 'es'));
alter table public.transcribe_jobs drop constraint transcribe_jobs_language_check;
alter table public.transcribe_jobs add constraint transcribe_jobs_language_check check (language in ('pt', 'en', 'es'));
CREATE OR REPLACE FUNCTION app.transcribe_begin(p_workspace uuid, p_media uuid, p_language text, p_audio_seconds numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$

;
commit;
