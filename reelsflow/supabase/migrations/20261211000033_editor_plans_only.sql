-- Zellon AI V4.1 — "editor só planeja". Migration 33. Só acrescenta (2 funções-gatilho + 3 gatilhos); nenhuma
-- função existente é reescrita e nenhuma linha existente muda de valor.
--
-- Regra no BANCO (vale para o app e para chamadas diretas à API com o token do usuário):
--   1. Campanha criada por quem não é admin nasce PLANEJADA (editorial_status = 'planned'), mesmo que o pedido
--      diga outra coisa. Aprovar já exigia admin (migration 30).
--   2. Agendar exige admin: ativar ou retomar campanha, e colocar publicação em 'scheduled'/'queued' (inserir ou
--      mudar de situação), quando a chamada vem de um usuário. Isso cobre set_campaign_status, save_campaign_plan
--      em campanha ativa/pausada (incluir conteúdo novo numa campanha em andamento) e qualquer caminho futuro.
--   Exceções que NÃO introduzem conteúdo novo e continuam permitidas a editores:
--     - retentativa de publicação que já tinha sido agendada (failed_retryable / failed_permanent / needs_review →
--       scheduled; fluxo B1, migration 31);
--     - mudar só o horário sem mudar a situação (reagendar, swap_job_times);
--     - reabrir campanha concluída por causa dessa retentativa (completed → active);
--     - pausar, arquivar, cancelar, planejar (rascunho).
--   Processos internos sem usuário (worker, service_role) não passam por estas regras.
--
-- Rollback: docs/rollback/20261211000033_down.sql.

create function app.guard_campaign_scheduling()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null or app.has_role(new.workspace_id, 'admin') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.editorial_status := 'planned';
    return new;
  end if;
  -- 'completed' → 'active' é a reabertura da retentativa (reschedule_job, migration 31): permitida, pois só
  -- acontece quando uma publicação JÁ agendada antes volta à fila (o gatilho de publicações confere isso).
  if new.status = 'active' and old.status in ('draft', 'paused') then
    raise exception 'scheduling requires admin' using errcode = '42501';
  end if;
  return new;
end $$;

-- Nome escolhido para rodar ANTES de campaigns_editorial (ordem alfabética), que valida o estado editorial.
create trigger campaigns_editor_plans before insert or update of status on public.campaigns
  for each row execute function app.guard_campaign_scheduling();

create function app.guard_job_scheduling()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null or new.status not in ('scheduled', 'queued') then
    return new;
  end if;
  if tg_op = 'UPDATE' and (old.status in ('scheduled', 'queued')
     or old.status in ('failed_retryable', 'failed_permanent', 'needs_review')) then
    return new; -- já estava agendada, ou é retentativa de algo que já tinha sido agendado
  end if;
  if not app.has_role(new.workspace_id, 'admin') then
    raise exception 'scheduling requires admin' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger publication_jobs_editor_plans_ins before insert on public.publication_jobs
  for each row execute function app.guard_job_scheduling();
create trigger publication_jobs_editor_plans_upd before update of status on public.publication_jobs
  for each row execute function app.guard_job_scheduling();

revoke all on function app.guard_campaign_scheduling() from public, anon, authenticated;
revoke all on function app.guard_job_scheduling() from public, anon, authenticated;
