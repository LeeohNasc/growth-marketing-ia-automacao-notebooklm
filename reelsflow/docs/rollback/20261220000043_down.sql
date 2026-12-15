-- Rollback da migration 43 (transcrição). Remove SÓ o que a 43 criou; nada de tabelas anteriores é alterado além da
-- coluna opcional transcribe_daily_seconds_cap. PERDA DE DADOS: transcrições em cache e o histórico de pedidos de
-- transcrição (custo/consumo). Legendas já editadas nos projetos (studio_projects.config) não são afetadas.
begin;
drop trigger if exists media_trash_drop_transcripts on public.media_assets;
drop function if exists app.media_trash_drop_transcripts();
drop function if exists public.transcribe_begin(uuid, uuid, text, numeric);
drop function if exists public.transcribe_finish(uuid, uuid, text, text, jsonb, int, int, text);
drop function if exists public.transcribe_usage(uuid);
drop table if exists public.studio_transcripts;
drop table if exists public.transcribe_jobs;
drop table if exists public.transcribe_settings;
alter table public.ai_workspace_settings drop column if exists transcribe_daily_seconds_cap;
commit;
