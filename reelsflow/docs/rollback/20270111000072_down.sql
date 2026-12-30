-- Reversão da migration 72 (zernio_cleanup_schedule). Desliga a limpeza agendada; a limpeza "de carona" da
-- função zernio-connect continua (fila e estados da mig 71 intactos). Não apaga tentativas nem contas.
-- Depois: remover a Edge Function zernio-cleanup no painel do Supabase (ou deixá-la: sem o segredo, responde 403).
begin;
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.unschedule('zellon-zernio-cleanup') where exists (select 1 from cron.job where jobname = 'zellon-zernio-cleanup');
  end if;
  if to_regclass('vault.secrets') is not null then
    delete from vault.secrets where name = 'zernio_cleanup_secret';
  end if;
end $$;
update public.ops_alerts set resolved_at = now() where kind like 'zernio_cleanup%' and resolved_at is null;
drop function public.admin_zernio_cleanup_status();
drop function app.zernio_cleanup_tick();
drop function app.zernio_cleanup_alerts();
drop function app.zernio_cleanup_due();
drop function app.zernio_cleanup_lease(boolean);
drop table app.zernio_cleanup_state;
drop table app.zernio_cleanup_runs;
commit;
