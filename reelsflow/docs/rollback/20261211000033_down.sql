-- Rollback da migration 33 ("editor só planeja"). Remove só o que ela criou; dados não mudam.
-- Campanhas criadas por editores enquanto a regra valia continuam 'planned' (estado válido; um admin aprova).
begin;
drop trigger if exists campaigns_editor_plans on public.campaigns;
drop trigger if exists publication_jobs_editor_plans_ins on public.publication_jobs;
drop trigger if exists publication_jobs_editor_plans_upd on public.publication_jobs;
drop function if exists app.guard_campaign_scheduling();
drop function if exists app.guard_job_scheduling();
delete from supabase_migrations.schema_migrations where version = '20261211000033';
commit;
