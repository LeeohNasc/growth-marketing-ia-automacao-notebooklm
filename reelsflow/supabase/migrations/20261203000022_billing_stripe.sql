-- CriaFlow · Stripe Checkout + Billing (modo de teste). Depende da migration 21 (catálogo).
-- Porte da v1 (branch reelsflow-saas-platform, migration 12, nunca aplicada) para o catálogo versionado:
--   * o preço vem de billing_prices (servidor), nunca do navegador; plano e versão derivados do preço NO BANCO;
--   * mensal e anual; assinatura presa à versão do preço contratado (grandfathering).
-- Escrita de cobrança: SOMENTE service_role via funções billing_*. O navegador só lê o próprio estado.

alter table public.subscriptions
  add column provider               text check (provider in ('stripe')),
  add column stripe_customer_id     text unique,
  add column stripe_subscription_id text unique,
  add column stripe_price_id        text,
  add column billing_interval       text check (billing_interval in ('month', 'year')),
  add column provider_status        text,           -- status bruto da Stripe (active, trialing, past_due, canceled…)
  add column current_period_end     timestamptz,
  add column cancel_at_period_end   boolean not null default false,
  add column trial_end              timestamptz,
  add column provider_synced_at     timestamptz;     -- quando o estado aplicado foi LIDO da Stripe

-- O cliente lê só o necessário (sem identificadores da Stripe).
revoke select on public.subscriptions from authenticated;
grant select (workspace_id, plan, plan_version_id, status, limits, billing_interval, provider_status, current_period_end,
              cancel_at_period_end, trial_end, created_at, updated_at)
  on public.subscriptions to authenticated;

create or replace function app.can_manage_billing(p_workspace uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members m
                  where m.workspace_id = p_workspace and m.user_id = p_user and m.role in ('owner', 'admin'))
$$;
revoke all on function app.can_manage_billing(uuid, uuid) from public;

-- ---------------------------------------------------------------------------
-- Sessões de checkout (anti-duplicidade) e eventos da Stripe (idempotência)
-- ---------------------------------------------------------------------------
create table public.billing_checkout_sessions (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references public.workspaces (id) on delete cascade,
  price_row_id      uuid not null references public.billing_prices (id),
  plan              text not null,
  billing_interval  text not null check (billing_interval in ('month', 'year')),
  stripe_price_id   text not null,
  stripe_session_id text unique,
  url               text,
  status            text not null default 'creating' check (status in ('creating', 'open', 'completed', 'expired', 'failed')),
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  expires_at        timestamptz not null default now() + interval '35 minutes'
);
create unique index billing_checkout_one_open on public.billing_checkout_sessions (workspace_id) where status in ('creating', 'open');

create table public.billing_events (
  event_id       text primary key,               -- evt_… (Stripe)
  type           text not null,
  stripe_created timestamptz not null,
  livemode       boolean not null,
  workspace_id   uuid references public.workspaces (id) on delete set null,
  object_id      text,                           -- sub_/cs_/in_ (diagnóstico; sem dados de cartão)
  status         text not null default 'processing' check (status in ('processing', 'processed', 'ignored', 'failed')),
  attempts       integer not null default 1,
  note           text,
  received_at    timestamptz not null default now(),
  processed_at   timestamptz
);
create index billing_events_ws on public.billing_events (workspace_id, received_at desc);
create index billing_events_failed on public.billing_events (received_at) where status = 'failed';

alter table public.billing_checkout_sessions enable row level security;
alter table public.billing_events enable row level security;
revoke all on public.billing_checkout_sessions, public.billing_events from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Preço: resolvido no banco
-- ---------------------------------------------------------------------------
-- Preço vendável hoje para {plano, intervalo, modo}: versão ATIVA de plano vendável, preço ativo.
create or replace function app.billing_sellable_price(p_plan text, p_interval text, p_livemode boolean)
returns public.billing_prices language sql stable security definer set search_path = '' as $$
  select pr.* from public.billing_prices pr
    join public.billing_plan_versions v on v.id = pr.plan_version_id and v.status = 'active'
    join public.billing_plans p on p.code = v.plan and p.purchasable
   where v.plan = p_plan and pr.billing_interval = p_interval and pr.livemode = p_livemode and pr.active
   limit 1
