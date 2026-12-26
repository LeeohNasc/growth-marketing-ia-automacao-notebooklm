-- Rollback da 59: wrappers voltam à definição da 44 (sem teto mensal); colunas e funções auxiliares removidas.
-- Não apaga dados de uso (ai_requests/transcribe_jobs). Permissões dos wrappers não mudam com create or replace.
begin;
create or replace function public.ai_begin(p_workspace uuid, p_feature text, p_tier text, p_est_cost_micros bigint,
  p_est_tokens integer default 0, p_est_requests integer default 1, p_server_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not app.server_key_ok(p_server_key) then raise exception 'server key required' using errcode = '42501'; end if;
  return app.ai_begin(p_workspace, p_feature, p_tier, p_est_cost_micros, p_est_tokens, p_est_requests);
end $$;
create or replace function public.transcribe_begin(p_workspace uuid, p_media uuid, p_language text, p_audio_seconds numeric,
  p_server_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not app.server_key_ok(p_server_key) then raise exception 'server key required' using errcode = '42501'; end if;
  return app.transcribe_begin(p_workspace, p_media, p_language, p_audio_seconds);
end $$;
drop function if exists app.ai_month_usage_micros();
drop function if exists app.transcribe_month_seconds();
alter table public.ai_settings drop column if exists global_monthly_budget_micros;
alter table public.transcribe_settings drop column if exists global_monthly_seconds;
commit;
