-- Zellon · ROLLBACK da migration 73 (Creative Productivity V5.0). Reverta o APP antes (promover o deploy anterior):
-- o app da V5.0 lê search_text/tag_ids e as tabelas abaixo.
-- PERDA DE DADOS: apaga os kits de marca e as tags criados depois da 73. Projetos do Studio NÃO são afetados
-- (o estilo aplicado é copiado para o projeto). Faça o inventário antes:
--   select workspace_id, count(*) from public.brand_kits group by 1;
--   select workspace_id, count(*) from public.media_tags group by 1;
begin;
drop trigger if exists media_tags_sync_rename on public.media_tags;
drop trigger if exists media_tag_items_sync on public.media_tag_items;
drop table if exists public.media_tag_items;
drop table if exists public.media_tags;
drop table if exists public.brand_kits;
drop index if exists public.media_search_trgm_idx;
drop index if exists public.media_tag_ids_idx;
alter table public.media_assets drop column if exists search_text;
alter table public.media_assets drop column if exists tag_names;
alter table public.media_assets drop column if exists tag_ids;
drop function if exists app.sync_media_tag_rename();
drop function if exists app.sync_media_tag_items();
drop function if exists app.refresh_media_tags(uuid);
drop function if exists app.guard_media_tag_item();
drop function if exists app.guard_media_tag();
drop function if exists app.guard_brand_kit();
drop function if exists app.fold_text(text);
commit;
