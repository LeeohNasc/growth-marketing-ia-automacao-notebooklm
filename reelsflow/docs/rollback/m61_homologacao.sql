-- Reversão da migration 61: remove o agendamento e a função. Os alertas já gravados em ops_alerts ficam (histórico).
begin;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from cron.job where jobname = 'zellon-ops-health') then
    perform cron.unschedule('zellon-ops-health');
  end if;
end $$;
drop function if exists app.ops_health_check();
commit;
