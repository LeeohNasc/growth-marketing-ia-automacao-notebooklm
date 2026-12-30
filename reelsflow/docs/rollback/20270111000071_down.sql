-- Reversão da migration 71 (zernio_connect_unblock). Só execute com a Edge Function zernio-connect v2
-- (docs/rollback/zernio-connect-v2) já reimplantada. Não apaga contas vinculadas; descarta apenas
-- tentativas encerradas e, havendo várias abertas no mesmo workspace, mantém a mais recente.
begin;
delete from app.zernio_oauth_reservations where status not in ('pending', 'abandoned');
delete from app.zernio_oauth_reservations a using app.zernio_oauth_reservations b
 where a.workspace_id = b.workspace_id and (a.created_at, a.id) < (b.created_at, b.id);
drop function app.claim_zernio_cleanup(integer);
drop function app.finish_zernio_cleanup(uuid, text);
drop function app.end_zernio_oauth(uuid, uuid, uuid, uuid, text);
drop index app.zernio_oauth_live_idx, app.zernio_oauth_expiry_idx, app.zernio_oauth_cleanup_idx, app.zernio_oauth_created_idx;
alter table app.zernio_oauth_reservations drop column status, drop column created_at, drop column ended_at,
  drop column cleanup, drop column cleanup_attempts, drop column cleanup_next_at;
alter table app.zernio_oauth_reservations add constraint zernio_oauth_reservations_workspace_id_key unique (workspace_id);
create or replace function app.reserve_zernio_oauth(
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
commit;
