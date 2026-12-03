-- Diagnóstico SOMENTE LEITURA para rodar na produção antes e depois de cada gate de banco.
-- Nenhuma escrita. Saída: chave | valor.
select 'migrations_registradas' k, count(*)::text v from supabase_migrations.schema_migrations
union all select 'ultima_migration', max(version) from supabase_migrations.schema_migrations
union all select 'workspaces', count(*)::text from public.workspaces
union all select 'subscriptions_por_plano', coalesce(string_agg(plan || '=' || n, ','), '-') from (select plan, count(*) n from public.subscriptions group by plan) x
union all select 'limits_manuais', count(*)::text from public.subscriptions where limits <> '{}'::jsonb
union all select 'jobs_por_status', coalesce(string_agg(status || '=' || n, ','), '-') from (select status::text, count(*) n from public.publication_jobs group by 1) x
union all select 'contas_por_status', coalesce(string_agg(status || '=' || n, ','), '-') from (select status, count(*) n from public.social_accounts where platform <> 'mock' group by 1) x
union all select 'tabelas_public_sem_rls', coalesce(string_agg(c.relname, ','), '-') from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
union all select 'existe_billing_plans', (to_regclass('public.billing_plans') is not null)::text
union all select 'existe_usage_ledger', (to_regclass('public.usage_ledger') is not null)::text
union all select 'existe_auth_rate_limits', (to_regclass('public.auth_rate_limits') is not null)::text
union all select 'ledger_reservas_ativas', case when to_regclass('public.usage_ledger') is null then '-' else (xpath('/row/c/text()', query_to_xml('select count(*) c from public.usage_ledger where state = ''reserved''', false, true, '')))[1]::text end
union all select 'heartbeat_worker', coalesce((select max(last_seen_at)::text from public.worker_heartbeats), '-')
union all select 'cron_ultimos_15min', (select count(*) filter (where status = 'succeeded') || '/' || count(*) from cron.job_run_details where start_time > now() - interval '15 minutes')
order by 1;
