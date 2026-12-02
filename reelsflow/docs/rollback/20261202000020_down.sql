-- ROLLBACK da migration 20261202000020_analytics_exclude_simulated.sql
-- Restaura publication_analytics EXATAMENTE como na migration 20261119000005 (texto copiado sem mudança).
-- Efeito: o analytics volta a somar publicações de contas simuladas aos números; o campo "simulated" some.
-- A interface da Fase 1 trata a ausência de "simulated" (o aviso simplesmente não aparece).
-- Seguro e instantâneo: só troca a função (mesma assinatura); nenhuma tabela ou dado é alterado;
-- CREATE OR REPLACE preserva as permissões de EXECUTE (authenticated, service_role).
-- Executar SOMENTE com autorização, no SQL Editor do Supabase, em uma transação:

begin;

create or replace function public.publication_analytics(p_workspace uuid, p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb; v_tz text;
begin
  if not app.has_role(p_workspace, 'viewer') then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if p_to <= p_from or p_to - p_from > interval '366 days' then
    raise exception 'invalid range' using errcode = '22023';
  end if;
  select default_timezone into v_tz from public.workspaces where id = p_workspace;

  with j as (
    select * from public.publication_jobs
     where workspace_id = p_workspace and scheduled_at >= p_from and scheduled_at < p_to and status <> 'cancelled'
  ), done as (
    select * from j where status in ('published', 'failed_permanent')
  )
  select jsonb_build_object(
    'timezone', v_tz,
    'totals', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (select status::text, count(*) as n from j group by status) s),
    'published', (select count(*) from done where status = 'published'),
    'failed', (select count(*) from done where status = 'failed_permanent'),
    -- atraso = publicado − previsto (segundos); null quando não houve publicação
    'delay_p50_s', (select percentile_cont(0.5) within group (order by extract(epoch from published_at - scheduled_at)) from j where status = 'published' and published_at is not null),
    'delay_p95_s', (select percentile_cont(0.95) within group (order by extract(epoch from published_at - scheduled_at)) from j where status = 'published' and published_at is not null),
    'first_attempt_rate', (select case when count(*) = 0 then null else round(count(*) filter (where attempt_count <= 1)::numeric / count(*), 4) end from j where status = 'published'),
    'reconciled', (select count(*) from public.external_publications e join j on j.id = e.job_id where e.source = 'reconciled'),
    'by_day', (select coalesce(jsonb_agg(d order by d ->> 'day'), '[]'::jsonb) from (
        select jsonb_build_object('day', (scheduled_at at time zone v_tz)::date,
                                  'published', count(*) filter (where status = 'published'),
                                  'failed', count(*) filter (where status = 'failed_permanent'),
                                  'other', count(*) filter (where status not in ('published', 'failed_permanent'))) as d
          from j group by (scheduled_at at time zone v_tz)::date) days),
    'by_account', (select coalesce(jsonb_agg(a order by (a ->> 'published')::int desc), '[]'::jsonb) from (
        select jsonb_build_object('account', coalesce(sa.display_name, 'Conta removida'), 'platform', sa.platform,
                                  'published', count(*) filter (where j.status = 'published'),
                                  'failed', count(*) filter (where j.status = 'failed_permanent'),
                                  'total', count(*)) as a
          from j left join public.social_accounts sa on sa.id = j.social_account_id
         group by sa.display_name, sa.platform) accs),
    'failure_reasons', (select coalesce(jsonb_agg(f order by (f ->> 'n')::int desc), '[]'::jsonb) from (
        select jsonb_build_object('reason', coalesce(last_error_class, 'desconhecido'), 'n', count(*)) as f
          from j where status = 'failed_permanent' group by last_error_class) fr)
  ) into v;
  return v;
end $$;

-- Opcional, só se a migration 20 tiver sido registrada pelo CLI e for necessário reaplicá-la depois:
-- delete from supabase_migrations.schema_migrations where version = '20261202000020';

commit;
