-- Fotografia de integridade (comparada antes × depois). Saída: chave|valor.
select 'count:' || t, (xpath('/row/c/text()', query_to_xml('select count(*) c from public.' || t, false, true, '')))[1]::text
  from unnest(array['workspaces','workspace_members','subscriptions','social_accounts','media_assets','publication_jobs','workspace_invitations','audit_logs']) t
union all
select 'md5:subscriptions', md5(string_agg(workspace_id || plan || status || limits::text, ',' order by workspace_id)) from public.subscriptions
union all
select 'md5:jobs', md5(string_agg(id || status::text || coalesce(published_at::text, ''), ',' order by id)) from public.publication_jobs
union all
select 'md5:accounts', md5(string_agg(id || status || platform::text, ',' order by id)) from public.social_accounts
union all
select 'md5:limits_efetivos', md5(string_agg(w.id || (app.workspace_limits(w.id) - 'social_accounts')::text, ',' order by w.id)) from public.workspaces w
union all
select 'rls:tabelas_public_sem_rls', coalesce(string_agg(c.relname, ','), '-') from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
order by 1;
