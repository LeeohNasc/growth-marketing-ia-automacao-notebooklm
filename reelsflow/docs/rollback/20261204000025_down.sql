-- ROLLBACK da migration 20261204000025 (Split: projetos de tela dividida).
--
-- ATENÇÃO: apaga os PROJETOS do Split (tabela split_projects: título e configuração). Faça backup antes
-- (scripts/backup/backup-restore-verify.sh). Não apaga mídia: os vídeos de origem e os exportados continuam na
-- Biblioteca; só perdem o vínculo source_split_id.
-- Ordem: reverta antes as migrations posteriores (34 → 26), depois esta.
-- Rode numa transação única:  psql "$DB_URL" --single-transaction -v ON_ERROR_STOP=1 -f <este arquivo>
-- e remova a linha da versão em supabase_migrations.schema_migrations, se o CLI a registrou.

drop trigger if exists media_assets_sync_split on public.media_assets;
drop function if exists app.sync_split_render_from_media();

drop function if exists public.delete_split_project(uuid);
drop function if exists public.duplicate_split_project(uuid);
drop function if exists public.attach_split_render(uuid, uuid);
drop function if exists public.set_split_render_state(uuid, text, text);

alter table public.media_assets drop column if exists source_split_id;

drop table if exists public.split_projects;  -- leva índice, gatilhos, políticas e grants
drop function if exists app.guard_split_project();
