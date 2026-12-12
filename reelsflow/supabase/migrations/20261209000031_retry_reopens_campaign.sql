-- Zellon AI V4.0 — B1. Migration 31.
-- Defeito: quando todas as publicações de uma campanha terminam, o worker a marca 'completed'. "Tentar novamente"
-- (reschedule_job) devolvia a publicação a 'scheduled', mas o worker só promove publicações de campanhas 'active':
-- a retentativa ficava "Agendada" para sempre.
-- Correção: ao reagendar uma publicação elegível de campanha 'completed', a campanha volta a 'active' na MESMA
-- transação (o worker a conclui de novo quando tudo terminar). Nada mais muda:
--   - mesma assinatura, mesmas permissões (editor do próprio workspace) e mesmas regras de status/horário;
--   - campanha arquivada (cancelada) não é reaberta: recusa;
--   - campanha em rascunho (inclusive conteúdo planejado) continua rascunho — nada é reativado;
--   - publicações já concluídas não são tocadas; nenhuma linha é inserida (sem duplicatas).
-- Ordem de travas: campanha e depois publicação, a mesma de set_campaign_status (evita impasse entre as duas).
-- Rollback: docs/rollback/20261209000031_down.sql (restaura a versão da migration 17).

create or replace function public.reschedule_job(p_job uuid, p_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.publication_jobs; c public.campaigns; v_campaign uuid; v_reopen boolean := false;
begin
  select campaign_id into v_campaign from public.publication_jobs where id = p_job;
  if v_campaign is not null then
    select * into c from public.campaigns where id = v_campaign for update;
  end if;
  select * into r from public.publication_jobs where id = p_job for update;
  if r.id is null or not app.has_role(r.workspace_id, 'editor') then
    raise exception 'not found' using errcode = '42501';
  end if;
  if r.status not in ('draft', 'scheduled', 'needs_review', 'failed_retryable', 'failed_permanent') then
    raise exception 'publication cannot be rescheduled in status %', r.status using errcode = 'P0001';
  end if;
  if c.status = 'archived' then
    raise exception 'campaign is archived' using errcode = 'P0001';
  end if;
  -- Só uma publicação AGENDADA pode estar prestes a ser pega pelo worker.
  if r.status = 'scheduled' and r.scheduled_at <= now() + app.edit_freeze() then
    raise exception 'publication is too close to its scheduled time' using errcode = 'P0001';
  end if;
  if p_at <= now() + app.edit_freeze() then
    raise exception 'scheduled time must be in the future' using errcode = '22023';
  end if;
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
  -- B1: a publicação voltou para a fila; a campanha concluída volta a ativa para o worker promovê-la.
  if c.status = 'completed' and r.status <> 'draft' and c.editorial_status = 'approved' then
    update public.campaigns set status = 'active', completed_at = null where id = c.id and status = 'completed';
    v_reopen := found;
  end if;
  perform app.audit(r.workspace_id, 'job.rescheduled', 'publication_job', r.id::text,
    jsonb_build_object('from', r.scheduled_at, 'to', p_at, 'status', r.status, 'campaign_reopened', v_reopen));
end $$;
