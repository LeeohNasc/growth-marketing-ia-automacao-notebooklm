-- 70: CEO Dashboard V3 — governança das ações administrativas e leitura consolidada.
--
-- Modelo híbrido: indicadores continuam somente leitura; ações administrativas passam por funções específicas,
-- cada uma com: a mesma porta da 67 (administrador único ativo + sessão aal2), justificativa obrigatória,
-- confirmação explícita, segundo fator verificado há no máximo 15 minutos (ações sensíveis), registro em
-- app.admin_actions (responsável, data, estado anterior/posterior sem segredos) e reversão quando aplicável.
-- Nada aqui concede acesso a tabelas, arquivos ou conteúdos privados; o navegador nunca usa a service role.
--
-- Pausa de emergência (workspace, conta ou integração inteira) reaproveita as MESMAS marcações que o worker já
-- respeita (workspaces.queue_paused, social_accounts.paused) — o worker v10 não muda. Enquanto houver pausa
-- administrativa, o cliente não consegue retirá-la (gatilho). Na retomada, publicações que passaram do prazo vão
-- para revisão pela regra existente (sem rajada) e a regra de uma publicação em andamento por conta continua valendo.
--
-- Não altera: planos, preços, assinaturas, cobranças, limites de clientes, migrations 65–68.
--
-- ROLLBACK (em ordem):
--   drop function public.platform_admin_v3(integer, text, integer);
--   drop function public.admin_hold_create(text, uuid, text, text, text); drop function public.admin_hold_release(uuid, text, text);
--   drop function public.admin_triage_set(text, uuid, text, text, text); drop function public.admin_set_alert_levels(smallint[], text);
--   drop function public.admin_fixed_cost_add(text, text, bigint, text, boolean, text, text);
--   drop function public.admin_fixed_cost_end(uuid, text);
--   drop trigger workspaces_admin_hold on public.workspaces; drop trigger social_accounts_admin_hold on public.social_accounts;
--   drop function app.guard_admin_hold(); drop function app.admin_guard(boolean); drop function app.admin_mfa_recent(integer);
--   drop function app.admin_log(text, text, text, text, jsonb, jsonb);
--   drop function app.account_held_elsewhere(uuid, uuid);
--   (reativar antes as contas/filas pausadas por app.admin_holds ativos) alter table public.workspaces drop column admin_hold_at;
--   alter table public.social_accounts drop column admin_hold_at;
--   drop table app.admin_holds, app.feedback_triage, app.admin_fixed_costs, app.admin_settings, app.admin_actions;

-- ---------------------------------------------------------------------------
-- 1. Registro das ações administrativas
-- ---------------------------------------------------------------------------
create table app.admin_actions (
  id            bigint generated always as identity primary key,
  at            timestamptz not null default now(),
  actor         uuid not null,
  action        text not null,
  target_type   text not null,
  target_ref    text,
  justification text not null check (char_length(justification) between 1 and 1000),
  before        jsonb not null default '{}'::jsonb,
  after         jsonb not null default '{}'::jsonb
);
create index admin_actions_at_idx on app.admin_actions (at desc);
alter table app.admin_actions enable row level security;
revoke all on app.admin_actions from public, anon, authenticated;

create or replace function app.admin_log(p_action text, p_target_type text, p_target_ref text, p_justification text, p_before jsonb, p_after jsonb)
returns bigint language sql volatile security definer set search_path = '' as $$
  insert into app.admin_actions (actor, action, target_type, target_ref, justification, before, after)
  values ((select auth.uid()), p_action, p_target_type, p_target_ref, p_justification, coalesce(p_before, '{}'), coalesce(p_after, '{}'))
  returning id
$$;
revoke all on function app.admin_log(text, text, text, text, jsonb, jsonb) from public, anon, authenticated;

-- Segundo fator verificado há no máximo N minutos (claim amr do JWT do Supabase).
create or replace function app.admin_mfa_recent(p_minutes integer default 15)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end) e
     where e ->> 'method' in ('totp', 'mfa/totp')
       and (e ->> 'timestamp') ~ '^[0-9]+$'
       and (e ->> 'timestamp')::bigint >= extract(epoch from now())::bigint - p_minutes * 60)
