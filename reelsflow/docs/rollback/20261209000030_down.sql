-- Rollback da migration 30. Antes: arquive ou aprove os conteúdos planejados (eles viram rascunhos comuns).
drop trigger if exists publication_jobs_editorial on public.publication_jobs;
drop trigger if exists campaigns_editorial on public.campaigns;
drop function if exists app.guard_job_editorial();
drop function if exists app.guard_campaign_editorial();
alter table public.campaigns drop column if exists approved_at, drop column if exists approved_by, drop column if exists editorial_status;
