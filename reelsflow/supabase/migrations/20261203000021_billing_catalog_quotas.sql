-- CriaFlow · Arquitetura de planos: catálogo versionado, entitlements, quotas e auditoria.
--
-- Só ACRESCENTA. Comportamento em produção preservado:
--   * Os limites efetivos de starter/pro/agency continuam IGUAIS aos de app.plan_defaults (migration 5):
--     viram a versão 1 "active" de cada plano.
--   * Business e Premium (e a v2 do Pro) nascem como "draft": valores PROVISÓRIOS, não aprovados
--     comercialmente, e não vendáveis até alguém ativá-los (billing_activate_plan_version).
--   * Nenhum limite mensal (publicações, uploads, IA…) existe nas versões ativas: o registro de consumo
--     passa a ser gravado, mas nada é bloqueado por ele até uma versão com esses limites ser ativada.
--   * subscriptions.limits (sobrescrita manual) continua vencendo o plano.
--
-- Escrita do catálogo e de preços: somente service_role. O navegador lê o próprio plano/uso por funções.

-- ---------------------------------------------------------------------------
-- 1. Planos
-- ---------------------------------------------------------------------------
create table public.billing_plans (
  code        text primary key check (code ~ '^[a-z][a-z0-9_]{1,30}$'),
  name        text not null check (char_length(name) between 1 and 40),
  audience    text,
  tier        integer not null unique,          -- ordem de upgrade (maior = superior)
  purchasable boolean not null default false,   -- pode ser contratado pelo checkout
  legacy      boolean not null default false,
  created_at  timestamptz not null default now()
);
insert into public.billing_plans (code, name, audience, tier, purchasable, legacy) values
  ('starter',  'Starter',  'Criadores individuais',                         10, false, false),
  ('business', 'Business', 'Social medias e pequenos negócios',             20, true,  false),
  ('pro',      'Pro',      'Criadores profissionais e equipes',             30, true,  false),
  ('premium',  'Premium',  'Agências e operações com múltiplas marcas',     40, true,  false),
  ('agency',   'Agency',   'Plano legado (antes do catálogo)',              90, false, true);

alter table public.subscriptions drop constraint if exists subscriptions_plan_check;
alter table public.subscriptions add constraint subscriptions_plan_fk foreign key (plan) references public.billing_plans (code);

-- ---------------------------------------------------------------------------
-- 2. Versões (limites e recursos). Uma versão ativa por plano; ativa/aposentada é imutável.
-- ---------------------------------------------------------------------------
create table public.billing_plan_versions (
  id           uuid primary key default gen_random_uuid(),
  plan         text not null references public.billing_plans (code),
  version      integer not null check (version > 0),
  status       text not null default 'draft' check (status in ('draft', 'active', 'retired')),
  limits       jsonb not null default '{}'::jsonb check (jsonb_typeof(limits) = 'object'),
  features     jsonb not null default '{}'::jsonb check (jsonb_typeof(features) = 'object'),
  note         text,
  created_at   timestamptz not null default now(),
  activated_at timestamptz,
  retired_at   timestamptz,
  unique (plan, version)
);
create unique index billing_plan_versions_one_active on public.billing_plan_versions (plan) where status = 'active';

-- Chaves aceitas. Ausente = sem limite. Valores: inteiros >= 0.
create or replace function app.billing_limit_keys() returns text[] language sql immutable set search_path = '' as $$
  select array['seats', 'social_accounts', 'accounts_per_platform', 'workspaces', 'videos', 'storage_bytes', 'max_upload_bytes',
               'publications_month', 'uploads_month', 'video_processing_minutes_month', 'ai_credits_month',
               'reports_exports_month']
$$;
create or replace function app.billing_feature_keys() returns text[] language sql immutable set search_path = '' as $$
  select array['editor_advanced', 'split_screen', 'auto_captions', 'analytics_advanced', 'reports_export',
               'approvals', 'ai_assistant', 'ai_clips', 'priority_support']
$$;

