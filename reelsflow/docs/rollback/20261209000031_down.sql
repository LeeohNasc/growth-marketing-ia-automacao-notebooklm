-- Rollback da migration 31: restaura reschedule_job exatamente como na migration 17 (sem reabrir campanha concluída).
begin;
create or replace function public.reschedule_job(p_job uuid, p_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.publication_jobs; c public.campaigns;
begin
  select * into r from public.publication_jobs where id = p_job for update;
  if r.id is null or not app.has_role(r.workspace_id, 'editor') then
    raise exception 'not found' using errcode = '42501';
  end if;
  if r.status not in ('draft', 'scheduled', 'needs_review', 'failed_retryable', 'failed_permanent') then
    raise exception 'publication cannot be rescheduled in status %', r.status using errcode = 'P0001';
  end if;
  -- Só uma publicação AGENDADA pode estar prestes a ser pega pelo worker.
  if r.status = 'scheduled' and r.scheduled_at <= now() + app.edit_freeze() then
    raise exception 'publication is too close to its scheduled time' using errcode = 'P0001';
  end if;
  if p_at <= now() + app.edit_freeze() then
    raise exception 'scheduled time must be in the future' using errcode = '22023';
  end if;
  select * into c from public.campaigns where id = r.campaign_id;
  update public.publication_jobs
     set scheduled_at = p_at,
         next_attempt_at = p_at,
         local_date = (p_at at time zone r.timezone)::date,
         local_time = (p_at at time zone r.timezone)::time,
         dst_adjusted = false,
         pinned = true,
         status = case when r.status = 'draft' or c.status = 'draft' then 'draft'::public.job_status else 'scheduled'::public.job_status end,
         attempt_count = case when r.status in ('failed_retryable', 'failed_permanent', 'needs_review') then 0 else attempt_count end,
         review_reason = null,
         last_error_class = case when r.status in ('failed_permanent', 'needs_review') then null else last_error_class end
   where id = r.id;
  perform app.audit(r.workspace_id, 'job.rescheduled', 'publication_job', r.id::text,
    jsonb_build_object('from', r.scheduled_at, 'to', p_at, 'status', r.status));
end $$;
delete from supabase_migrations.schema_migrations where version = '20261209000031';
commit;
