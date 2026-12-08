-- Reserva OAuth de uso único. Nenhum vínculo existente é alterado na instalação.
alter table public.social_accounts add column zernio_platform_identity text;
create unique index social_accounts_zernio_platform_identity_uq
  on public.social_accounts (platform, zernio_platform_identity)
  where provider = 'zernio' and zernio_platform_identity is not null and status <> 'disconnected';

create table app.zernio_oauth_reservations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  platform public.social_platform not null,
  reconnect_id uuid,
  profile_id text,
  expires_at timestamptz not null default now() + interval '15 minutes',
  unique (workspace_id)
);
alter table app.zernio_oauth_reservations enable row level security;
revoke all on app.zernio_oauth_reservations from public, anon, authenticated;

create function app.reserve_zernio_oauth(
  p_workspace uuid, p_user uuid, p_session uuid, p_platform public.social_platform, p_reconnect uuid
) returns uuid language plpgsql set search_path = '' as $$
declare r uuid; l jsonb; n bigint; total bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended('rf:accounts:' || p_workspace::text, 0));
  if not exists (select 1 from public.workspace_members
      where workspace_id = p_workspace and user_id = p_user and role in ('owner','admin')) then
    raise exception 'zernio oauth forbidden' using errcode = '42501';
  end if;
  if p_platform not in ('instagram','facebook','tiktok','youtube') then
    raise exception 'unsupported platform' using errcode = '22023';
  end if;
  if p_reconnect is not null and not exists (select 1 from public.social_accounts
      where id = p_reconnect and workspace_id = p_workspace and platform = p_platform and provider = 'zernio') then
    raise exception 'zernio account mismatch' using errcode = '22023';
  end if;
  l := app.workspace_limits(p_workspace);
  select count(*) filter (where platform = p_platform), count(*) into n, total
    from public.social_accounts where workspace_id = p_workspace and platform <> 'mock'
      and status <> 'disconnected' and id is distinct from p_reconnect;
  -- Uma reconexão ativa preserva o assento mesmo após downgrade.
  if not exists (select 1 from public.social_accounts where id = p_reconnect and status <> 'disconnected') then
    if n + 1 > (l ->> 'accounts_per_platform')::bigint then perform app.limit_error('accounts_per_platform'); end if;
    if total + 1 > (l ->> 'social_accounts')::bigint then perform app.limit_error('social_accounts'); end if;
  end if;
  delete from app.zernio_oauth_reservations where workspace_id = p_workspace and expires_at <= now();
  insert into app.zernio_oauth_reservations (workspace_id, user_id, session_id, platform, reconnect_id)
    values (p_workspace, p_user, p_session, p_platform, p_reconnect)
    on conflict (workspace_id) do nothing returning id into r;
  return r;
end $$;
revoke all on function app.reserve_zernio_oauth(uuid,uuid,uuid,public.social_platform,uuid) from public, anon, authenticated;
