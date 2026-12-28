-- Carga de publicação (banco efêmero): :n clientes, cada um com 1 conta Instagram via Zernio (perfil próprio) e :per publicações vencidas.
set session_replication_role = replica;
begin;
insert into auth.users (id, email) select md5('u'||i)::uuid, 'c'||i||'@load.test' from generate_series(1, :n) i;
insert into public.workspaces (id, name, slug) select md5('w'||i)::uuid, 'Cliente '||i, 'load-'||i from generate_series(1, :n) i;
select count(public.link_zernio_account(md5('w'||i)::uuid, substr(md5('acc'||i),1,24), substr(md5('prof'||i),1,24), 'instagram', 'conta'||i, 'Conta '||i)) from generate_series(1, :n) i;
update public.social_accounts set min_spacing_minutes = 0;
insert into public.media_assets (id, workspace_id, name, original_filename, storage_path, mime_type, size_bytes, sha256, status, duration_ms)
select md5('m'||i)::uuid, md5('w'||i)::uuid, 'v', 'v.mp4', md5('w'||i)::uuid||'/'||md5('m'||i)::uuid||'/original.mp4', 'video/mp4', 10485760, md5('s'||i)||md5('t'||i), 'ready', 15000
from generate_series(1, :n) i;
insert into public.publication_jobs (workspace_id, social_account_id, media_asset_id, local_date, local_time, timezone, scheduled_at, next_attempt_at, status, caption_override)
select a.workspace_id, a.id, md5('m'||i)::uuid, current_date, '18:00', 'America/Sao_Paulo', now() - interval '1 minute' + (k||' seconds')::interval * 0, now() - interval '1 minute', 'queued', 'Post sintético '||k
from generate_series(1, :n) i join public.social_accounts a on a.workspace_id = md5('w'||i)::uuid, generate_series(1, :per) k;
commit;
set session_replication_role = origin;
