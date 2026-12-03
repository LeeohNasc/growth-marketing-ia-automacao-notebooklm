-- Inventário do schema (SOMENTE LEITURA): hash por categoria de objeto dos schemas public, app e storage (policies).
-- Rodar igual na produção e num banco isolado para comparar. Saída: categoria | quantidade | md5.
-- Normaliza só o cosmético: comentários/espaços no corpo das funções, o prefixo `extensions.` nos índices, a ACL padrão
-- de função (nula = explícita equivalente) e os parênteses de constraints (o Postgres os reescreve ao recriar).
with
cols as (select table_schema || '.' || table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '') o
           from information_schema.columns where table_schema in ('public', 'app')),
fns as (select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')=' ||
               md5(regexp_replace(regexp_replace(pg_get_functiondef(p.oid), '--[^\n]*', '', 'g'), '\s+', '', 'g')) || ':' || array_to_string(array(select x::text from unnest(coalesce(p.proacl, acldefault('f', p.proowner))) x order by 1), ',') o
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app') and p.prokind = 'f'),
trg as (select c.relname || '.' || t.tgname || '=' || pg_get_triggerdef(t.oid) o
          from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
         where n.nspname in ('public', 'app') and not t.tgisinternal),
idx as (select indexname || '=' || replace(indexdef, 'extensions.', '') o from pg_indexes where schemaname in ('public', 'app')),
pol as (select schemaname || '.' || tablename || '.' || policyname || ':' || cmd || ':' || array_to_string(roles, ',') || ':' ||
               coalesce(qual, '') || ':' || coalesce(with_check, '') o from pg_policies where schemaname in ('public', 'storage')
           and tablename not like 'iceberg%' and tablename not like 's3_%' and tablename not in ('buckets_analytics', 'prefixes', 'migrations', 'buckets_vectors', 'vector_indexes')),
rls as (select c.relname || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity o from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relkind = 'r'),
tgr as (select table_schema || '.' || table_name || ':' || grantee || ':' || privilege_type o from information_schema.role_table_grants
         where table_schema = 'public' and grantee in ('anon', 'authenticated', 'service_role')),
cgr as (select table_name || '.' || column_name || ':' || grantee || ':' || privilege_type o from information_schema.column_privileges
         where table_schema = 'public' and grantee in ('anon', 'authenticated')),
con as (select conrelid::regclass::text || '.' || conname || '=' || regexp_replace(pg_get_constraintdef(oid), '[()]', '', 'g') o from pg_constraint
         where connamespace in ('public'::regnamespace, 'app'::regnamespace)),
typ as (select t.typname || '=' || string_agg(e.enumlabel, ',' order by e.enumsortorder) o from pg_type t join pg_enum e on e.enumtypid = t.oid
         join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'public' group by t.typname)
select 'colunas' k, count(*), md5(string_agg(o, '|' order by o)) from cols
union all select 'funcoes', count(*), md5(string_agg(o, '|' order by o)) from fns
union all select 'triggers', count(*), md5(string_agg(o, '|' order by o)) from trg
union all select 'indices', count(*), md5(string_agg(o, '|' order by o)) from idx
union all select 'policies', count(*), md5(string_agg(o, '|' order by o)) from pol
union all select 'rls', count(*), md5(string_agg(o, '|' order by o)) from rls
union all select 'grants_tabela', count(*), md5(string_agg(o, '|' order by o)) from tgr
union all select 'grants_coluna', count(*), md5(string_agg(o, '|' order by o)) from cgr
union all select 'constraints', count(*), md5(string_agg(o, '|' order by o)) from con
union all select 'enums', count(*), md5(string_agg(o, '|' order by o)) from typ
order by 1;