$$;

-- Porta das ações: administrador (67) e, se sensível, segundo fator recente.
create or replace function app.admin_guard(p_sensitive boolean)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not app.is_platform_admin() then
    raise exception 'not found' using errcode = '42501';
  end if;
  if p_sensitive and not app.admin_mfa_recent(15) then
    raise exception 'reauth required' using errcode = '28000';
  end if;
end $$;
revoke all on function app.admin_guard(boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Pausas administrativas de emergência
-- ---------------------------------------------------------------------------
alter table public.workspaces add column admin_hold_at timestamptz;
alter table public.social_accounts add column admin_hold_at timestamptz;
-- (as permissões de coluna do cliente não incluem admin_hold_at: ele não consegue gravá-la)

create table app.admin_holds (
  id             uuid primary key default gen_random_uuid(),
  scope          text not null check (scope in ('workspace', 'account', 'provider')),
  workspace_id   uuid references public.workspaces (id) on delete cascade,
  account_id     uuid references public.social_accounts (id) on delete cascade,
  provider       text check (provider in ('zernio', 'native')),
  reason         text not null,
  was_paused     boolean not null default false,
  affected       uuid[] not null default '{}',   -- contas que ESTA pausa pausou (só escopo integração)
  created_at     timestamptz not null default now(),
  created_by     uuid not null,
  released_at    timestamptz,
  released_by    uuid,
  release_reason text,
  check ((scope = 'workspace' and workspace_id is not null and account_id is null and provider is null)
      or (scope = 'account' and account_id is not null and workspace_id is null and provider is null)
      or (scope = 'provider' and provider is not null and workspace_id is null and account_id is null))
);
create unique index admin_holds_one_active on app.admin_holds (scope, coalesce(workspace_id::text, account_id::text, provider)) where released_at is null;
alter table app.admin_holds enable row level security;
revoke all on app.admin_holds from public, anon, authenticated;

-- O cliente não retira uma pausa administrativa; só as funções administrativas (marcador local da transação).
create or replace function app.guard_admin_hold()
returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('zellon.admin_op', true), '') = '1' then return new; end if;
  if new.admin_hold_at is distinct from old.admin_hold_at then
    raise exception 'administrative hold is managed by the platform' using errcode = '42501';
  end if;
  if old.admin_hold_at is not null then
    if tg_table_name = 'workspaces' and old.queue_paused and not new.queue_paused then
      raise exception 'workspace queue under administrative hold' using errcode = '42501';
    end if;
    if tg_table_name = 'social_accounts' and old.paused and not new.paused then
      raise exception 'account under administrative hold' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger workspaces_admin_hold before update on public.workspaces for each row execute function app.guard_admin_hold();
create trigger social_accounts_admin_hold before update on public.social_accounts for each row execute function app.guard_admin_hold();

-- Conta ainda coberta por outra pausa ativa (conta ou integração), além da pausa p_except.
create or replace function app.account_held_elsewhere(p_account uuid, p_except uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from app.admin_holds h where h.released_at is null and h.id <> p_except
                   and ((h.scope = 'account' and h.account_id = p_account) or (h.scope = 'provider' and p_account = any (h.affected))))
$$;
revoke all on function app.account_held_elsewhere(uuid, uuid) from public, anon, authenticated;

