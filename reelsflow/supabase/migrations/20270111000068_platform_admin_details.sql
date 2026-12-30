-- 68: Painel V2 — detalhes por área (Publicações, Clientes e contas, Infraestrutura e custos).
--
-- Nova função de LEITURA public.platform_admin_details(p_days): mesma porta da 65/67 (app.is_platform_admin(),
-- que exige o papel ativo e sessão aal2), mesmos princípios: só agregados, nunca e-mails, tokens, caminhos de
-- arquivo, legendas, IDs ou conteúdo; demonstrações fora; registra o acesso. Não altera nenhuma função, tabela,
-- política, preço, plano ou limite existente — as funções das migrations 65, 66 e 67 ficam intactas.
--
-- Classificação de assinaturas (sem adivinhar): "paga confirmada" = ativa/em teste E vinculada a um preço
-- oficial com livemode = true. Qualquer outra assinatura ativa (sandbox, manual, sem preço) é "teste/não paga".
--
-- ROLLBACK: drop function public.platform_admin_details(integer);

create or replace function public.platform_admin_details(p_days integer default 7)
returns jsonb language plpgsql volatile security definer set search_path = '' set jit = off as $$
declare
  v_uid uuid := (select auth.uid());
  v_days integer := case when p_days in (1, 7, 30) then p_days else 7 end;
  v_from timestamptz;
  r jsonb;
