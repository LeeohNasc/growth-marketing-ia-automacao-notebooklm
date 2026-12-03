-- Gera (SOMENTE LEITURA) o SQL que restaura PERMISSÕES e POLICIES DO STORAGE exatamente como na origem.
-- Motivo: `supabase db dump` não emite os REVOKE; ao restaurar, os privilégios padrão do projeto novo dariam acesso
-- amplo a anon/authenticated; e as policies de storage.objects (schema gerenciado) ficam de fora.
-- Uso: psql "<origem>" -XAt -f exportar-acl.sql > acl.sql   (sem dados; só DDL de permissões)
\pset footer off
select '-- permissões e policies exportadas em ' || now()::text;
select 'begin;';
-- 1) zera os privilégios dos papéis de API em tabelas, sequências e funções de public/app
select format('revoke all on all tables in schema %I from anon, authenticated, service_role;', s) from unnest(array['public', 'app']) s;
select format('revoke all on all sequences in schema %I from anon, authenticated, service_role;', s) from unnest(array['public', 'app']) s;
select format('revoke all on all functions in schema %I from public, anon, authenticated, service_role;', s) from unnest(array['public', 'app']) s;
-- 2) privilégios de tabela/sequência
select format('grant %s on %s %s to %I;', a.privilege_type, case c.relkind when 'S' then 'sequence' else 'table' end, c.oid::regclass, r.rolname)
  from pg_class c join pg_namespace n on n.oid = c.relnamespace, aclexplode(c.relacl) a join pg_roles r on r.oid = a.grantee
 where n.nspname in ('public', 'app') and c.relkind in ('r', 'v', 'm', 'S', 'p') and r.rolname in ('anon', 'authenticated', 'service_role')
 order by 1;
-- 3) privilégios de coluna (os de verdade, de pg_attribute.attacl)
select format('grant %s (%I) on table %s to %I;', a.privilege_type, att.attname, c.oid::regclass, r.rolname)
  from pg_attribute att join pg_class c on c.oid = att.attrelid join pg_namespace n on n.oid = c.relnamespace,
       aclexplode(att.attacl) a join pg_roles r on r.oid = a.grantee
 where n.nspname in ('public', 'app') and att.attacl is not null and r.rolname in ('anon', 'authenticated', 'service_role')
 order by 1;
-- 4) EXECUTE em funções (inclusive PUBLIC, quando existir)
select format('grant execute on function %s to %s;', p.oid::regprocedure, case when a.grantee = 0 then 'public' else quote_ident(r.rolname) end)
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
  left join pg_roles r on r.oid = a.grantee
 where n.nspname in ('public', 'app') and a.privilege_type = 'EXECUTE' and (a.grantee = 0 or r.rolname in ('anon', 'authenticated', 'service_role'))
 order by 1;
-- 5) policies de storage.objects / storage.buckets
select format('drop policy if exists %I on %I.%I;', policyname, schemaname, tablename) from pg_policies where schemaname = 'storage' order by 1;
select format('create policy %I on %I.%I as %s for %s to %s%s%s;', policyname, schemaname, tablename, permissive, cmd,
              array_to_string(array(select quote_ident(x) from unnest(roles) x), ', '),
              case when qual is not null then ' using (' || qual || ')' else '' end,
              case when with_check is not null then ' with check (' || with_check || ')' else '' end)
  from pg_policies where schemaname = 'storage' order by 1;
select 'commit;';