create or replace function app.guard_plan_version()
returns trigger language plpgsql set search_path = '' as $$
declare k text;
begin
  for k in select jsonb_object_keys(new.limits) loop
    if not (k = any (app.billing_limit_keys())) then raise exception 'unknown limit key: %', k using errcode = '22023'; end if;
    if jsonb_typeof(new.limits -> k) <> 'number' or (new.limits ->> k)::numeric < 0 or (new.limits ->> k)::numeric <> trunc((new.limits ->> k)::numeric) then
      raise exception 'invalid limit value for %', k using errcode = '22023';
    end if;
  end loop;
  for k in select jsonb_object_keys(new.features) loop
    if not (k = any (app.billing_feature_keys())) then raise exception 'unknown feature key: %', k using errcode = '22023'; end if;
    if jsonb_typeof(new.features -> k) <> 'boolean' then raise exception 'invalid feature value for %', k using errcode = '22023'; end if;
  end loop;
  if tg_op = 'UPDATE' then
    if old.status <> 'draft' and (new.limits is distinct from old.limits or new.features is distinct from old.features
                                  or new.plan is distinct from old.plan or new.version is distinct from old.version) then
      raise exception 'plan version % is %, create a new version instead', old.version, old.status using errcode = '55000';
    end if;
    if old.status = 'retired' and new.status <> 'retired' then
      raise exception 'retired plan version cannot be reactivated' using errcode = '55000';
    end if;
    if old.status = 'active' and new.status = 'draft' then
      raise exception 'active plan version cannot return to draft' using errcode = '55000';
    end if;
  end if;
  return new;
end $$;
create trigger billing_plan_versions_guard before insert or update on public.billing_plan_versions
  for each row execute function app.guard_plan_version();

-- Valores atuais (migration 5) preservados como v1 ativa. Pago novo: provisório, em rascunho.
insert into public.billing_plan_versions (plan, version, status, activated_at, limits, note) values
  ('starter', 1, 'active', now(), '{"seats": 1, "accounts_per_platform": 1, "videos": 200, "storage_bytes": 10737418240}',
   'Limites vigentes antes do catálogo (migration 5).'),
  ('pro', 1, 'active', now(), '{"seats": 3, "accounts_per_platform": 5, "videos": 2000, "storage_bytes": 107374182400}',
   'Pro LEGADO (migration 5). Mantido para quem já estiver nele.'),
  ('agency', 1, 'active', now(), '{"seats": 20, "accounts_per_platform": 50, "videos": 20000, "storage_bytes": 1099511627776}',
   'Agency LEGADO (migration 5).');
insert into public.billing_plan_versions (plan, version, status, limits, features, note) values
  ('business', 1, 'draft',
   '{"seats": 3, "social_accounts": 4, "accounts_per_platform": 4, "workspaces": 1, "videos": 5000, "storage_bytes": 268435456000}',
   '{"editor_advanced": true, "split_screen": true}',
   'PROVISÓRIO — valores sugeridos, NÃO aprovados comercialmente.'),
  ('pro', 2, 'draft',
   '{"seats": 6, "social_accounts": 8, "accounts_per_platform": 8, "workspaces": 1, "videos": 10000, "storage_bytes": 549755813888}',
   '{"editor_advanced": true, "split_screen": true, "analytics_advanced": true, "reports_export": true}',
   'PROVISÓRIO — valores sugeridos, NÃO aprovados comercialmente.'),
  ('premium', 1, 'draft',
   '{"seats": 15, "social_accounts": 25, "accounts_per_platform": 25, "workspaces": 5, "videos": 20000, "storage_bytes": 1099511627776}',
   '{"editor_advanced": true, "split_screen": true, "analytics_advanced": true, "reports_export": true, "approvals": true, "priority_support": true}',
   'PROVISÓRIO — valores sugeridos, NÃO aprovados comercialmente.');

-- Assinatura presa a uma versão (grandfathering). Nulo = versão ativa do plano.
alter table public.subscriptions add column plan_version_id uuid references public.billing_plan_versions (id);

-- ---------------------------------------------------------------------------
-- 3. Preços (identificadores da Stripe só no servidor)
-- ---------------------------------------------------------------------------
create table public.billing_prices (
  id              uuid primary key default gen_random_uuid(),
  plan_version_id uuid not null references public.billing_plan_versions (id),
  billing_interval text not null check (billing_interval in ('month', 'year')),
  currency        text not null default 'brl' check (currency ~ '^[a-z]{3}$'),
  unit_amount     bigint not null check (unit_amount > 0),        -- centavos
  stripe_price_id text not null unique check (stripe_price_id ~ '^price_[A-Za-z0-9]+$'),
  livemode        boolean not null default false,
  active          boolean not null default true,
  created_at      timestamptz not null default now()
);
create unique index billing_prices_one_active on public.billing_prices (plan_version_id, billing_interval, livemode) where active;

