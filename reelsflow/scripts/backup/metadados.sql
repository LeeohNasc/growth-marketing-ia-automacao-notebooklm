-- Metadados fora das tabelas (somente leitura; sem segredos: só nomes, versões e md5 dos comandos do cron).
-- auth_mig/storage_mig precisam ser iguais na origem e no ambiente de restauração (compatibilidade do data.sql).
-- cron e vault NÃO entram no dump: são recriados pelas migrations 7 e 15 (ver docs/GATES_B_A_G.md §1).
select 'auth_mig', coalesce((select max(version) from auth.schema_migrations), '-') || ' (' || (select count(*) from auth.schema_migrations) || ')';
select 'storage_mig', coalesce((select max(id)::text from storage.migrations), '-') || ' (' || (select count(*) from storage.migrations) || ')';
select 'postgres', current_setting('server_version_num')::int / 10000;
select 'extensao', extname || ' ' || extversion from pg_extension order by 1, 2;
select 'cron (não incluso no dump)', jobname || ' ' || schedule || ' ativo=' || active || ' md5=' || md5(command)
  from cron.job where to_regclass('cron.job') is not null order by 2;
select 'vault (só nomes; não incluso no dump)', name from vault.secrets where to_regclass('vault.secrets') is not null order by 2;