create or replace function public.admin_hold_create(p_scope text, p_target uuid, p_provider text, p_justification text, p_confirm text)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid; v_was boolean := false; v_aff uuid[] := '{}'; v_ref text; v_jobs integer;
begin
  perform app.admin_guard(true);
  if coalesce(p_confirm, '') <> 'PAUSAR' then raise exception 'confirmation required' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_justification, ''))) < 15 then raise exception 'justification required' using errcode = '22023'; end if;
  perform set_config('zellon.admin_op', '1', true);

  if p_scope = 'workspace' then
    select queue_paused into v_was from public.workspaces where id = p_target and not is_demo for update;
    if not found then raise exception 'not found' using errcode = 'P0002'; end if;
    update public.workspaces set queue_paused = true, admin_hold_at = now() where id = p_target;
    v_ref := p_target::text;
    insert into app.admin_holds (scope, workspace_id, reason, was_paused, created_by)
    values ('workspace', p_target, btrim(p_justification), v_was, (select auth.uid())) returning id into v_id;
  elsif p_scope = 'account' then
    select paused into v_was from public.social_accounts where id = p_target for update;
    if not found then raise exception 'not found' using errcode = 'P0002'; end if;
    update public.social_accounts set paused = true, admin_hold_at = coalesce(admin_hold_at, now()) where id = p_target;
    v_ref := p_target::text;
    insert into app.admin_holds (scope, account_id, reason, was_paused, created_by)
    values ('account', p_target, btrim(p_justification), v_was, (select auth.uid())) returning id into v_id;
  elsif p_scope = 'provider' then
    if p_provider not in ('zernio', 'native') then raise exception 'invalid provider' using errcode = '22023'; end if;
    with upd as (
      update public.social_accounts set paused = true, admin_hold_at = coalesce(admin_hold_at, now())
       where provider = p_provider and not paused and status <> 'disconnected' returning id)
    select coalesce(array_agg(id), '{}') into v_aff from upd;
    v_ref := p_provider;
    insert into app.admin_holds (scope, provider, reason, affected, created_by)
    values ('provider', p_provider, btrim(p_justification), v_aff, (select auth.uid())) returning id into v_id;
  else
    raise exception 'invalid scope' using errcode = '22023';
  end if;

  select count(*) into v_jobs from public.publication_jobs j
   where j.status in ('scheduled', 'queued', 'failed_retryable')
     and ((p_scope = 'workspace' and j.workspace_id = p_target) or (p_scope = 'account' and j.social_account_id = p_target)
       or (p_scope = 'provider' and j.social_account_id = any (v_aff)));
  perform app.admin_log('hold.create', p_scope, v_ref, btrim(p_justification),
                        jsonb_build_object('paused_before', v_was),
                        jsonb_build_object('hold', v_id, 'accounts_paused', cardinality(v_aff), 'pending_jobs_affected', v_jobs));
  return v_id;
end $$;

create or replace function public.admin_hold_release(p_hold uuid, p_justification text, p_confirm text)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare h app.admin_holds; v_restored integer := 0; a uuid;
begin
  perform app.admin_guard(true);
  if coalesce(p_confirm, '') <> 'RETOMAR' then raise exception 'confirmation required' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_justification, ''))) < 15 then raise exception 'justification required' using errcode = '22023'; end if;
  select * into h from app.admin_holds where id = p_hold and released_at is null for update;
  if h.id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  perform set_config('zellon.admin_op', '1', true);
  update app.admin_holds set released_at = now(), released_by = (select auth.uid()), release_reason = btrim(p_justification) where id = h.id;

  if h.scope = 'workspace' then
    update public.workspaces set admin_hold_at = null, queue_paused = case when h.was_paused then queue_paused else false end where id = h.workspace_id;
    v_restored := 1;
  elsif h.scope = 'account' then
    if not app.account_held_elsewhere(h.account_id, h.id) then
      update public.social_accounts set admin_hold_at = null, paused = case when h.was_paused then paused else false end where id = h.account_id;
      v_restored := 1;
    end if;
  else
    foreach a in array h.affected loop
      if not app.account_held_elsewhere(a, h.id) then
        update public.social_accounts set admin_hold_at = null, paused = false where id = a;
        v_restored := v_restored + 1;
      end if;
    end loop;
  end if;
  perform app.admin_log('hold.release', h.scope, coalesce(h.workspace_id::text, h.account_id::text, h.provider), btrim(p_justification),
                        jsonb_build_object('hold', h.id, 'since', h.created_at), jsonb_build_object('restored', v_restored));
end $$;

