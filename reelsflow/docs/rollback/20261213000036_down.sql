-- Rollback da migration 36: remove a infraestrutura de IA (cotas, orçamento e registro de uso). APAGA o histórico de uso.
drop function public.ai_posting_stats(uuid, text);
drop function public.ai_usage_summary(uuid);
drop function public.ai_finish(uuid, text, text, text, int, int, bigint, int, text);
drop function public.ai_begin(uuid, text, text, bigint);
drop function app.ai_month_start(timestamptz);
drop function app.ai_day_start(timestamptz);
drop table public.ai_requests;
drop table public.ai_workspace_settings;
drop table public.ai_settings;
