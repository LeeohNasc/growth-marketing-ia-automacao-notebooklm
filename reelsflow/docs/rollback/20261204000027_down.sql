-- ROLLBACK da migration 20261204000027 (Studio, editor de vários clipes).
--
-- ATENÇÃO: apaga os PROJETOS do Studio (tabela studio_projects: título e configuração da edição).
-- Faça backup antes (scripts/backup/backup-restore-verify.sh). Não apaga nenhuma mídia: os vídeos de
-- origem e os vídeos exportados continuam na Biblioteca; só perdem o vínculo source_studio_id.
-- Os registros de auditoria 'studio.*' ficam (histórico).
-- Rode numa transação única:  psql "$DB_URL" --single-transaction -v ON_ERROR_STOP=1 -f <este arquivo>
-- e remova a linha da versão em supabase_migrations.schema_migrations, se o CLI a registrou.

drop trigger if exists media_assets_sync_studio on public.media_assets;
drop function if exists app.sync_studio_render_from_media();

drop function if exists public.delete_studio_project(uuid);
drop function if exists public.duplicate_studio_project(uuid);
drop function if exists public.attach_studio_render(uuid, uuid);
drop function if exists public.set_studio_render_state(uuid, text, text);

alter table public.media_assets drop column if exists source_studio_id;

drop table if exists public.studio_projects;  -- leva índice, gatilhos, políticas e grants
drop function if exists app.guard_studio_project();
drop function if exists app.studio_config_media_ids(jsonb);