-- ---------------------------------------------------------------------------
-- 3. Triagem de feedbacks (sem alterar o conteúdo original do cliente)
-- ---------------------------------------------------------------------------
create table app.feedback_triage (
  source     text not null check (source in ('rating', 'support', 'nps')),
  item_id    uuid not null,
  status     text not null default 'recebido' check (status in ('recebido', 'em_analise', 'planejada', 'em_desenvolvimento', 'resolvido', 'arquivado')),
  priority   text not null default 'media' check (priority in ('baixa', 'media', 'alta', 'critica')),
  note       text check (char_length(note) <= 1000),
  updated_at timestamptz not null default now(),
  updated_by uuid not null,
  primary key (source, item_id)
);
alter table app.feedback_triage enable row level security;
revoke all on app.feedback_triage from public, anon, authenticated;

create or replace function public.admin_triage_set(p_source text, p_item uuid, p_status text, p_priority text, p_note text)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_before jsonb;
begin
  perform app.admin_guard(false);
  if not ((p_source = 'rating' and exists (select 1 from public.product_ratings where id = p_item))
       or (p_source = 'support' and exists (select 1 from public.feedback where id = p_item))
       or (p_source = 'nps' and exists (select 1 from public.nps_responses where id = p_item))) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  select jsonb_build_object('status', status, 'priority', priority) into v_before from app.feedback_triage where source = p_source and item_id = p_item;
  insert into app.feedback_triage (source, item_id, status, priority, note, updated_by)
  values (p_source, p_item, p_status, p_priority, nullif(btrim(p_note), ''), (select auth.uid()))
  on conflict (source, item_id) do update set status = excluded.status, priority = excluded.priority, note = excluded.note,
    updated_at = now(), updated_by = excluded.updated_by;
  perform app.admin_log('feedback.triage', p_source, p_item::text, 'triagem de feedback',
                        coalesce(v_before, jsonb_build_object('status', 'recebido')), jsonb_build_object('status', p_status, 'priority', p_priority));
end $$;

-- ---------------------------------------------------------------------------
-- 4. Configurações: limites de alerta e custos fixos declarados pelo fundador
-- ---------------------------------------------------------------------------
create table app.admin_settings (
  id           smallint primary key default 1 check (id = 1),
  alert_levels smallint[] not null default '{70,85,95}',
  updated_at   timestamptz not null default now(),
  updated_by   uuid
);
insert into app.admin_settings (id) values (1) on conflict do nothing;
alter table app.admin_settings enable row level security;
revoke all on app.admin_settings from public, anon, authenticated;

create or replace function public.admin_set_alert_levels(p_levels smallint[], p_justification text)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_old smallint[];
begin
  perform app.admin_guard(false);
  if cardinality(p_levels) <> 3 or p_levels[1] < 1 or p_levels[3] > 100 or not (p_levels[1] < p_levels[2] and p_levels[2] < p_levels[3]) then
    raise exception 'invalid levels' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_justification, ''))) < 5 then raise exception 'justification required' using errcode = '22023'; end if;
  select alert_levels into v_old from app.admin_settings where id = 1;
  update app.admin_settings set alert_levels = p_levels, updated_at = now(), updated_by = (select auth.uid()) where id = 1;
  perform app.admin_log('settings.alert_levels', 'settings', 'alert_levels', btrim(p_justification), to_jsonb(v_old), to_jsonb(p_levels));
end $$;

create table app.admin_fixed_costs (
  id           uuid primary key default gen_random_uuid(),
  vendor       text not null check (vendor in ('supabase', 'vercel', 'zernio', 'cloudflare_r2', 'asaas', 'groq', 'resend', 'dominio', 'outro')),
  description  text not null check (char_length(description) between 2 and 120),
  amount_cents bigint not null check (amount_cents > 0 and amount_cents < 100000000),
  currency     text not null check (currency in ('brl', 'usd')),
  confirmed    boolean not null,          -- true: fatura/contrato; false: estimativa (sempre exibida como estimada)
  source_note  text check (char_length(source_note) <= 200),
  created_at   timestamptz not null default now(),
  created_by   uuid not null,
  ended_at     timestamptz
);
alter table app.admin_fixed_costs enable row level security;
revoke all on app.admin_fixed_costs from public, anon, authenticated;

