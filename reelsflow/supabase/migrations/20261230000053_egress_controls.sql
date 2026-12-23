-- Migration 53: controle de tráfego de saída (egress), proteção contra abuso e ajustes do plano único da beta.
--
-- EGRESS: cada URL de vídeo emitida pelo servidor conta o tamanho do arquivo (estimativa conservadora: um download
--   completo) no livro-razão de cotas (`usage_ledger`, métrica `egress_bytes_month`), com reserva atômica e idempotente
--   (mesmo usuário + mesmo vídeo + mesma finalidade = 1 vez por hora). Limite:
--     * por assinatura: chave `egress_bytes_month` no plano ou em `subscriptions.limits` — só bloqueia com
--       `enforce_plan_quotas` ligado (desligado na homologação; nenhum valor comercial definido aqui);
--     * da infraestrutura: `app.infra_settings.egress_month_bytes_global` (nulo = desligado);
--     * abuso: no máximo N URLs por usuário por minuto (`egress_urls_per_minute`, padrão 120) — sempre ligado.
-- CATÁLOGO: corrige `billing_catalog` para não misturar moedas (um mercado por chamada) — necessário desde a mig 52.
-- PLANO: `pro` v3 (rascunho) passa a 1 conta por rede social. Sem cobrança automática de excedentes (o modelo é bloquear).
--
-- Limitação conhecida (fase 1): o navegador ainda pode assinar URLs direto no Supabase Storage (política de membro);
-- o controle vale para as URLs emitidas pelo servidor e pelo worker. Com o driver S3/R2 (fase 2) toda assinatura passa
-- pelo servidor e o controle fica obrigatório.
-- Validação: supabase/tests/src/egress.test.ts. Reversão: bloco ROLLBACK no fim.

create or replace function app.billing_limit_keys() returns text[] language sql immutable set search_path = '' as $$
  select array['seats', 'social_accounts', 'accounts_per_platform', 'workspaces', 'videos', 'storage_bytes', 'max_upload_bytes',
               'publications_month', 'uploads_month', 'video_processing_minutes_month', 'ai_credits_month',
               'reports_exports_month', 'egress_bytes_month']
$$;

alter table public.usage_ledger drop constraint usage_ledger_metric_check;
alter table public.usage_ledger add constraint usage_ledger_metric_check check (metric in ('publications_month', 'uploads_month',
  'video_processing_minutes_month', 'ai_credits_month', 'reports_exports_month', 'egress_bytes_month'));

alter table app.infra_settings
  add column egress_month_bytes_global bigint check (egress_month_bytes_global > 0),
  add column egress_urls_per_minute integer not null default 120 check (egress_urls_per_minute between 1 and 10000),
  add column storage_driver text not null default 'supabase' check (storage_driver in ('supabase', 's3'));

-- Contador por usuário e minuto (janela fixa), atualizado de forma atômica.
create table app.egress_rate (
  user_id uuid not null,
  minute  timestamptz not null,
  n       integer not null default 0,
  primary key (user_id, minute)
);
revoke all on app.egress_rate from public, anon, authenticated;

