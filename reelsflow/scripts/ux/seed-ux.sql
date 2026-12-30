-- Ambiente LOCAL de UX: dados FICTÍCIOS para revisar a interface. NUNCA rodar na produção.
-- Pré-condição: usuários ux-dono@exemplo.test e ux-vazio@exemplo.test criados pelo Auth local.
do $$
begin
  if exists (select 1 from auth.users where email not like '%@exemplo.test') then
    raise exception 'banco com usuários reais: este seed só roda num Supabase local vazio';
  end if;
end $$;

-- Workspaces: um cheio (para revisar telas com dados) e um vazio (para estados vazios).
insert into public.workspaces (name, slug, created_by)
select n, s, (select id from auth.users where email = e)
from (values ('Estúdio Aurora', 'estudio-aurora', 'ux-dono@exemplo.test'),
             ('Workspace vazio', 'vazio', 'ux-vazio@exemplo.test')) v(n, s, e);
insert into public.workspace_members (workspace_id, user_id, role)
select id, created_by, 'owner' from public.workspaces on conflict do nothing;
insert into public.subscriptions (workspace_id, plan) select id, 'starter' from public.workspaces on conflict (workspace_id) do nothing;
update public.profiles set display_name = 'Marina Costa' where id = (select id from auth.users where email = 'ux-dono@exemplo.test');

-- Contas conectadas (Zernio fictícia, ids aleatórios).
select public.link_zernio_account(w.id, substr(md5(random()::text), 1, 24), substr(md5(random()::text), 1, 24), p::public.social_platform, u, d)
  from public.workspaces w,
       (values ('instagram', 'estudioaurora', 'Estúdio Aurora'), ('tiktok', 'estudio.aurora', 'Estúdio Aurora'), ('youtube', 'EstudioAuroraTV', 'Estúdio Aurora TV')) a(p, u, d)
 where w.slug = 'estudio-aurora';

-- Biblioteca: 10 vídeos prontos (os arquivos e miniaturas são enviados pelo script).
insert into public.media_assets (id, workspace_id, uploaded_by, name, original_filename, storage_path, thumbnail_path, mime_type, size_bytes, sha256, status, duration_ms, width, height, default_caption)
select g.id, w.id, w.created_by, g.n, g.n || '.mp4', w.id || '/' || g.id || '/original.mp4', w.id || '/' || g.id || '/thumb.jpg', 'video/mp4', 2400000 + i * 310000,
       md5(g.n) || md5(g.n || 'x'), 'uploading', (8 + i * 3) * 1000, 1080, 1920,
       case when i % 3 = 0 then 'Bastidores da semana no estúdio ✨' end
  from public.workspaces w,
       generate_series(1, 10) i,
       lateral (select gen_random_uuid() as id, (array['Bastidores do ensaio', 'Tutorial de iluminação', 'Antes e depois — retrato', 'Dica rápida: enquadramento', 'Making of campanha verão',
                             'Review da lente 35mm', 'Tour pelo estúdio', 'Erro comum em retratos', 'Paleta de cores do mês', 'Perguntas da comunidade'])[i] as n) g(id, n)
 where w.slug = 'estudio-aurora';
update public.media_assets set status = 'uploaded';
update public.media_assets set status = 'processing';
update public.media_assets set status = 'ready';

-- Campanha ativa com as 3 contas.
insert into public.campaigns (workspace_id, created_by, name, status, timezone, weekdays, times, start_date, caption, hashtags, activated_at)
select id, created_by, 'Série Bastidores · dezembro', 'active', 'America/Sao_Paulo', '{1,3,5}', '{09:00,18:30}', current_date - 14, 'Novo vídeo da série Bastidores 🎬', '{fotografia,bastidores}', now() - interval '14 days'
  from public.workspaces where slug = 'estudio-aurora';
insert into public.campaigns (workspace_id, created_by, name, status, timezone, weekdays, times, start_date)
select id, created_by, 'Dicas de sexta', 'draft', 'America/Sao_Paulo', '{5}', '{12:00}', current_date + 3 from public.workspaces where slug = 'estudio-aurora';

