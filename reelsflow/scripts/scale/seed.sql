-- uso: psql -v from=1 -v to=100 -f seed.sql   (clientes sintéticos do intervalo; só no banco efêmero 'scale')
set session_replication_role = replica;
begin;
insert into auth.users (id, email, email_confirmed_at)
select md5('u'||i)::uuid, 'c'||i||'@scale.test', now() from generate_series(:from, :to) i;
insert into public.workspaces (id, name, slug)
select md5('w'||i)::uuid, 'Cliente '||i, 'cliente-'||i from generate_series(:from, :to) i;
insert into public.workspace_members (workspace_id, user_id, role)
select md5('w'||i)::uuid, md5('u'||i)::uuid, 'owner' from generate_series(:from, :to) i;
insert into public.social_accounts (id, workspace_id, platform, external_account_id, display_name, status)
select md5('a'||i||p)::uuid, md5('w'||i)::uuid, p::public.social_platform, 'ext'||i||p, 'Conta '||i, 'active'
from generate_series(:from, :to) i, unnest(array['instagram','tiktok']) p;
insert into public.media_assets (id, workspace_id, name, original_filename, storage_path, mime_type, size_bytes, sha256, status, created_at)
select md5('m'||i||'-'||k)::uuid, md5('w'||i)::uuid, 'video '||k, 'v'||k||'.mp4', md5('w'||i)||'/v'||k||'.mp4', 'video/mp4',
       (20+k)*1024*1024, md5('s'||i||k)||md5('t'||i||k), 'ready', now() - (k||' days')::interval
from generate_series(:from, :to) i, generate_series(1,20) k;
insert into public.publication_jobs (workspace_id, social_account_id, media_asset_id, local_date, local_time, timezone, scheduled_at, next_attempt_at, status, published_at)
select md5('w'||i)::uuid, md5('a'||i||(case when k%2=0 then 'instagram' else 'tiktok' end))::uuid, md5('m'||i||'-'||(1+k%20))::uuid,
       (t)::date, (t)::time, 'America/Sao_Paulo', t, t,
       (case when k<=20 then 'published' when k<=28 then 'scheduled' else 'queued' end)::public.job_status,
       case when k<=20 then t end
from generate_series(:from, :to) i, generate_series(1,30) k,
     lateral (select case when k<=20 then now() - (k||' days')::interval when k<=28 then now() + (k||' days')::interval
                          else now() - interval '1 minute' end as t) x;
insert into public.media_jobs (workspace_id, media_asset_id, kind, status, run_after)
select md5('w'||i)::uuid, md5('m'||i||'-'||k)::uuid, 'probe', 'succeeded', now() - interval '1 day'
from generate_series(:from, :to) i, generate_series(1,3) k;
set session_replication_role = origin;
commit;