create or replace function app.guard_price()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.unit_amount, new.currency, new.billing_interval, new.stripe_price_id, new.plan_version_id, new.livemode)
       is distinct from (old.unit_amount, old.currency, old.billing_interval, old.stripe_price_id, old.plan_version_id, old.livemode) then
    raise exception 'price rows are immutable; deactivate and insert a new one' using errcode = '55000';
  end if;
  return new;
end $$;
create trigger billing_prices_guard before update on public.billing_prices for each row execute function app.guard_price();

-- ---------------------------------------------------------------------------
-- 4. Entitlements: versão e limites efetivos do workspace
-- ---------------------------------------------------------------------------
create or replace function app.workspace_plan_version(ws uuid)
returns public.billing_plan_versions language sql stable security definer set search_path = '' as $$
  select v.* from (select coalesce(s.plan, 'starter') as plan, s.plan_version_id
                     from (select 1) one left join public.subscriptions s on s.workspace_id = ws) x
    join public.billing_plan_versions v
      on (x.plan_version_id is not null and v.id = x.plan_version_id)
      or (x.plan_version_id is null and v.plan = x.plan)
   order by (v.id = x.plan_version_id) desc nulls last, (v.status = 'active') desc, v.version desc
   limit 1
$$;

-- Compatibilidade: plan_defaults passa a ler o catálogo (versão ativa ou, sem ela, a mais recente).
create or replace function app.plan_defaults(p_plan text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((select v.limits from public.billing_plan_versions v where v.plan = p_plan
                    order by (v.status = 'active') desc, v.version desc limit 1), '{}'::jsonb)
$$;

create or replace function app.workspace_limits(ws uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((app.workspace_plan_version(ws)).limits, '{}'::jsonb) || coalesce(s.limits, '{}'::jsonb)
    from (select 1) one left join public.subscriptions s on s.workspace_id = ws
$$;

create or replace function app.workspace_features(ws uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((app.workspace_plan_version(ws)).features, '{}'::jsonb)
$$;

create or replace function app.has_feature(ws uuid, p_feature text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((app.workspace_features(ws) ->> p_feature)::boolean, false)
$$;

-- Sobrescritas manuais também só com chaves conhecidas.
create or replace function app.guard_subscription_limits()
returns trigger language plpgsql set search_path = '' as $$
declare k text;
begin
  for k in select jsonb_object_keys(coalesce(new.limits, '{}'::jsonb)) loop
    if not (k = any (app.billing_limit_keys())) then raise exception 'unknown limit key: %', k using errcode = '22023'; end if;
  end loop;
  if new.plan_version_id is not null and not exists (
       select 1 from public.billing_plan_versions v where v.id = new.plan_version_id and v.plan = new.plan) then
    raise exception 'plan version does not belong to plan %', new.plan using errcode = '22023';
  end if;
  return new;
end $$;
create trigger subscriptions_guard_limits before insert or update of limits, plan, plan_version_id on public.subscriptions
  for each row execute function app.guard_subscription_limits();

-- ---------------------------------------------------------------------------
-- 5. Limites de contas (total + por rede) e de assentos à prova de concorrência
-- ---------------------------------------------------------------------------
create or replace function app.enforce_account_limits()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_count bigint; v_total bigint; l jsonb;
begin
  if new.platform = 'mock' then return new; end if;
  if tg_op = 'UPDATE' and old.status <> 'disconnected' then return new; end if;
  if new.status = 'disconnected' then return new; end if;
  -- Serializa conexões do mesmo workspace: duas inserções simultâneas não passam juntas do limite.
  perform pg_advisory_xact_lock(hashtextextended('rf:accounts:' || new.workspace_id::text, 0));
  l := app.workspace_limits(new.workspace_id);
  select count(*) filter (where platform = new.platform), count(*) into v_count, v_total
    from public.social_accounts
   where workspace_id = new.workspace_id and platform <> 'mock' and status <> 'disconnected' and id <> new.id
     -- Reconexão (INSERT … ON CONFLICT): o BEFORE INSERT roda antes do conflito; não contar a própria conta.
     and not (platform = new.platform and external_account_id = new.external_account_id);
  if v_count + 1 > (l ->> 'accounts_per_platform')::bigint then perform app.limit_error('accounts_per_platform'); end if;
  if v_total + 1 > (l ->> 'social_accounts')::bigint then perform app.limit_error('social_accounts'); end if;
  return new;
end $$;

create or replace function app.lock_seats()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_used bigint;
begin
  -- Só convites pendentes ocupam assento novo (registros históricos aceitos/revogados não).
  if new.accepted_at is not null or new.revoked_at is not null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('rf:seats:' || new.workspace_id::text, 0));
  select (select count(*) from public.workspace_members m where m.workspace_id = new.workspace_id)
       + (select count(*) from public.workspace_invitations i where i.workspace_id = new.workspace_id
             and i.accepted_at is null and i.revoked_at is null and i.expires_at > now())
    into v_used;
  if v_used + 1 > (app.workspace_limits(new.workspace_id) ->> 'seats')::bigint then perform app.limit_error('seats'); end if;
  return new;
end $$;
create trigger workspace_invitations_lock_seats before insert on public.workspace_invitations
  for each row execute function app.lock_seats();

-- ---------------------------------------------------------------------------
-- 6. Quotas mensais: livro-razão com reserva → consumo | estorno, idempotente por chave
-- ---------------------------------------------------------------------------
create table public.usage_ledger (
  id              bigint generated always as identity primary key,
  workspace_id    uuid not null references public.workspaces (id) on delete cascade,
  metric          text not null check (metric in ('publications_month', 'uploads_month', 'video_processing_minutes_month',
                                                  'ai_credits_month', 'reports_exports_month')),
  period_start    date not null,
  quantity        bigint not null check (quantity > 0),
  state           text not null check (state in ('reserved', 'committed', 'released')),
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 200),
  expires_at      timestamptz,             -- reservas: depois disto não ocupam mais a quota
  created_at      timestamptz not null default now(),
  settled_at      timestamptz,
  unique (workspace_id, metric, idempotency_key)
);
create index usage_ledger_period_idx on public.usage_ledger (workspace_id, metric, period_start) where state <> 'released';

-- Mês corrente no fuso do workspace.
create or replace function app.quota_period(ws uuid, p_at timestamptz default now())
returns date language sql stable security definer set search_path = '' as $$
  select date_trunc('month', p_at at time zone coalesce(
           (select w.default_timezone from public.workspaces w where w.id = ws), 'America/Sao_Paulo'))::date
$$;

create or replace function app.quota_used(ws uuid, p_metric text, p_period date)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(quantity), 0)::bigint from public.usage_ledger
   where workspace_id = ws and metric = p_metric and period_start = p_period
     and (state = 'committed' or (state = 'reserved' and (expires_at is null or expires_at > now())))
$$;

-- Reserva (ou confirma reserva já existente). Mesma chave nunca conta duas vezes.
-- Retorna {ok, state, used, limit, period}. Com p_raise=true, estoura "plan limit: <metric>".
create or replace function public.quota_reserve(
  p_workspace uuid, p_metric text, p_quantity bigint, p_key text,
  p_ttl interval default interval '1 hour', p_period date default null, p_raise boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare e public.usage_ledger; v_period date; v_limit bigint; v_used bigint; v_active boolean;
begin
  if p_quantity is null or p_quantity <= 0 then raise exception 'invalid quantity' using errcode = '22023'; end if;
  v_period := coalesce(p_period, app.quota_period(p_workspace));
  perform pg_advisory_xact_lock(hashtextextended('rf:quota:' || p_workspace::text || ':' || p_metric, 0));
  select * into e from public.usage_ledger where workspace_id = p_workspace and metric = p_metric and idempotency_key = p_key for update;
  v_active := e.id is not null and (e.state = 'committed' or (e.state = 'reserved' and (e.expires_at is null or e.expires_at > now())));
  -- Retentativa da mesma operação, mesmo período: já contada.
  if v_active and e.period_start = v_period then
    if e.state = 'reserved' then
      update public.usage_ledger set expires_at = greatest(expires_at, now() + p_ttl) where id = e.id;
    end if;
    return jsonb_build_object('ok', true, 'state', e.state, 'idempotent', true, 'period', v_period);
  end if;
  if e.state = 'committed' then  -- consumida em outro período: não se move
    return jsonb_build_object('ok', true, 'state', 'committed', 'idempotent', true, 'period', e.period_start);
  end if;
  v_limit := (app.workspace_limits(p_workspace) ->> p_metric)::bigint;
  v_used := app.quota_used(p_workspace, p_metric, v_period)
            - case when v_active and e.period_start = v_period then e.quantity else 0 end;
  if v_limit is not null and v_used + p_quantity > v_limit then
    if p_raise then perform app.limit_error(p_metric); end if;
    return jsonb_build_object('ok', false, 'reason', 'quota_exceeded', 'used', v_used, 'limit', v_limit, 'period', v_period);
  end if;
  if e.id is null then
    insert into public.usage_ledger (workspace_id, metric, period_start, quantity, state, idempotency_key, expires_at)
    values (p_workspace, p_metric, v_period, p_quantity, 'reserved', p_key, now() + p_ttl);
  else  -- liberada, expirada ou mudou de período (reagendamento): reserva de novo
    update public.usage_ledger set period_start = v_period, quantity = p_quantity, state = 'reserved',
           expires_at = now() + p_ttl, settled_at = null where id = e.id;
  end if;
  return jsonb_build_object('ok', true, 'state', 'reserved', 'idempotent', false, 'used', v_used + p_quantity,
                            'limit', v_limit, 'period', v_period);
end $$;

-- Confirma o consumo. Sem reserva prévia, consome direto (sem bloquear: o trabalho já foi feito).
create or replace function public.quota_commit(
  p_workspace uuid, p_metric text, p_key text, p_quantity bigint default null, p_period date default null)
returns text language plpgsql security definer set search_path = '' as $$
declare e public.usage_ledger;
begin
  perform pg_advisory_xact_lock(hashtextextended('rf:quota:' || p_workspace::text || ':' || p_metric, 0));
  select * into e from public.usage_ledger where workspace_id = p_workspace and metric = p_metric and idempotency_key = p_key for update;
  if e.state = 'committed' then return 'already_committed'; end if;
  if e.id is null then
    insert into public.usage_ledger (workspace_id, metric, period_start, quantity, state, idempotency_key, settled_at)
    values (p_workspace, p_metric, coalesce(p_period, app.quota_period(p_workspace)), coalesce(p_quantity, 1), 'committed', p_key, now());
    return 'committed_without_reservation';
  end if;
  update public.usage_ledger set state = 'committed', quantity = coalesce(p_quantity, quantity), expires_at = null, settled_at = now()
   where id = e.id;
  return 'committed';
end $$;

-- Libera a reserva. Consumo já confirmado só é estornado com p_refund = true.
create or replace function public.quota_release(p_workspace uuid, p_metric text, p_key text, p_refund boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare e public.usage_ledger;
begin
  perform pg_advisory_xact_lock(hashtextextended('rf:quota:' || p_workspace::text || ':' || p_metric, 0));
  select * into e from public.usage_ledger where workspace_id = p_workspace and metric = p_metric and idempotency_key = p_key for update;
  if e.id is null then return 'not_found'; end if;
  if e.state = 'released' then return 'already_released'; end if;
  if e.state = 'committed' and not p_refund then return 'kept_committed'; end if;
  update public.usage_ledger set state = 'released', expires_at = null, settled_at = now() where id = e.id;
  return case when e.state = 'committed' then 'refunded' else 'released' end;
end $$;

-- 6a. Publicações: reserva ao agendar (no mês da publicação), consome ao publicar, libera ao cancelar/falhar.
create or replace function app.track_publication_quota()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_key text := 'job:' || new.id::text; v_period date; v_ttl interval;
begin
  v_period := date_trunc('month', new.local_date)::date;
  if new.status in ('scheduled', 'queued') and (tg_op = 'INSERT' or old.status in ('draft', 'failed_permanent', 'needs_review')
                                                or old.scheduled_at is distinct from new.scheduled_at) then
    v_ttl := greatest(new.scheduled_at - now(), interval '0') + interval '3 days';
    perform public.quota_reserve(new.workspace_id, 'publications_month', 1, v_key, v_ttl, v_period, true);
  elsif new.status = 'published' and (tg_op = 'INSERT' or old.status <> 'published') then
    perform public.quota_commit(new.workspace_id, 'publications_month', v_key, 1, v_period);
  elsif new.status in ('cancelled', 'failed_permanent', 'draft') and tg_op = 'UPDATE' and old.status <> new.status then
    perform public.quota_release(new.workspace_id, 'publications_month', v_key);
  end if;
  return new;
end $$;
create trigger publication_jobs_quota after insert or update of status, scheduled_at on public.publication_jobs
  for each row execute function app.track_publication_quota();

-- Backfill: publicações já agendadas/em andamento antes desta migration passam a ocupar a quota do mês delas
-- (sem isso, só seriam contadas ao publicar). Idempotente pela chave.
insert into public.usage_ledger (workspace_id, metric, period_start, quantity, state, idempotency_key, expires_at)
select j.workspace_id, 'publications_month', date_trunc('month', j.local_date)::date, 1, 'reserved', 'job:' || j.id::text,
       greatest(j.scheduled_at, now()) + interval '3 days'
  from public.publication_jobs j
 where j.status in ('scheduled', 'queued', 'preparing', 'uploading', 'processing_remote', 'publishing', 'failed_retryable', 'uncertain', 'needs_review')
on conflict (workspace_id, metric, idempotency_key) do nothing;

-- Publicação apagada (ex.: campanha recalculada) não pode deixar reserva presa.
create or replace function app.release_publication_quota()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.status <> 'published' then
    perform public.quota_release(old.workspace_id, 'publications_month', 'job:' || old.id::text);
  end if;
  return old;
end $$;
create trigger publication_jobs_quota_release after delete on public.publication_jobs
  for each row execute function app.release_publication_quota();

-- 6b. Uploads: reserva ao iniciar, consome ao concluir, libera se falhar.
create or replace function app.track_upload_quota()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_key text := 'media:' || new.id::text;
begin
  if tg_op = 'INSERT' then
    perform public.quota_reserve(new.workspace_id, 'uploads_month', 1, v_key, interval '1 day', null, true);
  elsif new.status = 'uploaded' and old.status = 'uploading' then
    perform public.quota_commit(new.workspace_id, 'uploads_month', v_key, 1);
  elsif new.status = 'failed' and old.status = 'uploading' then
    perform public.quota_release(new.workspace_id, 'uploads_month', v_key);
  end if;
  return new;
end $$;
create trigger media_assets_upload_quota after insert or update of status on public.media_assets
  for each row execute function app.track_upload_quota();

-- ---------------------------------------------------------------------------
-- 7. Leitura para a interface (viewer+): plano, limites, recursos, uso e excedentes
-- ---------------------------------------------------------------------------
create or replace function public.workspace_usage(p_workspace uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  if not app.has_role(p_workspace, 'viewer') then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'limits', app.workspace_limits(p_workspace),
    'seats', (select count(*) from public.workspace_members m where m.workspace_id = p_workspace)
             + (select count(*) from public.workspace_invitations i where i.workspace_id = p_workspace and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()),
    'videos', (select count(*) from public.media_assets a where a.workspace_id = p_workspace and a.deleted_at is null),
    'storage_bytes', (select coalesce(sum(a.size_bytes), 0) from public.media_assets a where a.workspace_id = p_workspace and a.deleted_at is null),
    'accounts_total', (select count(*) from public.social_accounts sa
                        where sa.workspace_id = p_workspace and sa.platform <> 'mock' and sa.status <> 'disconnected'),
    'accounts_by_platform', coalesce((select jsonb_object_agg(platform, n) from (
        select platform::text, count(*) as n from public.social_accounts sa
         where sa.workspace_id = p_workspace and sa.platform <> 'mock' and sa.status <> 'disconnected' group by platform) x), '{}'::jsonb)
  ) into v;
  return v;
end $$;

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
    into q from unnest(array['publications_month', 'uploads_month', 'video_processing_minutes_month', 'ai_credits_month', 'reports_exports_month']) m;
  -- Recursos acima do limite (ex.: depois de um downgrade). Nada é apagado; novas criações ficam bloqueadas.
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
    'period_start', v_period, 'over_limit', over);
end $$;

-- Catálogo público (landing/escolha de plano): só versões ativas de planos vendáveis, sem IDs da Stripe.
create or replace function public.billing_catalog(p_livemode boolean default false)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'plan', p.code, 'name', p.name, 'audience', p.audience, 'tier', p.tier, 'version', v.version,
           'limits', v.limits, 'features', v.features,
           'prices', coalesce((select jsonb_object_agg(pr.billing_interval, jsonb_build_object('amount', pr.unit_amount, 'currency', pr.currency))
                                 from public.billing_prices pr where pr.plan_version_id = v.id and pr.active and pr.livemode = p_livemode), '{}'::jsonb))
           order by p.tier), '[]'::jsonb)
    from public.billing_plans p join public.billing_plan_versions v on v.plan = p.code and v.status = 'active'
   where p.purchasable or p.code = 'starter'