create or replace function app.egress_take(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v integer; lim integer;
begin
  select egress_urls_per_minute into lim from app.infra_settings;
  insert into app.egress_rate as r (user_id, minute, n) values (p_user, date_trunc('minute', now()), 1)
    on conflict (user_id, minute) do update set n = r.n + 1 returning n into v;
  if v > lim then raise exception 'rate limited: egress' using errcode = '54000'; end if;
  delete from app.egress_rate where minute < now() - interval '10 minutes' and user_id = p_user;
end $$;

-- Núcleo: conta (ou recusa) o tráfego de uma lista de mídias de UM workspace. Tamanho vem do banco, nunca do cliente.
create or replace function app.egress_account(p_workspace uuid, p_media uuid[], p_purpose text, p_actor text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m record; total bigint := 0; r jsonb; v_period date; cap bigint; global_used bigint; v_limit bigint;
begin
  if p_purpose not in ('preview', 'download', 'publish', 'process', 'export') then
    raise exception 'invalid purpose' using errcode = '22023';
  end if;
  if coalesce(array_length(p_media, 1), 0) = 0 or array_length(p_media, 1) > 100 then
    raise exception 'invalid media list' using errcode = '22023';
  end if;
  v_period := app.quota_period(p_workspace);
  select egress_month_bytes_global into cap from app.infra_settings;
  for m in select a.id, a.size_bytes from public.media_assets a
            where a.workspace_id = p_workspace and a.id = any (p_media) and a.deleted_at is null loop
    total := total + m.size_bytes;
  end loop;
  if total = 0 then return jsonb_build_object('ok', true, 'bytes', 0); end if;
  if cap is not null then
    select coalesce(sum(l.quantity), 0) into global_used from public.usage_ledger l
     where l.metric = 'egress_bytes_month' and l.state in ('reserved', 'committed')
       and l.created_at >= date_trunc('month', now());
    if global_used + total > cap then
      return jsonb_build_object('ok', false, 'reason', 'infra_egress_cap', 'bytes', total);
    end if;
  end if;
  if app.plan_quotas_on() then
    r := public.quota_reserve(p_workspace, 'egress_bytes_month', total,
           'egress:' || p_actor || ':' || p_purpose || ':' || md5(array_to_string(array(select unnest(p_media) order by 1), ',')) || ':' ||
           to_char(date_trunc('hour', now()), 'YYYYMMDDHH24'), interval '2 hours', v_period, false);
    if not coalesce((r ->> 'ok')::boolean, false) then return r || jsonb_build_object('bytes', total); end if;
    perform public.quota_commit(p_workspace, 'egress_bytes_month',
           'egress:' || p_actor || ':' || p_purpose || ':' || md5(array_to_string(array(select unnest(p_media) order by 1), ',')) || ':' ||
           to_char(date_trunc('hour', now()), 'YYYYMMDDHH24'), total);
    return r || jsonb_build_object('bytes', total);
  end if;
  -- Cotas desligadas: só registra para monitoramento (idempotente na mesma hora), sem bloquear.
  insert into public.usage_ledger (workspace_id, metric, period_start, quantity, state, idempotency_key, settled_at)
  values (p_workspace, 'egress_bytes_month', v_period, total, 'committed',
          'egress:' || p_actor || ':' || p_purpose || ':' || md5(array_to_string(array(select unnest(p_media) order by 1), ',')) || ':' ||
          to_char(date_trunc('hour', now()), 'YYYYMMDDHH24'), now())
  on conflict do nothing;
  v_limit := (app.workspace_limits(p_workspace) ->> 'egress_bytes_month')::bigint;
  return jsonb_build_object('ok', true, 'bytes', total, 'limit', v_limit, 'enforced', false);
end $$;

-- Internas: só via egress_reserve/egress_record (o schema app é visível a authenticated por causa das políticas RLS).
revoke all on function app.egress_take(uuid), app.egress_account(uuid, uuid[], text, text) from public, anon, authenticated;

-- Chamado pelo servidor do app com a sessão do usuário (membro do workspace).
create or replace function public.egress_reserve(p_workspace uuid, p_media uuid[], p_purpose text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.has_role(p_workspace, 'viewer') then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  perform app.egress_take(auth.uid());
  return app.egress_account(p_workspace, p_media, p_purpose, auth.uid()::text);
end $$;
revoke all on function public.egress_reserve(uuid, uuid[], text) from public, anon;
grant execute on function public.egress_reserve(uuid, uuid[], text) to authenticated;

-- Chamado pelo worker (publicação via Zernio/plataformas, processamento) com a chave do servidor.
create or replace function public.egress_record(p_workspace uuid, p_media uuid[], p_purpose text, p_server_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not app.server_key_ok(p_server_key) then raise exception 'permission denied' using errcode = '42501'; end if;
  return app.egress_account(p_workspace, p_media, p_purpose, 'server');
end $$;
revoke all on function public.egress_record(uuid, uuid[], text, text) from public, anon;
grant execute on function public.egress_record(uuid, uuid[], text, text) to authenticated, service_role;

-- Consumo mostra o egress junto das outras cotas mensais e o mercado da assinatura.
create or replace function public.workspace_entitlements(p_workspace uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.billing_plan_versions; u jsonb; l jsonb; q jsonb; v_period date; over jsonb := '[]'::jsonb; k text;
begin
  if not app.has_role(p_workspace, 'viewer') then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  v := app.workspace_plan_version(p_workspace);
  u := public.workspace_usage(p_workspace);
  l := u -> 'limits';
  v_period := app.quota_period(p_workspace);
  select jsonb_object_agg(m, jsonb_build_object('used', app.quota_used(p_workspace, m, v_period), 'limit', l -> m))
    into q from unnest(array['publications_month', 'uploads_month', 'video_processing_minutes_month', 'ai_credits_month',
                             'reports_exports_month', 'egress_bytes_month']) m;
  foreach k in array array['seats', 'videos', 'storage_bytes'] loop
    if l ? k and (u ->> k)::bigint > (l ->> k)::bigint then
      over := over || jsonb_build_object('key', k, 'used', (u ->> k)::bigint, 'limit', (l ->> k)::bigint);
    end if;
  end loop;
  if l ? 'social_accounts' and (u ->> 'accounts_total')::bigint > (l ->> 'social_accounts')::bigint then
    over := over || jsonb_build_object('key', 'social_accounts', 'used', (u ->> 'accounts_total')::bigint, 'limit', (l ->> 'social_accounts')::bigint);
  end if;
  if l ? 'accounts_per_platform' then
    select over || coalesce(jsonb_agg(jsonb_build_object('key', 'accounts_per_platform', 'platform', key, 'used', value::bigint,
                                                          'limit', (l ->> 'accounts_per_platform')::bigint)), '[]'::jsonb)
      into over from jsonb_each_text(u -> 'accounts_by_platform') where value::bigint > (l ->> 'accounts_per_platform')::bigint;
  end if;
  return jsonb_build_object(
    'plan', v.plan, 'plan_name', (select p.name from public.billing_plans p where p.code = v.plan),
    'version', v.version, 'version_status', v.status,
    'limits', l, 'features', v.features, 'usage', u - 'limits', 'quotas', q,
    'period_start', v_period, 'over_limit', over,
    'market', coalesce((select s.market from public.subscriptions s where s.workspace_id = p_workspace), 'br'));
end $$;

-- Catálogo por mercado: preços só da moeda daquele mercado (antes da correção, BRL e USD da mesma versão colidiam).
drop function if exists public.billing_catalog(boolean);
create function public.billing_catalog(p_livemode boolean default false, p_market text default 'br')
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'plan', p.code, 'name', p.name, 'audience', p.audience, 'tier', p.tier, 'version', v.version,
           'limits', v.limits, 'features', v.features, 'market', p_market,
           'prices', coalesce((select jsonb_object_agg(pr.billing_interval, jsonb_build_object('amount', pr.unit_amount, 'currency', pr.currency))
                                 from public.billing_prices pr where pr.plan_version_id = v.id and pr.active
                                  and pr.livemode = p_livemode and pr.market = p_market), '{}'::jsonb))
           order by p.tier), '[]'::jsonb)
    from public.billing_plans p join public.billing_plan_versions v on v.plan = p.code and v.status = 'active'
   where p.purchasable or p.code = 'starter'
$$;
grant execute on function public.billing_catalog(boolean, text) to anon, authenticated, service_role;

-- Plano único da beta (rascunho): 1 conta por rede social; demais cotas provisórias inalteradas.
update public.billing_plan_versions
   set limits = (limits - 'social_accounts') || jsonb_build_object('accounts_per_platform', 1),
       note = 'RASCUNHO plano único Brazil first: R$ 99,90/mês ou R$ 899,10/ano (BRL); futuro US$ 20/US$ 180 (USD). Cotas provisórias: 50 GB, 300 min de transcrição, 300 créditos de IA, 1 conta por rede social; sem cobrança de excedente.'
 where plan = 'pro' and version = 3 and status = 'draft';

-- ROLLBACK (manual, com autorização):
--   drop function public.egress_record(uuid, uuid[], text, text), public.egress_reserve(uuid, uuid[], text),
--     app.egress_account(uuid, uuid[], text, text), app.egress_take(uuid); drop table app.egress_rate;
--   alter table app.infra_settings drop column egress_month_bytes_global, drop column egress_urls_per_minute, drop column storage_driver;
--   recriar app.billing_limit_keys (mig 21), public.workspace_entitlements (mig 21) e public.billing_catalog(boolean) (mig 21);
--   pro v3 rascunho: limits voltam a social_accounts 8 / accounts_per_platform 4 (mig 52).
--   Linhas 'egress_bytes_month' do usage_ledger podem ficar (só monitoramento) ou ser removidas com autorização.
