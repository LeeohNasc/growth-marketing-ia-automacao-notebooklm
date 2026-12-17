-- 46. Cotas COMERCIAIS de IA e transcrição por plano (renováveis por mês), separadas dos limites de homologação. ADITIVA.
--
-- * Desligada por padrão: ai_settings.enforce_plan_quotas = false. Homologação continua só com os limites atuais
--   (ai_settings / transcribe_settings: ritmo, concorrência, cotas diárias, teto global e orçamento). Em produção
--   comercial liga-se a chave — os limites atuais continuam valendo POR CIMA (são o teto de segurança global).
-- * Fonte dos limites: app.workspace_limits(ws) = versão do plano (billing_plan_versions.limits) + exceções da assinatura.
--   Chaves usadas: ai_credits_month (1 crédito por pedido de IA de texto/análise de cortes) e
--   video_processing_minutes_month (minutos de áudio transcritos, arredondados para cima). Chave ausente = sem limite.
--   Esta migration NÃO altera valores de nenhum plano.
-- * Reserva ATÔMICA no mesmo commit do pedido (gatilho AFTER INSERT): passou do limite → 'plan limit: <métrica>'
--   (P0001) e o pedido inteiro é desfeito (nada vai ao provedor). Idempotente por chave 'ai:<id>' / 'tr:<id>'
--   (public.quota_reserve/commit/release, migration 21, com trava por workspace+métrica). Renova no mês do workspace.
-- * Fechamento: ok → consumo confirmado; timeout → confirmado (o provedor pode ter cobrado); erro → reserva liberada.
--   Reservas abandonadas expiram sozinhas (TTL 15 min). Respostas do cache não criam pedido: não gastam cota.
-- * Auditoria: usage_ledger (quem, quanto, quando, estado) + ai_requests/transcribe_jobs.
-- Rollback: docs/rollback/20261223000046_down.sql.

alter table public.ai_settings add column enforce_plan_quotas boolean not null default false;

create or replace function app.plan_quotas_on() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select enforce_plan_quotas from public.ai_settings where id = 1), false)
$$;

create or replace function app.ai_request_plan_quota()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  if not app.plan_quotas_on() then return null; end if;
  if tg_op = 'INSERT' then
    r := public.quota_reserve(new.workspace_id, 'ai_credits_month', 1, 'ai:' || new.id::text, interval '15 minutes', null, false);
    if not coalesce((r ->> 'ok')::boolean, false) then perform app.limit_error('ai_credits_month'); end if;
  elsif new.status is distinct from old.status then
    if new.status in ('ok', 'timeout') then
      perform public.quota_commit(new.workspace_id, 'ai_credits_month', 'ai:' || new.id::text, 1);
    elsif new.status = 'error' then
      perform public.quota_release(new.workspace_id, 'ai_credits_month', 'ai:' || new.id::text);
    end if;
  end if;
  return null;
end $$;
revoke all on function app.ai_request_plan_quota() from public, anon, authenticated;
create trigger ai_requests_plan_quota after insert or update of status on public.ai_requests
  for each row execute function app.ai_request_plan_quota();

create or replace function app.transcribe_job_plan_quota()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r jsonb; v_min bigint;
begin
  if not app.plan_quotas_on() then return null; end if;
  v_min := greatest(1, ceil(new.billed_seconds / 60.0))::bigint;
  if tg_op = 'INSERT' then
    r := public.quota_reserve(new.workspace_id, 'video_processing_minutes_month', v_min, 'tr:' || new.id::text, interval '15 minutes', null, false);
    if not coalesce((r ->> 'ok')::boolean, false) then perform app.limit_error('video_processing_minutes_month'); end if;
  elsif new.status is distinct from old.status then
    if new.status in ('ok', 'timeout') then
      perform public.quota_commit(new.workspace_id, 'video_processing_minutes_month', 'tr:' || new.id::text, v_min);
    elsif new.status = 'error' then
      perform public.quota_release(new.workspace_id, 'video_processing_minutes_month', 'tr:' || new.id::text);
    end if;
  end if;
  return null;
end $$;
revoke all on function app.transcribe_job_plan_quota() from public, anon, authenticated;
create trigger transcribe_jobs_plan_quota after insert or update of status on public.transcribe_jobs
  for each row execute function app.transcribe_job_plan_quota();