$$;

-- ---------------------------------------------------------------------------
-- 8. Administração do catálogo (service_role) e auditoria
-- ---------------------------------------------------------------------------
create or replace function public.billing_activate_plan_version(p_version uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.billing_plan_versions;
begin
  select * into v from public.billing_plan_versions where id = p_version for update;
  if v.id is null then raise exception 'plan version not found' using errcode = 'P0002'; end if;
  if v.status = 'active' then return; end if;
  if v.status = 'retired' then raise exception 'retired plan version cannot be reactivated' using errcode = '55000'; end if;
  update public.billing_plan_versions set status = 'retired', retired_at = now() where plan = v.plan and status = 'active';
  update public.billing_plan_versions set status = 'active', activated_at = now() where id = p_version;
end $$;

create or replace function app.audit_billing_catalog()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'billing_plan_versions' then
    perform app.audit(null, 'billing.plan_version.' || lower(tg_op), 'billing_plan_version', new.id::text,
      jsonb_build_object('plan', new.plan, 'version', new.version, 'status', new.status,
                         'old_status', case when tg_op = 'UPDATE' then old.status end,
                         'limits', new.limits, 'features', new.features));
  elsif tg_table_name = 'billing_prices' then
    perform app.audit(null, 'billing.price.' || lower(tg_op), 'billing_price', new.id::text,
      jsonb_build_object('plan_version_id', new.plan_version_id, 'interval', new.billing_interval, 'amount', new.unit_amount,
                         'currency', new.currency, 'livemode', new.livemode, 'active', new.active));
  end if;
  return new;
end $$;
create trigger billing_plan_versions_audit after insert or update on public.billing_plan_versions
  for each row execute function app.audit_billing_catalog();
create trigger billing_prices_audit after insert or update on public.billing_prices
  for each row execute function app.audit_billing_catalog();

create or replace function app.audit_subscription_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.plan, new.plan_version_id, new.limits) is distinct from (old.plan, old.plan_version_id, old.limits) then
    perform app.audit(new.workspace_id, 'billing.entitlements_changed', 'subscription', new.workspace_id::text,
      jsonb_build_object('plan', jsonb_build_array(old.plan, new.plan),
                         'plan_version_id', jsonb_build_array(old.plan_version_id, new.plan_version_id),
                         'limits', jsonb_build_array(old.limits, new.limits)));
  end if;
  return new;
