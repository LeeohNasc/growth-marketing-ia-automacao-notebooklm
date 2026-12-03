-- Impressão digital dos DADOS (somente leitura). Saída: tabela | linhas | md5 (independente da ordem).
-- Não expõe nenhum dado: só contagens e hashes. Rodar na produção logo após o dump e no banco restaurado.
-- Tabelas marcadas "(volátil)" mudam sozinhas a cada minuto (worker/cron); diferença nelas não invalida o backup.
with t(nome, vol) as (
  select c.oid::regclass::text, c.relname in ('worker_heartbeats', 'ops_alerts', 'storage_gc', 'automation_runs')
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.relkind = 'r' and (n.nspname = 'public' or (n.nspname, c.relname) in (('auth', 'users'), ('auth', 'identities'), ('storage', 'objects'), ('storage', 'buckets'), ('supabase_migrations', 'schema_migrations')))
)
select nome || case when vol then ' (volátil)' else '' end as tabela,
       (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %s', nome), false, true, '')))[1]::text as linhas,
       (xpath('/row/h/text()', query_to_xml(format('select coalesce(md5(string_agg(md5(x::text), '''' order by md5(x::text))), ''-'') as h from %s x', nome), false, true, '')))[1]::text as md5
  from t order by 1;
