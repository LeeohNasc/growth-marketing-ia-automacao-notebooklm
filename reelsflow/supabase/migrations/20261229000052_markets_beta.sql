-- Migration 52: mercados e preços por moeda (Brazil first, global ready) + infraestrutura da beta fechada.
--
-- MERCADOS: o preço passa a ser {versão do plano × intervalo × modo × MERCADO}. O plano, os entitlements, as permissões
--   e as cotas continuam na versão do plano: são os MESMOS em qualquer moeda. Nenhuma conversão cambial: cada mercado
--   tem preço fixo próprio. `br` (BRL) ativo; `intl` (USD) só planejado. Novos mercados = 1 linha + preços.
-- PLANO: versão `pro` v3 em RASCUNHO com os números propostos (50 GB, 300 min de transcrição). Nada é ativado aqui.
-- BETA: cadastro só por convite (desligado por padrão), convites, feedback, erros do navegador, recursos experimentais
--   por workspace e métricas (só servidor).
--
-- Validação: supabase/tests/src/markets-beta.test.ts. Reversão: ver bloco "ROLLBACK" no fim (não destrutiva para dados
-- anteriores: nenhuma coluna ou linha existente é removida ou alterada além de receber o mercado 'br').

-- ---------------------------------------------------------------------------
-- Mercados
-- ---------------------------------------------------------------------------
create table public.billing_markets (
  code             text primary key check (code ~ '^[a-z]{2,8}$'),
  name             text not null,
  currency         text not null check (currency ~ '^[a-z]{3}$'),
  default_locale   text not null check (default_locale in ('pt-BR', 'en', 'es')),
  default_timezone text not null,
  status           text not null default 'planned' check (status in ('planned', 'active', 'retired')),
  created_at       timestamptz not null default now(),
  constraint billing_markets_tz check (default_timezone <> '')
);
alter table public.billing_markets enable row level security;
create policy billing_markets_read on public.billing_markets for select to authenticated using (true);
revoke insert, update, delete on public.billing_markets from anon, authenticated;

insert into public.billing_markets (code, name, currency, default_locale, default_timezone, status) values
  ('br',   'Brasil',        'brl', 'pt-BR', 'America/Sao_Paulo', 'active'),
  ('intl', 'Internacional', 'usd', 'en',    'UTC',               'planned');

-- Preço por mercado. Linhas existentes = mercado 'br' (todas as já cadastradas são em BRL ou nenhuma existe).
alter table public.billing_prices add column market text not null default 'br' references public.billing_markets (code);
drop index if exists public.billing_prices_one_active;
create unique index billing_prices_one_active on public.billing_prices (plan_version_id, billing_interval, livemode, market) where active;

create or replace function app.guard_price()
returns trigger language plpgsql set search_path = '' as $$
declare cur text;
begin
  if tg_op = 'UPDATE' and (new.unit_amount, new.currency, new.billing_interval, new.stripe_price_id, new.plan_version_id, new.livemode, new.market)
       is distinct from (old.unit_amount, old.currency, old.billing_interval, old.stripe_price_id, old.plan_version_id, old.livemode, old.market) then
    raise exception 'price rows are immutable; deactivate and insert a new one' using errcode = '55000';
  end if;
  select currency into cur from public.billing_markets where code = new.market;
  if cur is distinct from lower(new.currency) then
    raise exception 'price currency % does not match market % (%)', new.currency, new.market, cur using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists billing_prices_guard on public.billing_prices;
create trigger billing_prices_guard before insert or update on public.billing_prices for each row execute function app.guard_price();

-- Mercado do workspace (vive na assinatura, que o navegador só lê). Trocar de mercado com assinatura vigente é proibido.
alter table public.subscriptions add column market text not null default 'br' references public.billing_markets (code);
create or replace function app.guard_subscription_market()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.market is distinct from old.market and old.stripe_subscription_id is not null
     and old.provider_status in ('active', 'trialing', 'past_due', 'unpaid') then
    raise exception 'cannot change market with a live subscription' using errcode = '55000';
  end if;
  return new;
