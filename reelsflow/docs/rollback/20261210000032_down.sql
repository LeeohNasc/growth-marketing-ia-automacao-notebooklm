-- Rollback da migration 32 (V4.1). Remove as duas funções e a chave de idempotência dos lotes.
-- As campanhas criadas em lote continuam existindo como campanhas comuns (planejadas).
begin;
drop function if exists public.swap_job_times(uuid, uuid);
drop function if exists public.create_planned_batch(uuid, uuid, text, text, smallint[], text[], date, date, uuid[], uuid[], text);
drop index if exists public.campaigns_client_request_uq;
alter table public.campaigns drop column if exists client_request_id;
delete from supabase_migrations.schema_migrations where version = '20261210000032';
commit;
