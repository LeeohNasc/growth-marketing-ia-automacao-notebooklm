-- Rollback da migration 50 (provider_imports). Apaga o histórico de execuções do provedor (custos ficam no
-- painel do provedor e em audit_logs). Rode com o app sem a integração (APIFY_ENABLED vazio).
drop function if exists public.provider_import_cancel(uuid);
drop function if exists public.provider_import_finish(uuid, text);
drop function if exists public.provider_import_link(uuid, uuid, text);
drop function if exists public.provider_import_file(uuid, text);
drop function if exists public.provider_import_sync(text, text, numeric, text, text, text, text);
drop function if exists public.provider_import_set_run(uuid, text, text);
drop function if exists public.provider_import_begin(uuid, text, text, text, numeric, text);
drop function if exists app.expire_stale_provider_imports(uuid);
drop function if exists app.provider_spent(uuid);
drop table if exists public.provider_imports;
drop table if exists app.provider_workspace_budgets;
drop table if exists app.provider_settings;
