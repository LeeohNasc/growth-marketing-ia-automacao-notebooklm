-- Reversão da migration 53 (egress_controls) na HOMOLOGAÇÃO. Uma transação. Exige o schema backup_m53 criado antes da
-- aplicação (funções, grants, versões de plano, infra_settings, constraint). Executar só com autorização.
begin;
drop function if exists public.egress_record(uuid, uuid[], text, text);
drop function if exists public.egress_reserve(uuid, uuid[], text);
drop function if exists app.egress_account(uuid, uuid[], text, text);
drop function if exists app.egress_take(uuid);
drop table if exists app.egress_rate;
drop function if exists public.billing_catalog(boolean, text);
do $$ declare r record; begin
  for r in select def from backup_m53.functions loop execute r.def; end loop;
end $$;
grant execute on function public.billing_catalog(boolean) to anon, authenticated, service_role;
-- Linhas de monitoramento de egress (só existem a partir da 53) saem antes de restaurar a constraint.
delete from public.usage_ledger where metric = 'egress_bytes_month';
alter table public.usage_ledger drop constraint usage_ledger_metric_check;
do $$ begin execute 'alter table public.usage_ledger add constraint usage_ledger_metric_check ' ||
  (select def from backup_m53.constraints where conname = 'usage_ledger_metric_check'); end $$;
alter table app.infra_settings drop column if exists egress_month_bytes_global, drop column if exists egress_urls_per_minute,
  drop column if exists storage_driver;
update public.billing_plan_versions v set limits = b.limits, note = b.note
  from backup_m53.plan_versions b where b.id = v.id and v.status = 'draft';
delete from supabase_migrations.schema_migrations where name = 'egress_controls';
commit;
