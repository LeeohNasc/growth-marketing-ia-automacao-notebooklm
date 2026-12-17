-- Rollback da migration 46 (cotas de IA por plano). Não apaga o livro-razão (usage_ledger): o histórico fica.
begin;
drop trigger if exists ai_requests_plan_quota on public.ai_requests;
drop trigger if exists transcribe_jobs_plan_quota on public.transcribe_jobs;
drop function if exists app.ai_request_plan_quota();
drop function if exists app.transcribe_job_plan_quota();
drop function if exists app.plan_quotas_on();
alter table public.ai_settings drop column if exists enforce_plan_quotas;
commit;
