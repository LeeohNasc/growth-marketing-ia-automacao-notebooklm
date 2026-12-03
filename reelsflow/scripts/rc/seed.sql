-- Dados SINTÉTICOS no schema de produção (migrations 1–17). Nada real.
-- 200 usuários, 60 workspaces (starter/pro/agency), membros, convites, mídias, contas, jobs em todos os estados.
insert into auth.users (id, email, email_confirmed_at)
select gen_random_uuid(), 'sint' || g || '@exemplo.test', now() from generate_series(1, 200) g;

do $$
declare u record; ws uuid; i int := 0; plans text[] := array['starter','starter','starter','pro','agency'];
begin
  for u in select id from auth.users where email like 'sint%@exemplo.test' order by email limit 60 loop
    i := i + 1;
    insert into public.workspaces (name, slug, created_by) values ('Sintético ' || i, 'sint-' || i, u.id) returning id into ws;
    insert into public.workspace_members (workspace_id, user_id, role) values (ws, u.id, 'owner') on conflict do nothing;
    insert into public.subscriptions (workspace_id, plan) values (ws, plans[1 + i % 5]) on conflict (workspace_id) do update set plan = excluded.plan;
  end loop;
end $$;
-- membros extras (respeitando o tamanho de cada plano: só nos agency)
insert into public.workspace_members (workspace_id, user_id, role)
select w.id, u.id, 'editor' from public.workspaces w join public.subscriptions s on s.workspace_id = w.id and s.plan = 'agency'
cross join lateral (select id from auth.users where email like 'sint%' order by md5(w.id::text || id::text) limit 3) u
on conflict do nothing;
-- contas reais (1 por rede no starter, várias no agency) e simuladas
insert into public.social_accounts (workspace_id, platform, external_account_id, display_name, status)
select w.id, p::public.social_platform, 'ext-' || w.slug || '-' || p || '-' || n, '@' || w.slug || n, 'active'
from public.workspaces w join public.subscriptions s on s.workspace_id = w.id
cross join unnest(array['instagram','facebook','tiktok','youtube']) p
cross join generate_series(1, 2) n
where w.slug like 'sint-%' and (n = 1 or s.plan in ('agency', 'pro'));
-- mídias (status uploaded/ready)
insert into public.media_assets (workspace_id, uploaded_by, name, original_filename, storage_path, mime_type, size_bytes, sha256, status)
select w.id, w.created_by, 'v' || g, 'v' || g || '.mp4', w.id::text || '/' || g || '/original.mp4', 'video/mp4', 1000000 + g, md5(w.id::text || g) || md5(g::text), 'uploaded'
from public.workspaces w cross join generate_series(1, 40) g where w.slug like 'sint-%';
-- jobs: 50 por workspace, espalhados em vários estados finais e intermediários
insert into public.publication_jobs (workspace_id, social_account_id, media_asset_id, local_date, local_time, timezone, scheduled_at, status, attempt_count, published_at)
select a.workspace_id, a.id, m.id, (current_date + (g % 60) - 30), '10:00', 'America/Sao_Paulo',
       (current_date + (g % 60) - 30) + time '13:00',
       (array['draft','scheduled','scheduled','published','published','failed_permanent','cancelled','needs_review'])[1 + g % 8]::public.job_status,
       g % 3, case when g % 8 in (3, 4) then now() - interval '1 day' end
from (select distinct on (workspace_id) * from public.social_accounts where external_account_id like 'ext-sint-%' order by workspace_id, id) a
join lateral (select id from public.media_assets where workspace_id = a.workspace_id limit 1) m on true
cross join generate_series(1, 50) g;