$$;

-- Qualquer preço já cadastrado (inclusive desativado: assinantes antigos continuam reconhecidos).
create or replace function public.billing_price_lookup(p_stripe_price text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('price_row_id', pr.id, 'plan', v.plan, 'plan_version_id', v.id, 'interval', pr.billing_interval,
                            'amount', pr.unit_amount, 'currency', pr.currency, 'livemode', pr.livemode, 'active', pr.active)
    from public.billing_prices pr join public.billing_plan_versions v on v.id = pr.plan_version_id
   where pr.stripe_price_id = p_stripe_price
$$;

-- ---------------------------------------------------------------------------
-- Checkout
-- ---------------------------------------------------------------------------
-- Retorna {action: 'manage'|'reuse'|'replace'|'create', ...} com o preço resolvido no banco.
create or replace function public.billing_begin_checkout(
  p_workspace uuid, p_user uuid, p_plan text, p_interval text, p_livemode boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.subscriptions; c public.billing_checkout_sessions; v_id uuid; pr public.billing_prices;
begin
  if p_interval not in ('month', 'year') then raise exception 'invalid interval' using errcode = '22023'; end if;
  if not app.can_manage_billing(p_workspace, p_user) then raise exception 'permission denied' using errcode = '42501'; end if;
  pr := app.billing_sellable_price(p_plan, p_interval, p_livemode);
  if pr.id is null then raise exception 'plan unavailable' using errcode = '22023'; end if;
  select * into s from public.subscriptions where workspace_id = p_workspace for update;
  if s.workspace_id is null then raise exception 'workspace not found' using errcode = 'P0002'; end if;
  -- Assinatura vigente: trocar/cancelar pelo gerenciamento, nunca uma segunda compra.
  if s.stripe_subscription_id is not null and s.provider_status in ('active', 'trialing', 'past_due', 'unpaid') then
    return jsonb_build_object('action', 'manage', 'customer_id', s.stripe_customer_id);
  end if;
  update public.billing_checkout_sessions set status = 'expired'
   where workspace_id = p_workspace and status in ('creating', 'open') and expires_at < now();
  select * into c from public.billing_checkout_sessions where workspace_id = p_workspace and status in ('creating', 'open');
  if c.id is not null then
    -- Recuperação de checkout interrompido: mesmo preço → devolve a mesma sessão.
    if c.stripe_price_id = pr.stripe_price_id and c.status = 'open' and c.url is not null then
      return jsonb_build_object('action', 'reuse', 'checkout_id', c.id, 'url', c.url);
    end if;
    if c.stripe_price_id <> pr.stripe_price_id and c.status = 'open' and c.stripe_session_id is not null then
      return jsonb_build_object('action', 'replace', 'checkout_id', c.id, 'session_id', c.stripe_session_id);
    end if;
    -- 'creating' recente: outro clique está abrindo a sessão agora.
    if c.created_at > now() - interval '2 minutes' then raise exception 'checkout in progress' using errcode = '55P03'; end if;
    update public.billing_checkout_sessions set status = 'failed' where id = c.id;
  end if;
  insert into public.billing_checkout_sessions (workspace_id, price_row_id, plan, billing_interval, stripe_price_id, created_by)
  values (p_workspace, pr.id, p_plan, p_interval, pr.stripe_price_id, p_user) returning id into v_id;
  return jsonb_build_object('action', 'create', 'checkout_id', v_id, 'customer_id', s.stripe_customer_id,
                            'price_id', pr.stripe_price_id, 'amount', pr.unit_amount, 'currency', pr.currency);
end $$;

create or replace function public.billing_set_customer(p_workspace uuid, p_customer text)
returns void language plpgsql security definer set search_path = '' as $$
declare v text;
begin
  select stripe_customer_id into v from public.subscriptions where workspace_id = p_workspace for update;
  if v is not null and v <> p_customer then raise exception 'customer mismatch' using errcode = '42501'; end if;
  update public.subscriptions set provider = 'stripe', stripe_customer_id = p_customer where workspace_id = p_workspace;
end $$;

create or replace function public.billing_checkout_update(
  p_checkout uuid, p_status text, p_session text default null, p_url text default null, p_expires_at timestamptz default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.billing_checkout_sessions
     set status = p_status, stripe_session_id = coalesce(p_session, stripe_session_id),
         url = coalesce(p_url, url), expires_at = coalesce(p_expires_at, expires_at)
   where id = p_checkout;
end $$;

create or replace function public.billing_checkout_by_session(p_session text, p_status text)
returns void language sql security definer set search_path = '' as $$
  update public.billing_checkout_sessions set status = p_status
   where stripe_session_id = p_session and status in ('creating', 'open');
$$;

-- ---------------------------------------------------------------------------
-- Eventos (idempotência)
-- ---------------------------------------------------------------------------
-- 'process' | 'skip' (já tratado) | 'busy' (outra entrega em andamento)
create or replace function public.billing_event_begin(
  p_event text, p_type text, p_created timestamptz, p_livemode boolean, p_object text)
returns text language plpgsql security definer set search_path = '' as $$
declare e public.billing_events;
begin
  insert into public.billing_events (event_id, type, stripe_created, livemode, object_id)
  values (p_event, p_type, p_created, p_livemode, p_object)
  on conflict (event_id) do nothing;
  if found then return 'process'; end if;
  select * into e from public.billing_events where event_id = p_event for update;
  if e.status in ('processed', 'ignored') then return 'skip'; end if;
  if e.status = 'processing' and e.received_at > now() - interval '2 minutes' then return 'busy'; end if;
  update public.billing_events set status = 'processing', attempts = attempts + 1, received_at = now() where event_id = p_event;
  return 'process';
end $$;

create or replace function public.billing_event_finish(p_event text, p_status text, p_workspace uuid default null, p_note text default null)
returns void language sql security definer set search_path = '' as $$
  update public.billing_events
     set status = p_status, workspace_id = coalesce(p_workspace, workspace_id), note = left(p_note, 500),
         processed_at = case when p_status in ('processed', 'ignored') then now() else processed_at end
   where event_id = p_event;
$$;

-- ---------------------------------------------------------------------------
-- Estado da assinatura (sempre o LIDO da Stripe; plano e versão derivados do preço no banco)
-- ---------------------------------------------------------------------------
-- Retorna: 'applied' | 'stale' | 'duplicate' (outra vigente) | 'pending' (não paga) | 'unknown_price'
create or replace function public.billing_apply_subscription(
  p_workspace uuid, p_customer text, p_subscription text, p_price text, p_provider_status text,
  p_period_end timestamptz, p_cancel_at_period_end boolean, p_observed_at timestamptz, p_trial_end timestamptz default null)
returns text language plpgsql security definer set search_path = '' as $$
declare s public.subscriptions; v_paid boolean; v_old text; v_plan text; v_version uuid; v_interval text; v_new_plan text;
begin
  select v.plan, v.id, pr.billing_interval into v_plan, v_version, v_interval
    from public.billing_prices pr join public.billing_plan_versions v on v.id = pr.plan_version_id
   where pr.stripe_price_id = p_price;
  if v_plan is null then return 'unknown_price'; end if;
  select * into s from public.subscriptions where workspace_id = p_workspace for update;
  if s.workspace_id is null then raise exception 'workspace not found' using errcode = 'P0002'; end if;
  -- O cliente da Stripe precisa ser o que ESTE workspace criou no checkout (nunca e-mail).
  if s.stripe_customer_id is null or s.stripe_customer_id <> p_customer then
    raise exception 'customer mismatch' using errcode = '42501';
  end if;
  v_paid := p_provider_status in ('active', 'trialing', 'past_due');
  -- Outra assinatura já vigente: não troca (o chamador cancela a nova, se paga).
  if s.stripe_subscription_id is not null and s.stripe_subscription_id <> p_subscription
     and s.provider_status in ('active', 'trialing', 'past_due') then
    return case when v_paid then 'duplicate' else 'stale' end;
  end if;
  -- Leitura mais antiga que a já aplicada (entregas concorrentes/fora de ordem): ignora.
  if s.stripe_subscription_id = p_subscription and s.provider_synced_at is not null and p_observed_at < s.provider_synced_at then
    return 'stale';
  end if;
  -- Não paga e não é o fim da assinatura vigente: registra, não mexe no plano.
  if not v_paid and not coalesce(s.stripe_subscription_id = p_subscription and s.provider_status in ('active', 'trialing', 'past_due'), false) then
    -- Uma assinatura antiga encerrada não sobrescreve o registro de uma compra nova pendente.
    if s.stripe_subscription_id is not null and s.stripe_subscription_id <> p_subscription
       and s.provider_status in ('incomplete') and p_provider_status in ('canceled', 'incomplete_expired', 'unpaid') then
      return 'stale';
    end if;
    update public.subscriptions set provider = 'stripe', stripe_subscription_id = p_subscription, stripe_price_id = p_price,
           billing_interval = v_interval, provider_status = p_provider_status, provider_synced_at = p_observed_at
     where workspace_id = p_workspace;
    return 'pending';
  end if;
  v_old := s.plan;
  v_new_plan := case when v_paid then v_plan else 'starter' end;
  update public.subscriptions
     set provider = 'stripe',
         stripe_subscription_id = p_subscription,
         stripe_price_id = p_price,
         billing_interval = v_interval,
         provider_status = p_provider_status,
         current_period_end = p_period_end,
         cancel_at_period_end = coalesce(p_cancel_at_period_end, false),
         trial_end = p_trial_end,
         provider_synced_at = p_observed_at,
         -- Pago (inclui atraso em carência): plano e VERSÃO do preço contratado. Encerrado: Starter ativo.
         -- Nada é apagado: conteúdo, agendamentos e contas permanecem; só os limites mudam.
         plan = v_new_plan,
         plan_version_id = case when v_paid then v_version else null end,
         status = case when p_provider_status = 'past_due' then 'past_due' else 'active' end
   where workspace_id = p_workspace;
  if v_old is distinct from v_new_plan then
    perform app.audit(p_workspace, 'billing.plan_changed', 'subscription', p_subscription,
      jsonb_build_object('plan', jsonb_build_array(v_old, v_new_plan), 'provider_status', p_provider_status));
  end if;
  return 'applied';
end $$;

create or replace function public.billing_workspace_for_customer(p_customer text)
returns uuid language sql stable security definer set search_path = '' as $$
  select workspace_id from public.subscriptions where stripe_customer_id = p_customer
$$;

-- Reconciliação: assinaturas vinculadas cujo estado não é relido há p_age (ou nunca) e eventos que falharam.
create or replace function public.billing_reconcile_candidates(p_age interval default interval '24 hours', p_limit integer default 100)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('workspace_id', x.workspace_id, 'stripe_subscription_id', x.stripe_subscription_id)), '[]'::jsonb)
    from (select s.workspace_id, s.stripe_subscription_id from public.subscriptions s
           where s.stripe_subscription_id is not null
             and (s.provider_synced_at is null or s.provider_synced_at < now() - p_age
                  or exists (select 1 from public.billing_events e where e.workspace_id = s.workspace_id and e.status = 'failed'
                               and e.received_at > s.provider_synced_at))
           order by s.provider_synced_at nulls first
           limit greatest(1, least(p_limit, 500))) x
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.billing_price_lookup(text)',
    'public.billing_begin_checkout(uuid, uuid, text, text, boolean)',
    'public.billing_set_customer(uuid, text)',
    'public.billing_checkout_update(uuid, text, text, text, timestamptz)',
    'public.billing_checkout_by_session(text, text)',
    'public.billing_event_begin(text, text, timestamptz, boolean, text)',
    'public.billing_event_finish(text, text, uuid, text)',
    'public.billing_apply_subscription(uuid, text, text, text, text, timestamptz, boolean, timestamptz, timestamptz)',
    'public.billing_workspace_for_customer(text)',
    'public.billing_reconcile_candidates(interval, integer)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  execute 'revoke all on function app.billing_sellable_price(text, text, boolean) from public, anon, authenticated';
end $$;
