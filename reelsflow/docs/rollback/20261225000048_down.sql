-- Reversão da migration 48 (Smart Import). Remove só os objetos criados por ela; vídeos já importados
-- continuam na Biblioteca (são media_assets comuns). Os registros de importação são descartados.
begin;
drop function if exists public.cancel_media_import(uuid);
drop function if exists public.report_media_import(uuid, text, bigint, bigint, text, numeric, uuid, boolean, text);
drop function if exists public.begin_media_import(uuid, text, text);
drop function if exists app.expire_stale_media_imports(uuid);
drop table if exists public.media_imports;
commit;
