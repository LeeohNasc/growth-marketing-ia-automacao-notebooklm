-- Zellon AI — Migration 35. Retentativa segura de publicações em revisão.
-- Defeito (revisão do PR #35, R2): "Tentar novamente" devolvia a 'scheduled' uma publicação 'needs_review' mesmo quando
-- o worker já tinha falado com a rede (checkpoint externo gravado) e não confirmou o resultado. O post pode já estar no
-- ar: reenviar arrisca publicar duas vezes.
-- Correção: reschedule_job recusa 'needs_review' com checkpoint externo. A pessoa confere na rede e usa "Marcar como
-- publicada" (confirm_job_published) ou cancela. Itens em revisão SEM checkpoint (ex.: horário perdido, 'late') nunca
-- chegaram à rede e continuam podendo ser reagendados. Nada mais muda (mesma assinatura, permissões e regras da 31).
-- Também (R4): pausar/retomar uma conta e mudar o espaçamento mínimo passam a gerar auditoria (antes, uma conta pausada
-- podia voltar a publicar sem registro de quem a retomou). Só acrescenta um gatilho; nenhum dado muda.
-- Rollback: docs/rollback/20261212000035_down.sql (restaura a versão da migration 31 e remove o gatilho).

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
  if r.status = 'needs_review' and r.external_checkpoint is not null then
    raise exception 'publication may already be published' using errcode = 'P0001';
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

create function app.audit_social_account_settings()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.paused is distinct from old.paused then
    perform app.audit(new.workspace_id, case when new.paused then 'account.paused' else 'account.resumed' end,
      'social_account', new.id::text, jsonb_build_object('platform', new.platform));
  end if;
  if new.min_spacing_minutes is distinct from old.min_spacing_minutes then
    perform app.audit(new.workspace_id, 'account.spacing_changed', 'social_account', new.id::text,
      jsonb_build_object('min_spacing_minutes', jsonb_build_array(old.min_spacing_minutes, new.min_spacing_minutes)));
  end if;
  return null;
end $$;
revoke all on function app.audit_social_account_settings() from public, anon, authenticated;
create trigger social_accounts_audit_settings after update of paused, min_spacing_minutes on public.social_accounts
  for each row execute function app.audit_social_account_settings();