end $$;
create trigger subscriptions_market_guard before update of market on public.subscriptions
  for each row execute function app.guard_subscription_market();

create or replace function app.billing_sellable_price(p_plan text, p_interval text, p_livemode boolean, p_market text)
returns public.billing_prices language sql stable security definer set search_path = '' as $$
  select pr.* from public.billing_prices pr
    join public.billing_plan_versions v on v.id = pr.plan_version_id and v.status = 'active'
    join public.billing_plans p on p.code = v.plan and p.purchasable
    join public.billing_markets m on m.code = pr.market and m.status = 'active'
   where v.plan = p_plan and pr.billing_interval = p_interval and pr.livemode = p_livemode and pr.active and pr.market = p_market
   limit 1
$$;
-- assinatura antiga (3 argumentos) continua funcionando: mercado brasileiro
create or replace function app.billing_sellable_price(p_plan text, p_interval text, p_livemode boolean)
returns public.billing_prices language sql stable security definer set search_path = '' as $$
  select * from app.billing_sellable_price(p_plan, p_interval, p_livemode, 'br')
$$;

create or replace function public.billing_price_lookup(p_stripe_price text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('price_row_id', pr.id, 'plan', v.plan, 'plan_version_id', v.id, 'interval', pr.billing_interval,
                            'amount', pr.unit_amount, 'currency', pr.currency, 'livemode', pr.livemode, 'active', pr.active,
                            'market', pr.market)
    from public.billing_prices pr join public.billing_plan_versions v on v.id = pr.plan_version_id
   where pr.stripe_price_id = p_stripe_price
$$;

-- Checkout: idêntico ao da migration 22, exceto que o preço é resolvido no mercado do workspace.
create or replace function public.billing_begin_checkout(
  p_workspace uuid, p_user uuid, p_plan text, p_interval text, p_livemode boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.subscriptions; c public.billing_checkout_sessions; v_id uuid; pr public.billing_prices;
begin
  if p_interval not in ('month', 'year') then raise exception 'invalid interval' using errcode = '22023'; end if;
  if not app.can_manage_billing(p_workspace, p_user) then raise exception 'permission denied' using errcode = '42501'; end if;
  select * into s from public.subscriptions where workspace_id = p_workspace for update;
  if s.workspace_id is null then raise exception 'workspace not found' using errcode = 'P0002'; end if;
  pr := app.billing_sellable_price(p_plan, p_interval, p_livemode, s.market);
  if pr.id is null then raise exception 'plan unavailable' using errcode = '22023'; end if;
  if s.stripe_subscription_id is not null and s.provider_status in ('active', 'trialing', 'past_due', 'unpaid') then
    return jsonb_build_object('action', 'manage', 'customer_id', s.stripe_customer_id);
  end if;
  update public.billing_checkout_sessions set status = 'expired'
   where workspace_id = p_workspace and status in ('creating', 'open') and expires_at < now();
  select * into c from public.billing_checkout_sessions where workspace_id = p_workspace and status in ('creating', 'open');
  if c.id is not null then
    if c.stripe_price_id = pr.stripe_price_id and c.status = 'open' and c.url is not null then
      return jsonb_build_object('action', 'reuse', 'checkout_id', c.id, 'url', c.url);
    end if;
    if c.stripe_price_id <> pr.stripe_price_id and c.status = 'open' and c.stripe_session_id is not null then
      return jsonb_build_object('action', 'replace', 'checkout_id', c.id, 'session_id', c.stripe_session_id);
    end if;
    if c.created_at > now() - interval '2 minutes' then raise exception 'checkout in progress' using errcode = '55P03'; end if;
    update public.billing_checkout_sessions set status = 'failed' where id = c.id;
  end if;
  insert into public.billing_checkout_sessions (workspace_id, price_row_id, plan, billing_interval, stripe_price_id, created_by)
  values (p_workspace, pr.id, p_plan, p_interval, pr.stripe_price_id, p_user) returning id into v_id;
  return jsonb_build_object('action', 'create', 'checkout_id', v_id, 'customer_id', s.stripe_customer_id,
                            'price_id', pr.stripe_price_id, 'amount', pr.unit_amount, 'currency', pr.currency, 'market', s.market);
end $$;

-- Versão de plano proposta para a beta brasileira (RASCUNHO; valores comerciais a aprovar).
insert into public.billing_plan_versions (plan, version, status, limits, features, note) values (
  'pro', 3, 'draft',
  jsonb_build_object('seats', 3, 'social_accounts', 8, 'accounts_per_platform', 4, 'workspaces', 1,
                     'storage_bytes', 53687091200, 'video_processing_minutes_month', 300, 'ai_credits_month', 300),
  jsonb_build_object('editor_advanced', true, 'split_screen', true, 'auto_captions', true, 'ai_assistant', true,
                     'ai_clips', true, 'analytics_advanced', true, 'reports_export', true),
  'RASCUNHO Brazil first: R$ 99,90/mês ou R$ 899,10/ano (BRL); futuro US$ 20/US$ 180 (USD). 50 GB e 300 min/mês sob avaliação de margem e capacidade. Assentos/contas: provisórios.')
on conflict (plan, version) do nothing;

-- ---------------------------------------------------------------------------
-- Beta fechada
-- ---------------------------------------------------------------------------
create table app.beta_settings (
  id          boolean primary key default true check (id),
  invite_only boolean not null default false,
  updated_at  timestamptz not null default now()
);
insert into app.beta_settings default values;

create table public.beta_invites (
  email       text primary key check (email = lower(trim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  note        text check (char_length(note) <= 200),
  invited_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz,
  accepted_at timestamptz,
  revoked_at  timestamptz
);
alter table public.beta_invites enable row level security; -- sem políticas: só o servidor (service_role) lê e escreve
revoke all on public.beta_invites from anon, authenticated;

-- Convite válido: convite da beta OU convite de equipe pendente (quem é chamado para um workspace entra).
create or replace function app.beta_invited(p_email text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.beta_invites b where b.email = lower(trim(p_email)) and b.revoked_at is null
                   and (b.expires_at is null or b.expires_at > now()))
      or exists (select 1 from public.workspace_invitations i where i.email = lower(trim(p_email)) and i.revoked_at is null
                   and i.accepted_at is null and i.expires_at > now())
$$;

-- Portão no BANCO (vale para senha, link mágico e OAuth; não dá para contornar chamando a API de Auth direto).
create or replace function app.enforce_beta_invite()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select invite_only from app.beta_settings) and not app.beta_invited(coalesce(new.email, '')) then
    raise exception 'beta: invite required' using errcode = '42501';
  end if;
  update public.beta_invites set accepted_at = coalesce(accepted_at, now()) where email = lower(trim(coalesce(new.email, '')));
  return new;
end $$;
create trigger on_auth_user_beta_gate before insert on auth.users for each row execute function app.enforce_beta_invite();

-- Para a tela de cadastro dar uma mensagem clara (só servidor: não expõe a lista de convites ao navegador).
create or replace function public.beta_signup_allowed(p_email text)
returns boolean language sql stable security definer set search_path = '' as $$
  select not (select invite_only from app.beta_settings) or app.beta_invited(p_email)
$$;
revoke all on function public.beta_signup_allowed(text) from public, anon, authenticated;
grant execute on function public.beta_signup_allowed(text) to service_role;

-- Feedback (bug, ideia, suporte). Cada usuário vê só o que enviou; leitura geral pelo servidor.
create table public.feedback (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  workspace_id uuid references public.workspaces (id) on delete set null,
  kind         text not null check (kind in ('bug', 'ideia', 'suporte', 'outro')),
  message      text not null check (char_length(trim(message)) between 3 and 4000),
  page         text check (char_length(page) <= 500),
  rating       smallint check (rating between 1 and 5),
  status       text not null default 'novo' check (status in ('novo', 'em_analise', 'resolvido', 'descartado')),
  created_at   timestamptz not null default now()
);
create index feedback_created_idx on public.feedback (created_at desc);
alter table public.feedback enable row level security;
create policy feedback_insert on public.feedback for insert to authenticated
  with check (user_id = (select auth.uid()) and status = 'novo'
              and (workspace_id is null or app.has_role(workspace_id, 'viewer')));
create policy feedback_select_own on public.feedback for select to authenticated using (user_id = (select auth.uid()));
revoke update, delete on public.feedback from authenticated;

-- Erros do navegador (monitoramento próprio, sem serviço externo). Só inserção pelo próprio usuário; leitura pelo servidor.
create table public.client_errors (
  id           bigint generated always as identity primary key,
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  workspace_id uuid references public.workspaces (id) on delete set null,
  message      text not null check (char_length(message) between 1 and 1000),
  stack        text check (char_length(stack) <= 8000),
  url          text check (char_length(url) <= 500),
  release      text check (char_length(release) <= 64),
  user_agent   text check (char_length(user_agent) <= 300),
  created_at   timestamptz not null default now()
);
create index client_errors_created_idx on public.client_errors (created_at desc);
create index client_errors_user_idx on public.client_errors (user_id, created_at desc);
alter table public.client_errors enable row level security;
create policy client_errors_insert on public.client_errors for insert to authenticated
  with check (user_id = (select auth.uid()) and (workspace_id is null or app.has_role(workspace_id, 'viewer')));
revoke select, update, delete on public.client_errors from authenticated;

-- Limite por usuário (evita inundar a tabela): 20 feedbacks e 60 erros por hora.
create or replace function app.rate_limit_beta_rows()
returns trigger language plpgsql security definer set search_path = '' as $$
declare n integer; lim integer := case tg_table_name when 'feedback' then 20 else 60 end;
begin
  if tg_table_name = 'feedback' then
    select count(*) into n from public.feedback where user_id = new.user_id and created_at > now() - interval '1 hour';
  else
    select count(*) into n from public.client_errors where user_id = new.user_id and created_at > now() - interval '1 hour';
  end if;
  if n >= lim then raise exception 'rate limited: %', tg_table_name using errcode = '54000'; end if;
  return new;
end $$;
create trigger feedback_rate before insert on public.feedback for each row execute function app.rate_limit_beta_rows();
create trigger client_errors_rate before insert on public.client_errors for each row execute function app.rate_limit_beta_rows();

-- Recursos experimentais liberados por workspace (concedidos só pelo servidor). Somam-se aos recursos do plano.
create table public.workspace_beta_features (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  feature      text not null check (feature = any (app.billing_feature_keys()) or feature ~ '^exp_[a-z0-9_]{2,40}$'),
  granted_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  primary key (workspace_id, feature)
);
alter table public.workspace_beta_features enable row level security;
create policy workspace_beta_features_read on public.workspace_beta_features for select to authenticated
  using (app.has_role(workspace_id, 'viewer'));
revoke insert, update, delete on public.workspace_beta_features from anon, authenticated;

create or replace function app.workspace_features(ws uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((app.workspace_plan_version(ws)).features, '{}'::jsonb)
         || coalesce((select jsonb_object_agg(f.feature, true) from public.workspace_beta_features f where f.workspace_id = ws), '{}'::jsonb)
$$;

-- Métricas da beta por workspace (sem e-mail/nome: só identificadores e números). Só servidor.
create or replace function public.beta_metrics(p_since timestamptz default now() - interval '30 days')
returns table (
  workspace_id uuid, created_at timestamptz, market text, members bigint, storage_bytes bigint,
  uploads bigint, campaigns bigint, published bigint, ai_requests bigint, ai_cost_micros bigint,
  transcribed_seconds bigint, transcribe_cost_micros bigint, feedbacks bigint, client_errors bigint,
  last_activity timestamptz, activated boolean, active_7d boolean)
language sql stable security definer set search_path = '' as $$
  with base as (
    select w.id, w.created_at, coalesce(s.market, 'br') market,
      (select count(*) from public.workspace_members m where m.workspace_id = w.id) members,
      (select coalesce(sum(a.size_bytes), 0)::bigint from public.media_assets a where a.workspace_id = w.id and a.deleted_at is null) storage_bytes,
      (select count(*) from public.media_assets a where a.workspace_id = w.id and a.created_at >= p_since) uploads,
      (select count(*) from public.campaigns c where c.workspace_id = w.id and c.created_at >= p_since) campaigns,
      (select count(*) from public.publication_jobs j where j.workspace_id = w.id and j.status = 'published' and j.created_at >= p_since) published,
      (select count(*) from public.ai_requests r where r.workspace_id = w.id and r.created_at >= p_since) ai_requests,
      (select coalesce(sum(r.cost_micros), 0)::bigint from public.ai_requests r where r.workspace_id = w.id and r.created_at >= p_since) ai_cost_micros,
      (select coalesce(sum(t.billed_seconds), 0)::bigint from public.transcribe_jobs t where t.workspace_id = w.id and t.created_at >= p_since) transcribed_seconds,
      (select coalesce(sum(t.cost_micros), 0)::bigint from public.transcribe_jobs t where t.workspace_id = w.id and t.created_at >= p_since) transcribe_cost_micros,
      (select count(*) from public.feedback f where f.workspace_id = w.id and f.created_at >= p_since) feedbacks,
      (select count(*) from public.client_errors e where e.workspace_id = w.id and e.created_at >= p_since) client_errors,
      greatest((select max(a.created_at) from public.media_assets a where a.workspace_id = w.id),
               (select max(r.created_at) from public.ai_requests r where r.workspace_id = w.id),
               (select max(c.created_at) from public.campaigns c where c.workspace_id = w.id)) last_activity
    from public.workspaces w left join public.subscriptions s on s.workspace_id = w.id
    where not w.is_demo
  )
  select b.id, b.created_at, b.market, b.members, b.storage_bytes, b.uploads, b.campaigns, b.published, b.ai_requests,
         b.ai_cost_micros, b.transcribed_seconds, b.transcribe_cost_micros, b.feedbacks, b.client_errors, b.last_activity,
         -- ativação: enviou um vídeo E criou uma publicação (o fluxo de valor completo)
         (exists (select 1 from public.media_assets a where a.workspace_id = b.id)
          and exists (select 1 from public.campaigns c where c.workspace_id = b.id)) activated,
         coalesce(b.last_activity > now() - interval '7 days', false) active_7d
  from base b
  order by b.created_at
$$;
revoke all on function public.beta_metrics(timestamptz) from public, anon, authenticated;
grant execute on function public.beta_metrics(timestamptz) to service_role;

-- ROLLBACK (manual, só com autorização; não remove dados anteriores à migration):
--   drop function public.beta_metrics(timestamptz); drop table public.workspace_beta_features; (recriar app.workspace_features da mig 21)
--   drop table public.client_errors, public.feedback; drop function app.rate_limit_beta_rows();
--   drop trigger on_auth_user_beta_gate on auth.users; drop function app.enforce_beta_invite(), public.beta_signup_allowed(text), app.beta_invited(text);
--   drop table public.beta_invites, app.beta_settings;
--   delete from public.billing_plan_versions where plan = 'pro' and version = 3 and status = 'draft';
--   recriar billing_begin_checkout/billing_price_lookup/guard_price da mig 22/21; drop function app.billing_sellable_price(text,text,boolean,text);
--   drop trigger subscriptions_market_guard on public.subscriptions; alter table public.subscriptions drop column market;
--   drop index billing_prices_one_active; alter table public.billing_prices drop column market;
--   create unique index billing_prices_one_active on public.billing_prices (plan_version_id, billing_interval, livemode) where active;
--   drop table public.billing_markets;