-- Fila: publicações em todos os estados, espalhadas de -12 a +18 dias.
insert into public.publication_jobs (workspace_id, campaign_id, social_account_id, media_asset_id, local_date, local_time, timezone, scheduled_at, status, attempt_count, last_error_message, published_at, next_attempt_at)
select w.id, c.id, a.id, m.id, (ts at time zone 'America/Sao_Paulo')::date, (ts at time zone 'America/Sao_Paulo')::time, 'America/Sao_Paulo', ts, st,
       case when st in ('failed_permanent', 'failed_retryable') then 3 else 0 end,
       case st when 'failed_permanent' then 'A rede recusou o vídeo: duração acima do limite da conta.' when 'failed_retryable' then 'Tempo esgotado ao enviar o vídeo. Nova tentativa agendada.' end,
       case when st = 'published' then ts + interval '40 seconds' end, ts
  from public.workspaces w
  join public.campaigns c on c.workspace_id = w.id and c.status = 'active'
  cross join lateral generate_series(0, 23) k
  join lateral (select id from public.social_accounts where workspace_id = w.id order by platform offset (k % 3) limit 1) a on true
  join lateral (select id from public.media_assets where workspace_id = w.id order by name offset (k % 10) limit 1) m on true
  cross join lateral (select date_trunc('day', now()) + ((k - 10) * interval '1 day' + case when k % 2 = 0 then interval '12 hours' else interval '21 hours 30 minutes' end) as ts) t
  cross join lateral (select case
      when t.ts < now() - interval '1 day' then (case when k = 3 then 'failed_permanent' when k = 7 then 'needs_review' else 'published' end)
      when t.ts < now() then (case when k % 2 = 0 then 'published' else 'failed_retryable' end)
      when k = 11 then 'queued' when k = 12 then 'publishing'
      else 'scheduled' end::public.job_status as st) s
 where w.slug = 'estudio-aurora';

insert into public.external_publications (job_id, workspace_id, social_account_id, platform, external_id, permalink, published_at, source)
select j.id, j.workspace_id, j.social_account_id, a.platform, 'EXT' || substr(md5(j.id::text), 1, 10), 'https://example.com/p/' || substr(md5(j.id::text), 1, 10), j.published_at, 'api'
  from public.publication_jobs j join public.social_accounts a on a.id = j.social_account_id where j.status = 'published';

-- Métricas (como o worker gravaria a partir da Zernio) para os vídeos publicados.
insert into public.social_posts (workspace_id, social_account_id, platform, platform_post_id, permalink, published_at, origin, external_publication_id, media_asset_id,
                                 provider_sync_status, provider_synced_at, views, reach, likes, comments, shares, saves, metrics_updated_at)
select j.workspace_id, j.social_account_id, a.platform, e.external_id, e.permalink, j.published_at, 'reelsflow', e.id, j.media_asset_id, 'synced', now() - interval '2 hours',
       v, (v * 0.78)::bigint, (v * 0.064)::bigint, (v * 0.004)::bigint, (v * 0.011)::bigint, (v * 0.006)::bigint, now()
  from public.publication_jobs j
  join public.external_publications e on e.job_id = j.id
  join public.social_accounts a on a.id = j.social_account_id
  cross join lateral (select (1800 + (abs(hashtext(j.id::text)) % 22000))::bigint as v) x;
insert into public.social_post_metrics_daily (social_post_id, workspace_id, day, views, reach, likes, comments, shares, saves)
select sp.id, sp.workspace_id, d::date, (sp.views * f)::bigint, (sp.reach * f)::bigint, (sp.likes * f)::bigint, (sp.comments * f)::bigint, (sp.shares * f)::bigint, (sp.saves * f)::bigint
  from public.social_posts sp
 cross join lateral generate_series(sp.published_at::date, current_date, interval '1 day') d
 cross join lateral (select (extract(epoch from (d - sp.published_at::date::timestamp)) / 86400 + 1) / (current_date - sp.published_at::date + 1)::numeric as f) k;
insert into public.metrics_sync_state (social_account_id, workspace_id, status, last_run_at, last_success_at, next_run_at, posts_seen)
select a.id, a.workspace_id, 'ok', now() - interval '2 hours', now() - interval '2 hours', now() + interval '4 hours', 0 from public.social_accounts a;

-- Tela Dividida de exemplo com as DUAS fontes definidas (dados sintéticos; permite validar as miniaturas reais).
insert into public.split_projects (workspace_id, created_by, title, top_media_id, bottom_media_id)
select w.id, w.created_by, 'Tela dividida de exemplo',
       (select id from public.media_assets where workspace_id = w.id and name = 'Bastidores do ensaio'),
       (select id from public.media_assets where workspace_id = w.id and name = 'Tutorial de iluminação')
  from public.workspaces w
 where w.slug = 'estudio-aurora'
   and not exists (select 1 from public.split_projects s where s.workspace_id = w.id and s.title = 'Tela dividida de exemplo');

-- Transcrição salva sintética de UM vídeo (o outro fica sem): valida o botão "Usar transcrição salva" nos dois estados.
insert into public.studio_transcripts (workspace_id, media_id, media_sha256, language, model, engine_version, duration_ms, segments, created_by)
select m.workspace_id, m.id, m.sha256, 'pt', 'seed-ux', 1, m.duration_ms,
       '[{"s":0,"e":2.5,"t":"Bem-vindos aos bastidores do ensaio."},{"s":2.6,"e":5.5,"t":"Hoje mostramos a luz principal."},{"s":5.6,"e":10,"t":"E o resultado final no fim."}]'::jsonb,
       m.uploaded_by
  from public.media_assets m join public.workspaces w on w.id = m.workspace_id
 where w.slug = 'estudio-aurora' and m.name = 'Bastidores do ensaio'
on conflict do nothing;
