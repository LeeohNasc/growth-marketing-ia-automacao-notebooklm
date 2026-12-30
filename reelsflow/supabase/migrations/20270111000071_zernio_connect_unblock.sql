-- 71: conexão de redes sem bloqueio por tentativa abandonada.
--
-- Antes (mig 29): uma reserva por WORKSPACE (unique), válida por 15 min — fechar a janela de autorização prendia
-- todas as redes do workspace até expirar ("Já existe uma conexão em andamento...").
-- Agora:
--   * várias tentativas podem coexistir (redes diferentes, administradores diferentes);
--   * uma nova tentativa do MESMO usuário para a MESMA rede (ou a mesma reconexão) substitui a anterior;
--   * a tentativa substituída, cancelada, expirada ou com falha fica inválida para sempre (callback antigo recusado)
--     e entra na fila de limpeza do perfil criado na Zernio (feita fora da requisição, pela Edge Function);
--   * "abandoned" = o navegador detectou a janela fechada: libera a interface, mas a tentativa ainda pode ser
--     concluída até expirar ou ser substituída (o fechamento detectado pode ser falso em alguns provedores);
--   * o prazo de 15 min é só proteção e limpeza; o limite do plano continua garantido no vínculo
--     (app.enforce_account_limits, com trava por workspace), então tentativas simultâneas não passam do contratado;
--   * proteção contra abuso: no máximo 30 inícios por workspace por hora (cada início cria um perfil na Zernio).
--
-- ROLLBACK (só sem tentativas simultâneas ativas):
--   delete from app.zernio_oauth_reservations where status <> 'pending';
--   delete from app.zernio_oauth_reservations a using app.zernio_oauth_reservations b
--     where a.workspace_id = b.workspace_id and a.created_at < b.created_at;
--   drop function app.claim_zernio_cleanup(integer); drop function app.finish_zernio_cleanup(uuid, text);
--   drop function app.end_zernio_oauth(uuid, uuid, uuid, uuid, text);
--   alter table app.zernio_oauth_reservations drop column status, drop column created_at, drop column ended_at,
--     drop column cleanup, drop column cleanup_attempts, drop column cleanup_next_at,
--     add constraint zernio_oauth_reservations_workspace_id_key unique (workspace_id);
--   reaplicar app.reserve_zernio_oauth da migration 29.

alter table app.zernio_oauth_reservations drop constraint if exists zernio_oauth_reservations_workspace_id_key;
alter table app.zernio_oauth_reservations
  add column status text not null default 'pending'
    check (status in ('pending', 'abandoned', 'canceled', 'superseded', 'expired', 'failed')),
  add column created_at timestamptz not null default now(),
  add column ended_at timestamptz,
  add column cleanup text not null default 'none' check (cleanup in ('none', 'pending', 'done', 'kept')),
  add column cleanup_attempts integer not null default 0,
  add column cleanup_next_at timestamptz;