create or replace function public.admin_fixed_cost_add(p_vendor text, p_description text, p_amount_cents bigint, p_currency text, p_confirmed boolean, p_source text, p_justification text)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform app.admin_guard(false);
  if char_length(btrim(coalesce(p_justification, ''))) < 5 then raise exception 'justification required' using errcode = '22023'; end if;
  insert into app.admin_fixed_costs (vendor, description, amount_cents, currency, confirmed, source_note, created_by)
  values (p_vendor, btrim(p_description), p_amount_cents, p_currency, p_confirmed, nullif(btrim(p_source), ''), (select auth.uid())) returning id into v_id;
  perform app.admin_log('cost.add', 'fixed_cost', v_id::text, btrim(p_justification), '{}',
                        jsonb_build_object('vendor', p_vendor, 'amount_cents', p_amount_cents, 'currency', p_currency, 'confirmed', p_confirmed));
  return v_id;
end $$;

create or replace function public.admin_fixed_cost_end(p_id uuid, p_justification text)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare c app.admin_fixed_costs;
begin
  perform app.admin_guard(false);
  if char_length(btrim(coalesce(p_justification, ''))) < 5 then raise exception 'justification required' using errcode = '22023'; end if;
  update app.admin_fixed_costs set ended_at = now() where id = p_id and ended_at is null returning * into c;
  if c.id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  perform app.admin_log('cost.end', 'fixed_cost', p_id::text, btrim(p_justification),
                        jsonb_build_object('vendor', c.vendor, 'amount_cents', c.amount_cents, 'currency', c.currency), jsonb_build_object('ended', true));
end $$;