end $$;
create trigger subscriptions_audit_entitlements after update on public.subscriptions
  for each row execute function app.audit_subscription_change();

-- ---------------------------------------------------------------------------
-- 9. Permissões
-- ---------------------------------------------------------------------------
alter table public.billing_plans enable row level security;
alter table public.billing_plan_versions enable row level security;
alter table public.billing_prices enable row level security;
alter table public.usage_ledger enable row level security;
revoke all on public.billing_plans, public.billing_plan_versions, public.billing_prices, public.usage_ledger from anon, authenticated;
-- Planos e versões não são segredo; leitura direta só para membros autenticados (a landing usa billing_catalog).
grant select on public.billing_plans, public.billing_plan_versions to authenticated;
create policy billing_plans_read on public.billing_plans for select to authenticated using (true);
create policy billing_plan_versions_read on public.billing_plan_versions for select to authenticated using (true);
-- usage_ledger e billing_prices: sem policy para clientes (só funções e service_role).

do $$
declare f text;
begin
  foreach f in array array[
    'public.quota_reserve(uuid, text, bigint, text, interval, date, boolean)',
    'public.quota_commit(uuid, text, text, bigint, date)',
    'public.quota_release(uuid, text, text, boolean)',
    'public.billing_activate_plan_version(uuid)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  foreach f in array array[
    'app.workspace_plan_version(uuid)', 'app.workspace_features(uuid)', 'app.has_feature(uuid, text)',
    'app.quota_period(uuid, timestamptz)', 'app.quota_used(uuid, text, date)', 'app.plan_defaults(text)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  execute 'revoke all on function public.workspace_entitlements(uuid) from public, anon';
  execute 'grant execute on function public.workspace_entitlements(uuid) to authenticated, service_role';
  execute 'revoke all on function public.billing_catalog(boolean) from public';
  execute 'grant execute on function public.billing_catalog(boolean) to anon, authenticated, service_role';
end $$;
