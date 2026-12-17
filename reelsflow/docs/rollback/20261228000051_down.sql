-- Rollback da migration 51 (tetos de armazenamento da infraestrutura). Não apaga mídias nem altera planos.
drop function if exists public.storage_capacity(uuid);
drop trigger if exists media_assets_enforce_limits_infra on public.media_assets;
drop function if exists app.enforce_infra_storage();
drop function if exists app.workspace_media_bytes(uuid);
drop function if exists app.media_bucket_bytes();
drop table if exists app.infra_settings;