create index zernio_oauth_live_idx on app.zernio_oauth_reservations (workspace_id, user_id, platform) where status in ('pending', 'abandoned');
create index zernio_oauth_expiry_idx on app.zernio_oauth_reservations (expires_at) where status in ('pending', 'abandoned');
create index zernio_oauth_cleanup_idx on app.zernio_oauth_reservations (cleanup_next_at) where cleanup = 'pending';
create index zernio_oauth_created_idx on app.zernio_oauth_reservations (workspace_id, created_at);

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
  -- Aviso antecipado do limite (contas já vinculadas). A garantia final é o gatilho no vínculo.
  l := app.workspace_limits(p_workspace);
  select count(*) filter (where platform = p_platform), count(*) into n, total
    from public.social_accounts where workspace_id = p_workspace and platform <> 'mock'
      and status <> 'disconnected' and id is distinct from p_reconnect;
  if not exists (select 1 from public.social_accounts where id = p_reconnect and status <> 'disconnected') then
    if n + 1 > (l ->> 'accounts_per_platform')::bigint then perform app.limit_error('accounts_per_platform'); end if;
    if total + 1 > (l ->> 'social_accounts')::bigint then perform app.limit_error('social_accounts'); end if;
  end if;
  if (select count(*) from app.zernio_oauth_reservations where workspace_id = p_workspace and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'zernio oauth rate limited' using errcode = '54000';
  end if;
  -- Expiradas deste workspace saem de cena; registros antigos já limpos são descartados.
  update app.zernio_oauth_reservations set status = 'expired', ended_at = now(), cleanup = 'pending', cleanup_next_at = now()
   where workspace_id = p_workspace and status in ('pending', 'abandoned') and expires_at <= now();
  delete from app.zernio_oauth_reservations where workspace_id = p_workspace and cleanup in ('none', 'done', 'kept')
     and status not in ('pending', 'abandoned') and coalesce(ended_at, created_at) < now() - interval '7 days';
  -- Substitui a tentativa anterior do mesmo usuário para a mesma rede/reconexão (qualquer sessão dele).
  update app.zernio_oauth_reservations set status = 'superseded', ended_at = now(), cleanup = 'pending', cleanup_next_at = now()
   where workspace_id = p_workspace and user_id = p_user and platform = p_platform and status in ('pending', 'abandoned')
     and reconnect_id is not distinct from p_reconnect;
  insert into app.zernio_oauth_reservations (workspace_id, user_id, session_id, platform, reconnect_id)
    values (p_workspace, p_user, p_session, p_platform, p_reconnect) returning id into r;
  return r;
end $$;
revoke all on function app.reserve_zernio_oauth(uuid,uuid,uuid,public.social_platform,uuid) from public, anon, authenticated;

-- Encerra uma tentativa do próprio usuário/sessão: 'canceled' (definitivo, limpa já) ou 'abandoned' (janela
-- fechada: libera a interface, continua concluível até expirar/ser substituída). Devolve o perfil, se houver.
create or replace function app.end_zernio_oauth(p_attempt uuid, p_workspace uuid, p_user uuid, p_session uuid, p_status text)
returns text language plpgsql set search_path = '' as $$
declare v_profile text;
begin
  if p_status = 'canceled' then
    update app.zernio_oauth_reservations set status = 'canceled', ended_at = now(), cleanup = 'pending', cleanup_next_at = now()
     where id = p_attempt and workspace_id = p_workspace and user_id = p_user and session_id = p_session
       and status in ('pending', 'abandoned') returning profile_id into v_profile;
  elsif p_status = 'abandoned' then
    update app.zernio_oauth_reservations set status = 'abandoned'
     where id = p_attempt and workspace_id = p_workspace and user_id = p_user and session_id = p_session
       and status = 'pending' returning profile_id into v_profile;
  else
    raise exception 'invalid status' using errcode = '22023';
  end if;
  return v_profile;
end $$;
revoke all on function app.end_zernio_oauth(uuid, uuid, uuid, uuid, text) from public, anon, authenticated;

-- Fila de limpeza: expira tentativas vencidas (de qualquer workspace) e entrega até p_limit itens, com
-- arrendamento de 10 min (duas execuções nunca pegam o mesmo item).
create or replace function app.claim_zernio_cleanup(p_limit integer)
returns table (id uuid, workspace_id uuid, platform text, profile_id text)
language plpgsql set search_path = '' as $$
begin
  update app.zernio_oauth_reservations r set status = 'expired', ended_at = now(), cleanup = 'pending', cleanup_next_at = now()
   where r.status in ('pending', 'abandoned') and r.expires_at <= now();
  return query
  with c as (
    select r.id from app.zernio_oauth_reservations r
     where r.cleanup = 'pending' and r.cleanup_next_at <= now()
     order by r.cleanup_next_at limit greatest(1, least(p_limit, 10)) for update skip locked)
  update app.zernio_oauth_reservations r set cleanup_next_at = now() + interval '10 minutes', cleanup_attempts = r.cleanup_attempts + 1
    from c where r.id = c.id
  returning r.id, r.workspace_id, r.platform::text, r.profile_id;
end $$;
revoke all on function app.claim_zernio_cleanup(integer) from public, anon, authenticated;

-- 'done' = perfil removido (ou nada a remover); 'kept' = preservado de propósito (vinculado/compartilhado);
-- 'retry' = falha temporária (após 5 tentativas, vira 'kept' para revisão manual).
create or replace function app.finish_zernio_cleanup(p_id uuid, p_result text)
returns void language sql set search_path = '' as $$
  update app.zernio_oauth_reservations set
    cleanup = case when p_result = 'retry' and cleanup_attempts < 5 then 'pending'
                   when p_result = 'retry' then 'kept' else p_result end,
    cleanup_next_at = case when p_result = 'retry' then now() + make_interval(mins => 5 * cleanup_attempts) end
   where id = p_id and cleanup = 'pending' and p_result in ('done', 'kept', 'retry')
$$;
revoke all on function app.finish_zernio_cleanup(uuid, text) from public, anon, authenticated;
