-- Homologação LOCAL de Resultados: métricas FICTÍCIAS num Supabase local isolado. NUNCA rodar na produção.
-- Pré-condição: workspaces homolog-a e homolog-b já existem (criados pelo script).
do $$
begin
  if exists (select 1 from auth.users where email not like '%@exemplo.test') then
    raise exception 'banco com usuários reais: este seed só roda num Supabase local vazio';
  end if;
end $$;

-- Contas Zernio fictícias (ids aleatórios) vinculadas pelo mesmo caminho do operador.
select public.link_zernio_account(w.id, substr(md5(random()::text), 1, 24), substr(md5(random()::text), 1, 24),
                                  'instagram', u.username, u.display_name)
  from public.workspaces w
  join (values ('homolog-a', 'conta_teste_a', 'Conta de teste A'), ('homolog-b', 'conta_teste_b', 'Conta de teste B')) u(slug, username, display_name)
    on u.slug = w.slug;

-- Posts: A tem 3 (1, 3 e 10 dias atrás), B tem 1. Métricas acumuladas como a Zernio entregaria; comentários
-- ausentes num post (NULL = "Indisponível", nunca zero).
insert into public.social_posts (workspace_id, social_account_id, platform, platform_post_id, permalink, published_at, origin,
                                 provider_sync_status, provider_synced_at, views, reach, likes, comments, shares, saves, metrics_updated_at)
select a.workspace_id, a.id, 'instagram', p.pid, 'https://www.instagram.com/reel/' || p.pid || '/', now() - (p.age || ' days')::interval,
       'external', 'synced', now() - interval '1 hour', p.views, p.reach, p.likes, p.comments, p.shares, p.saves, now()
  from public.social_accounts a
  join public.workspaces w on w.id = a.workspace_id
  join (values ('homolog-a', 'HOMOLOGA1', 1, 5200, 4100, 310, 22, 40, 18),
               ('homolog-a', 'HOMOLOGA2', 3, 12800, 9900, 905, null, 120, 64),
               ('homolog-a', 'HOMOLOGA3', 10, 2100, 1800, 95, 7, 5, 2),
               ('homolog-b', 'HOMOLOGB1', 2, 999999, 888888, 77777, 6666, 555, 44)) p(slug, pid, age, views, reach, likes, comments, shares, saves)
    on p.slug = w.slug
 where a.provider = 'zernio';

-- Fotos diárias: crescimento linear do dia da publicação até hoje (só existe histórico a partir da 1ª sincronização).
insert into public.social_post_metrics_daily (social_post_id, workspace_id, day, views, reach, likes, comments, shares, saves)
select sp.id, sp.workspace_id, d::date,
       (sp.views * f)::bigint, (sp.reach * f)::bigint, (sp.likes * f)::bigint,
       case when sp.comments is null then null else (sp.comments * f)::bigint end,
       (sp.shares * f)::bigint, (sp.saves * f)::bigint
  from public.social_posts sp
 cross join lateral generate_series(sp.published_at::date, current_date, interval '1 day') d
 cross join lateral (select (extract(epoch from (d - sp.published_at::date::timestamp)) / 86400 + 1)
                            / (current_date - sp.published_at::date + 1)::numeric as f) k;

insert into public.metrics_sync_state (social_account_id, workspace_id, status, last_run_at, last_success_at, next_run_at, posts_seen)
select a.id, a.workspace_id, 'ok', now() - interval '1 hour', now() - interval '1 hour', now() + interval '5 hours',
       (select count(*) from public.social_posts p where p.social_account_id = a.id)
  from public.social_accounts a where a.provider = 'zernio';