revoke all on function public.admin_hold_create(text, uuid, text, text, text) from public, anon;
revoke all on function public.admin_hold_release(uuid, text, text) from public, anon;
revoke all on function public.admin_triage_set(text, uuid, text, text, text) from public, anon;
revoke all on function public.admin_set_alert_levels(smallint[], text) from public, anon;
revoke all on function public.admin_fixed_cost_add(text, text, bigint, text, boolean, text, text) from public, anon;
revoke all on function public.admin_fixed_cost_end(uuid, text) from public, anon;
grant execute on function public.admin_hold_create(text, uuid, text, text, text) to authenticated;
grant execute on function public.admin_hold_release(uuid, text, text) to authenticated;
grant execute on function public.admin_triage_set(text, uuid, text, text, text) to authenticated;
grant execute on function public.admin_set_alert_levels(smallint[], text) to authenticated;
grant execute on function public.admin_fixed_cost_add(text, text, bigint, text, boolean, text, text) to authenticated;
grant execute on function public.admin_fixed_cost_end(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Leitura consolidada da V3 (financeiro, clientes, satisfação, segurança, pausas, configurações)
-- ---------------------------------------------------------------------------
create or replace function public.platform_admin_v3(p_days integer default 30, p_category text default null, p_stars integer default null)
returns jsonb language plpgsql volatile security definer set search_path = '' set jit = off as $$
declare
  v_uid uuid := (select auth.uid());
  v_days integer := case when p_days in (7, 30, 90) then p_days else 30 end;
  v_from timestamptz;
  v_cat text := case when p_category = any (app.rating_categories()) then p_category end;
  v_stars integer := case when p_stars between 1 and 5 then p_stars end;
  r jsonb;
begin
  if v_uid is null or not app.is_platform_admin() then
    raise exception 'not found' using errcode = '42501';
  end if;
  insert into app.platform_admin_access_log (user_id, view) values (v_uid, 'v3_' || v_days || 'd');
  v_from := now() - make_interval(days => v_days);

  with real_ws as (select id, name, created_at, admin_hold_at, queue_paused from public.workspaces where not is_demo),
  subs as (
    select s.workspace_id, s.plan, s.status, s.trial_end, s.updated_at, s.cancel_at_period_end,
           coalesce(pa.unit_amount, ps.unit_amount) unit_amount, coalesce(pa.billing_interval, ps.billing_interval, s.billing_interval) intv,
           coalesce(pa.livemode, ps.livemode, false) livemode
      from public.subscriptions s join real_ws w on w.id = s.workspace_id
      left join public.billing_prices pa on pa.id = s.asaas_price_row_id
      left join public.billing_prices ps on ps.stripe_price_id = s.stripe_price_id and s.asaas_price_row_id is null
  ),
  pay as (
    select p.status, p.value_cents, coalesce(p.net_value_cents, p.value_cents) net, p.livemode, p.due_date, coalesce(p.paid_at, p.due_date) paid_on, p.updated_at
      from public.billing_payments p join real_ws w on w.id = p.workspace_id
  ),
  rat as (
    select r.* from public.product_ratings r left join public.workspaces w on w.id = r.workspace_id
     where (w.id is null or not w.is_demo)
  ),
  ratp as (select * from rat where created_at >= v_from and (v_cat is null or category = v_cat) and (v_stars is null or stars = v_stars)),
  npsp as (
    select n.* from public.nps_responses n left join public.workspaces w on w.id = n.workspace_id
     where (w.id is null or not w.is_demo) and n.created_at >= v_from
  ),
  wsacc as (
    select a.workspace_id, jsonb_agg(jsonb_build_object('id', a.id, 'platform', a.platform, 'status', a.status, 'paused', a.paused,
                                                         'held', a.admin_hold_at is not null) order by a.platform) accounts
      from public.social_accounts a join real_ws w on w.id = a.workspace_id where a.status <> 'disconnected' group by a.workspace_id
  ),
  wsused as (
    select m.workspace_id, sum(m.size_bytes) bytes from public.media_assets m join real_ws w on w.id = m.workspace_id
     where m.deleted_at is null group by m.workspace_id
  )
  select jsonb_build_object(
    'generated_at', now(),
    'period_days', v_days,
    'finance', jsonb_build_object(
      'paying', (select count(*) from subs where status in ('active', 'past_due') and livemode),
      'received_month_real_cents', (select coalesce(sum(net), 0) from pay where livemode and status in ('RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH') and paid_on >= date_trunc('month', now())::date),
      'received_period_real', (select jsonb_build_object('n', count(*), 'gross', coalesce(sum(value_cents), 0), 'net', coalesce(sum(net), 0)) from pay
                                where livemode and status in ('RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH') and paid_on >= v_from::date),
      'received_period_test', (select jsonb_build_object('n', count(*), 'gross', coalesce(sum(value_cents), 0), 'net', coalesce(sum(net), 0)) from pay
                                where not livemode and status in ('RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH') and paid_on >= v_from::date),
      'pending_real', (select jsonb_build_object('n', count(*), 'cents', coalesce(sum(value_cents), 0)) from pay where livemode and status = 'PENDING'),
      'overdue_real', (select jsonb_build_object('n', count(*), 'cents', coalesce(sum(value_cents), 0)) from pay where livemode and status = 'OVERDUE'),
      'refunded_period_real', (select jsonb_build_object('n', count(*), 'cents', coalesce(sum(value_cents), 0)) from pay where livemode and status like 'REFUND%' and updated_at >= v_from),
      'test_payments_total', (select count(*) from pay where not livemode),
      'monthly', (select coalesce(jsonb_agg(jsonb_build_object(
            'month', m::date,
            'received_real', (select coalesce(sum(net), 0) from pay where livemode and status in ('RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH') and paid_on >= m::date and paid_on < (m + interval '1 month')::date),
            'received_test', (select coalesce(sum(net), 0) from pay where not livemode and status in ('RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH') and paid_on >= m::date and paid_on < (m + interval '1 month')::date),
            'ai_micros', (select coalesce(sum(x.cost_micros), 0) from public.ai_requests x where x.created_at >= m and x.created_at < m + interval '1 month')
                       + (select coalesce(sum(t.cost_micros), 0) from public.transcribe_jobs t where t.created_at >= m and t.created_at < m + interval '1 month')
          ) order by m), '[]'::jsonb)
          from generate_series(date_trunc('month', now()) - interval '5 months', date_trunc('month', now()), interval '1 month') m),
      'fixed_costs', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'vendor', c.vendor, 'description', c.description, 'amount_cents', c.amount_cents,
                                                                    'currency', c.currency, 'confirmed', c.confirmed, 'source', c.source_note, 'since', c.created_at) order by c.vendor), '[]'::jsonb)
                       from app.admin_fixed_costs c where c.ended_at is null)
    ),
    'clients', jsonb_build_object(
      'active_users_30d', (select count(distinct u.id) from auth.users u join public.workspace_members m on m.user_id = u.id join real_ws w on w.id = m.workspace_id
                            where u.last_sign_in_at > now() - interval '30 days'),
      'trialing', (select count(*) from subs where trial_end > now() and status = 'active'),
      'canceled_period', (select count(*) from subs where status = 'canceled' and updated_at >= v_from),
      'canceled_period_paying', (select count(*) from subs where status = 'canceled' and livemode and updated_at >= v_from),
      'cancel_scheduled', (select count(*) from subs where cancel_at_period_end and status = 'active'),
      'workspaces', (select coalesce(jsonb_agg(x order by (x->>'bytes')::bigint desc nulls last, x->>'name'), '[]'::jsonb) from (
          select jsonb_build_object('id', w.id, 'name', w.name, 'plan', s.plan, 'paying', coalesce(s.livemode and s.status in ('active', 'past_due'), false),
                   'bytes', coalesce(u.bytes, 0), 'accounts', coalesce(a.accounts, '[]'::jsonb), 'held', w.admin_hold_at is not null, 'queue_paused', w.queue_paused) x
            from real_ws w left join subs s on s.workspace_id = w.id left join wsacc a on a.workspace_id = w.id left join wsused u on u.workspace_id = w.id
           order by coalesce(u.bytes, 0) desc, w.name limit 100) t)
    ),
    'satisfaction', jsonb_build_object(
      'filters', jsonb_build_object('category', v_cat, 'stars', v_stars),
      'n', (select count(*) from ratp),
      'avg', (select round(avg(stars), 2) from ratp),
      'satisfied', (select count(*) filter (where stars >= 4) from ratp),
      'distribution', (select jsonb_build_object('1', count(*) filter (where stars = 1), '2', count(*) filter (where stars = 2), '3', count(*) filter (where stars = 3),
                                                 '4', count(*) filter (where stars = 4), '5', count(*) filter (where stars = 5)) from ratp),
      'weekly', (select coalesce(jsonb_agg(jsonb_build_object('week', wk::date, 'n', coalesce(c.n, 0), 'avg', c.a) order by wk), '[]'::jsonb)
          from generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '7 days') wk
          left join (select date_trunc('week', created_at) w, count(*) n, round(avg(stars), 2) a from rat
                      where (v_cat is null or category = v_cat) and (v_stars is null or stars = v_stars) group by 1) c on c.w = wk),
      'categories', (select coalesce(jsonb_agg(jsonb_build_object('category', category, 'n', n, 'avg', a, 'positive', pos, 'negative', neg) order by n desc), '[]'::jsonb)
          from (select category, count(*) n, round(avg(stars), 2) a, count(*) filter (where stars >= 4) pos, count(*) filter (where stars <= 2) neg
                  from ratp where category is not null group by category) c),
      'recent', (select coalesce(jsonb_agg(x order by x->>'created_at' desc), '[]'::jsonb) from (
          select jsonb_build_object('id', r.id, 'stars', r.stars, 'category', r.category, 'liked', r.liked, 'improve', r.improve, 'problem', r.problem,
                   'wish', r.wish, 'source', r.source, 'created_at', r.created_at, 'status', coalesce(t.status, 'recebido'), 'priority', coalesce(t.priority, 'media'), 'note', t.note) x
            from ratp r left join app.feedback_triage t on t.source = 'rating' and t.item_id = r.id
           order by r.created_at desc limit 30) q),
      'triage', (select coalesce(jsonb_object_agg(st, n), '{}'::jsonb) from (
          select coalesce(t.status, 'recebido') st, count(*) n from rat r left join app.feedback_triage t on t.source = 'rating' and t.item_id = r.id group by 1) q),
      'nps', (select jsonb_build_object('n', count(*), 'promoters', count(*) filter (where score >= 9), 'passives', count(*) filter (where score between 7 and 8),
                                        'detractors', count(*) filter (where score <= 6),
                                        'score', case when count(*) > 0 then round((count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) * 100.0 / count(*)) end) from npsp),
      'nps_recent', (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'score', n.score, 'comment', n.comment, 'created_at', n.created_at) order by n.created_at desc), '[]'::jsonb)
                      from (select * from npsp where comment is not null order by created_at desc limit 10) n),
      'support', (select coalesce(jsonb_agg(x order by x->>'created_at' desc), '[]'::jsonb) from (
          select jsonb_build_object('id', f.id, 'kind', f.kind, 'message', f.message, 'created_at', f.created_at,
                   'status', coalesce(t.status, 'recebido'), 'priority', coalesce(t.priority, 'media')) x
            from public.feedback f left join public.workspaces w on w.id = f.workspace_id
            left join app.feedback_triage t on t.source = 'support' and t.item_id = f.id
           where (w.id is null or not w.is_demo) and f.created_at >= v_from
           order by f.created_at desc limit 20) q)
    ),
    'security', jsonb_build_object(
      'admins_active', (select count(*) from app.platform_admins where revoked_at is null),
      'admin_role_changes', (select coalesce(jsonb_agg(jsonb_build_object('at', a.at, 'action', a.action) order by a.at desc), '[]'::jsonb)
                              from (select * from app.platform_admin_audit order by at desc limit 10) a),
      'admin_actions', (select coalesce(jsonb_agg(jsonb_build_object('at', a.at, 'action', a.action, 'target_type', a.target_type, 'justification', a.justification,
                                                                      'before', a.before, 'after', a.after) order by a.at desc), '[]'::jsonb)
                         from (select * from app.admin_actions order by at desc limit 30) a),
      'admin_views_24h', (select count(*) from app.platform_admin_access_log where at > now() - interval '24 hours'),
      'account_deletions_period', (select count(*) from app.account_deletions where deleted_at >= v_from),
      'mfa_recent', app.admin_mfa_recent(15)
    ),
    'holds', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', h.id, 'scope', h.scope, 'provider', h.provider, 'reason', h.reason, 'created_at', h.created_at,
          'workspace', coalesce(w.name, wa.name), 'platform', a.platform, 'accounts_paused', cardinality(h.affected)) order by h.created_at desc), '[]'::jsonb)
        from app.admin_holds h
        left join public.workspaces w on w.id = h.workspace_id
        left join public.social_accounts a on a.id = h.account_id
        left join public.workspaces wa on wa.id = a.workspace_id
       where h.released_at is null),
    'publications', jsonb_build_object(
      'processing', (select jsonb_build_object('n', count(*),
                       'avg_s', round(avg(extract(epoch from finished_at - started_at))),
                       'p95_s', round(percentile_cont(0.95) within group (order by extract(epoch from finished_at - started_at))::numeric))
                      from public.publication_attempts t join real_ws w on w.id = t.workspace_id
                     where t.outcome = 'published' and t.finished_at is not null and t.started_at >= v_from),
      'held_jobs', (select count(*) from public.publication_jobs j join public.social_accounts a on a.id = j.social_account_id
                     join public.workspaces w on w.id = j.workspace_id
                    where j.status in ('scheduled', 'queued', 'failed_retryable') and (a.admin_hold_at is not null or w.admin_hold_at is not null))
    ),
    'settings', (select jsonb_build_object('alert_levels', s.alert_levels, 'updated_at', s.updated_at) from app.admin_settings s where s.id = 1)
  ) into r;
  return r;
end $$;
revoke all on function public.platform_admin_v3(integer, text, integer) from public, anon;
grant execute on function public.platform_admin_v3(integer, text, integer) to authenticated;