begin
  if v_uid is null or not app.is_platform_admin() then
    raise exception 'not found' using errcode = '42501';
  end if;
  insert into app.platform_admin_access_log (user_id, view) values (v_uid, 'details_' || v_days || 'd');
  v_from := now() - make_interval(days => v_days);

  with real_ws as (select id, created_at from public.workspaces where not is_demo),
  -- Uma única passada sobre as publicações; tudo o mais sai destes agregados.
  jagg as materialized (
    select j.status::text status, coalesce(a.platform::text, 'desconhecida') platform,
           case when j.status = 'published' and j.published_at >= v_from then date_trunc('day', j.published_at) end pub_day,
           case when j.status = 'failed_permanent' and j.updated_at >= v_from then date_trunc('day', j.updated_at) end fail_day,
           (j.created_at >= v_from) created_in, count(*) n
      from public.publication_jobs j join real_ws w on w.id = j.workspace_id
      -- left join: publicações de contas já removidas continuam contando (sem isso, canceladas sumiam da soma)
      left join public.social_accounts a on a.id = j.social_account_id
     group by 1, 2, 3, 4, 5
  ),
  att as (
    select count(*) total, count(*) filter (where t.outcome = 'retry') retries, count(*) filter (where t.outcome = 'uncertain') uncertain,
           count(*) filter (where t.error_code ilike '%duplicate%') duplicates
      from public.publication_attempts t join real_ws w on w.id = t.workspace_id
     where t.started_at >= v_from
  ),
  subs as (
    select s.plan, coalesce(pa.livemode, ps.livemode, false) livemode
      from public.subscriptions s join real_ws w on w.id = s.workspace_id
      left join public.billing_prices pa on pa.id = s.asaas_price_row_id
      left join public.billing_prices ps on ps.stripe_price_id = s.stripe_price_id and s.asaas_price_row_id is null
     where s.status in ('active', 'trialing', 'past_due')
  ),
  -- Cota: só workspaces com mídia podem estar perto do limite; o limite é o do plano, nunca acima do teto por workspace.
  used as (
    select m.workspace_id id, sum(m.size_bytes) used from public.media_assets m join real_ws w on w.id = m.workspace_id
     where m.deleted_at is null group by m.workspace_id
  ),
  -- Mesma regra de app.workspace_limits/app.workspace_plan_version, em lote (1 chamada por workspace custava ~1 s com 10 mil):
  -- versão vinculada à assinatura; sem vínculo, a versão ativa mais recente do plano (starter sem assinatura); || limites manuais.
  plan_default as (
    select distinct on (v.plan) v.plan, v.limits from public.billing_plan_versions v
     order by v.plan, (v.status = 'active') desc, v.version desc
  ),
  quota as (
    select u.used,
           least(coalesce(((coalesce(case when s.plan_version_id is not null then pv.limits else pd.limits end, '{}'::jsonb)
                            || coalesce(s.limits, '{}'::jsonb)) ->> 'storage_bytes')::bigint, i.workspace_storage_bytes),
                 i.workspace_storage_bytes) cap
      from used u cross join app.infra_settings i
      left join public.subscriptions s on s.workspace_id = u.id
      left join public.billing_plan_versions pv on pv.id = s.plan_version_id
      left join plan_default pd on pd.plan = coalesce(s.plan, 'starter')
  )
  select jsonb_build_object(
    'generated_at', now(),
    'period_days', v_days,
    'publications', jsonb_build_object(
      -- Situação atual de todas as publicações (todo o histórico), por status.
      'all_by_status', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (select status, sum(n) n from jagg group by status) t),
      'period', (select jsonb_build_object(
          'created', coalesce(sum(n) filter (where created_in), 0),
          'published', coalesce(sum(n) filter (where pub_day is not null), 0),
          'failed_permanent', coalesce(sum(n) filter (where fail_day is not null), 0)) from jagg),
      'by_platform', (select coalesce(jsonb_agg(x order by x->>'platform'), '[]'::jsonb) from (
          select jsonb_build_object('platform', platform,
                   'published', coalesce(sum(n) filter (where pub_day is not null), 0),
                   'failed', coalesce(sum(n) filter (where fail_day is not null), 0),
                   'pending', coalesce(sum(n) filter (where status in ('scheduled', 'queued', 'failed_retryable', 'preparing', 'uploading', 'processing_remote', 'publishing')), 0)) x
            from jagg group by platform) t),
      'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', d::date, 'published', coalesce(p.n, 0), 'failed', coalesce(f.n, 0)) order by d), '[]'::jsonb)
          from generate_series(date_trunc('day', now()) - make_interval(days => v_days - 1), date_trunc('day', now()), interval '1 day') d
          left join (select pub_day, sum(n) n from jagg where pub_day is not null group by 1) p on p.pub_day = d
          left join (select fail_day, sum(n) n from jagg where fail_day is not null group by 1) f on f.fail_day = d),
      'attempts', (select jsonb_build_object('total', total, 'retries', retries, 'uncertain', uncertain, 'duplicates', duplicates) from att)
    ),
    'clients', jsonb_build_object(
      'signups_weekly', (select coalesce(jsonb_agg(jsonb_build_object('week', wk::date, 'n', coalesce(c.n, 0)) order by wk), '[]'::jsonb)
          from generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '7 days') wk
          left join (select date_trunc('week', created_at) w, count(*) n from real_ws where created_at >= date_trunc('week', now()) - interval '11 weeks' group by 1) c on c.w = wk),
      'subs_paying', (select count(*) from subs where livemode),
      'subs_test', (select count(*) from subs where not livemode),
      'by_plan', (select coalesce(jsonb_agg(x order by (x->>'n')::int desc), '[]'::jsonb) from (
          select jsonb_build_object('plan', coalesce(bp.name, s.plan), 'paying', count(*) filter (where s.livemode), 'test', count(*) filter (where not s.livemode), 'n', count(*)) x
            from subs s left join public.billing_plans bp on bp.code = s.plan group by coalesce(bp.name, s.plan)) t),
      'workspaces_with_accounts', (select count(distinct a.workspace_id) from public.social_accounts a join real_ws w on w.id = a.workspace_id)
    ),
    'storage', jsonb_build_object(
      'bucket_bytes', app.media_bucket_bytes(),
      'global_cap_bytes', (select i.global_storage_bytes from app.infra_settings i),
      'workspace_cap_bytes', (select i.workspace_storage_bytes from app.infra_settings i),
      'egress_cap_bytes', (select i.egress_month_bytes_global from app.infra_settings i),
      'driver', (select i.storage_driver from app.infra_settings i),
      'workspaces_over_80', (select count(*) from quota where cap > 0 and used >= cap * 0.8),
      'workspaces_full', (select count(*) from quota where cap > 0 and used >= cap),
      -- média sobre TODOS os workspaces reais (os sem mídia contam como 0%)
      'quota_used_pct_avg', (select round(coalesce(sum(least(used::numeric / nullif(cap, 0), 1)), 0) / nullif((select count(*) from real_ws), 0) * 100, 1) from quota)
    ),
    'worker', jsonb_build_object(
      'kinds', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
          select jsonb_build_object('kind', h.kind, 'version', h.version, 'last_seen_at', max(h.last_seen_at), 'instances', count(*)) x
            from public.worker_heartbeats h where h.last_seen_at > now() - interval '7 days' group by h.kind, h.version) t)
    ),
    'email', (select coalesce(jsonb_object_agg(coalesce(email_status, 'sem_envio'), n), '{}'::jsonb) from (
        select n2.email_status, count(*) n from public.notifications n2 where n2.created_at >= now() - interval '30 days' group by n2.email_status) t)
  ) into r;
  return r;
end $$;
revoke all on function public.platform_admin_details(integer) from public, anon;
grant execute on function public.platform_admin_details(integer) to authenticated;
