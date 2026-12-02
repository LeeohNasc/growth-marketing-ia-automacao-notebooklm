-- Rollback da migration 20261203000021_billing_catalog_quotas.sql
-- Restaura as funções da migration 5 e remove catálogo, preços, ledger e gatilhos.
-- ATENÇÃO: só é seguro se nenhum workspace estiver num plano novo (business/premium):
--   select plan, count(*) from public.subscriptions group by plan;
-- O histórico de consumo (usage_ledger) e as versões do catálogo são perdidos (auditoria em audit_logs permanece).
begin;
do $$ begin
  if exists (select 1 from public.subscriptions where plan not in ('starter', 'pro', 'agency')) then
    raise exception 'há workspaces em planos novos; migre-os antes do rollback';
  end if;
end $$;

drop trigger if exists publication_jobs_quota on public.publication_jobs;
drop trigger if exists publication_jobs_quota_release on public.publication_jobs;
drop trigger if exists media_assets_upload_quota on public.media_assets;
drop trigger if exists workspace_invitations_lock_seats on public.workspace_invitations;
drop trigger if exists subscriptions_guard_limits on public.subscriptions;
drop trigger if exists subscriptions_audit_entitlements on public.subscriptions;

drop function if exists app.track_publication_quota();
drop function if exists app.release_publication_quota();
drop function if exists app.track_upload_quota();
drop function if exists app.lock_seats();
drop function if exists app.guard_subscription_limits();
drop function if exists app.audit_subscription_change();
drop function if exists app.audit_billing_catalog() cascade;
drop function if exists public.quota_reserve(uuid, text, bigint, text, interval, date, boolean);
drop function if exists public.quota_commit(uuid, text, text, bigint, date);
drop function if exists public.quota_release(uuid, text, text, boolean);
drop function if exists public.workspace_entitlements(uuid);
drop function if exists public.billing_catalog(boolean);
drop function if exists public.billing_activate_plan_version(uuid);
drop function if exists app.quota_used(uuid, text, date);
drop function if exists app.quota_period(uuid, timestamptz);
drop function if exists app.has_feature(uuid, text);
drop function if exists app.workspace_features(uuid);

drop table if exists public.usage_ledger;
drop table if exists public.billing_prices;
drop function if exists app.guard_price();

-- Funções da migration 5 (texto original).
drop function if exists app.plan_defaults(text);
create or replace function app.plan_defaults(p_plan text)
returns jsonb language sql immutable as $$
  select case p_plan
    when 'agency' then '{"seats": 20, "accounts_per_platform": 50, "videos": 20000, "storage_bytes": 1099511627776}'::jsonb
    when 'pro'    then '{"seats": 3,  "accounts_per_platform": 5,  "videos": 2000,  "storage_bytes": 107374182400}'::jsonb
    else               '{"seats": 1,  "accounts_per_platform": 1,  "videos": 200,   "storage_bytes": 10737418240}'::jsonb
  end
$$;

create or replace function app.workspace_limits(ws uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select app.plan_defaults(coalesce(s.plan, 'starter')) || coalesce(s.limits, '{}'::jsonb)
    from (select 1) one
    left join public.subscriptions s on s.workspace_id = ws
$$;
alter function app.plan_defaults(text) set search_path = '';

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
    'storage_bytes', (select coalesce(sum(a.size_bytes), 0) from public.media_assets a where a.workspace_id = p_workspace),
    'accounts_by_platform', coalesce((select jsonb_object_agg(platform, n) from (
        select platform::text, count(*) as n from public.social_accounts sa
         where sa.workspace_id = p_workspace and sa.platform <> 'mock' and sa.status <> 'disconnected' group by platform) x), '{}'::jsonb)
  ) into v;
  return v;
end $$;

create or replace function app.enforce_account_limits()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_count bigint;
begin
  if new.platform = 'mock' then return new; end if;
  if tg_op = 'UPDATE' and old.status <> 'disconnected' then return new; end if;
  if new.status = 'disconnected' then return new; end if;
  select count(*) into v_count from public.social_accounts
   where workspace_id = new.workspace_id and platform = new.platform and status <> 'disconnected' and id <> new.id
     -- Reconexão (INSERT … ON CONFLICT): o BEFORE INSERT roda antes do conflito; não contar a própria conta.
     and external_account_id <> new.external_account_id;
  if v_count + 1 > (app.workspace_limits(new.workspace_id) ->> 'accounts_per_platform')::bigint then
    perform app.limit_error('accounts_per_platform');
  end if;
  return new;
end $$;

alter table public.subscriptions drop column if exists plan_version_id;
drop function if exists app.workspace_plan_version(uuid);
drop table if exists public.billing_plan_versions;
drop function if exists app.guard_plan_version();
drop function if exists app.billing_limit_keys();
drop function if exists app.billing_feature_keys();
alter table public.subscriptions drop constraint if exists subscriptions_plan_fk;
drop table if exists public.billing_plans;
alter table public.subscriptions add constraint subscriptions_plan_check check (plan in ('starter', 'pro', 'agency'));
commit;
