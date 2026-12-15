-- Rollback da migration 43 (transcrição). Remove SÓ o que a 43 criou; nada de tabelas anteriores é alterado além da
-- coluna opcional transcribe_daily_seconds_cap. PERDA DE DADOS: transcrições em cache e o histórico de pedidos de
-- transcrição (custo/consumo). Legendas já editadas nos projetos (studio_projects.config) não são afetadas.
-- CONTADOR ACUMULADO: este rollback apaga transcribe_settings, inclusive total_seconds_used. Reaplicar a 43 recria o
-- contador em 0 — o teto de 600 s voltaria a valer do zero. ANTES de rodar, anote o valor impresso abaixo e, se a 43 for
-- reaplicada, restaure-o (update public.transcribe_settings set total_seconds_used = <valor> where id = 1).
-- ORDEM: com a migration 44 aplicada, rode docs/rollback/20261221000044_down.sql primeiro (a guarda abaixo impede o contrário).
begin;
do $$
begin
  if to_regclass('app.server_keys') is not null then
    raise exception 'rode o rollback da migration 44 antes do da 43';
  end if;
  raise notice 'transcribe_settings antes do rollback: %',
    (select jsonb_build_object('total_seconds_used', total_seconds_used, 'total_seconds_cap', total_seconds_cap, 'enabled', enabled)
       from public.transcribe_settings where id = 1);
end $$;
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
