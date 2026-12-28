-- 67: Endurecimento do papel de administrador da plataforma.
--
-- * Um único administrador ativo (índice único parcial): não existe segundo administrador simultâneo.
-- * MFA obrigatório: o painel só responde a sessões aal2 (segundo fator TOTP verificado nesta sessão).
-- * Sem autoconcessão: nenhuma sessão de usuário final (anon/authenticated, com ou sem SECURITY DEFINER no
--   caminho) consegue inserir, alterar ou excluir em app.platform_admins. Só o operador no SQL do Supabase.
-- * Auditoria: toda concessão, revogação, reativação, alteração e exclusão fica em app.platform_admin_audit
--   (append-only, invisível para clientes). Acessos ao painel continuam em app.platform_admin_access_log.
-- * public.platform_admin_gate(): diz à página se mostra 404, o desafio de MFA ou o painel. Para quem não é
--   o administrador a resposta é sempre 'none', igual a um usuário qualquer — não revela que o painel existe.
-- Não altera tabelas, políticas, preços, planos ou limites de clientes. A operação dos clientes não lê nada disto.
--
-- ROLLBACK (não toca dados de clientes):
--   drop function public.platform_admin_gate();
--   drop trigger platform_admins_audit on app.platform_admins; drop trigger platform_admins_guard on app.platform_admins;
--   drop function app.platform_admins_audit(); drop function app.platform_admins_guard();
--   drop index app.platform_admins_single_active; drop table app.platform_admin_audit;
--   reaplicar app.is_platform_admin() da migration 65 (sem a exigência de aal2) e remover app.platform_admin_holder().

create table app.platform_admin_audit (
  id           bigint generated always as identity primary key,
  at           timestamptz not null default now(),
  action       text not null check (action in ('grant', 'revoke', 'reactivate', 'update', 'delete')),
  user_id      uuid not null,
  granted_by   text,
  note         text,
  revoked_at   timestamptz,
  db_role      text not null default current_user,
  db_session   text not null default session_user
);
create index platform_admin_audit_user_idx on app.platform_admin_audit (user_id, at desc);
alter table app.platform_admin_audit enable row level security;
revoke all on app.platform_admin_audit from public, anon, authenticated;

-- Um único administrador ativo.
create unique index platform_admins_single_active on app.platform_admins ((true)) where revoked_at is null;

-- Bloqueio de autoconcessão: recusa qualquer escrita vinda de sessão de usuário final.
create or replace function app.platform_admins_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is not null
     or coalesce((select auth.jwt()) ->> 'role', '') in ('anon', 'authenticated')
     or current_user in ('anon', 'authenticated') then
    raise exception 'o papel de administrador da plataforma só pode ser alterado pelo operador' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and new.user_id <> old.user_id then
    raise exception 'não é permitido trocar o usuário de uma concessão; revogue e conceda de novo' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function app.platform_admins_guard() from public, anon, authenticated;
create trigger platform_admins_guard before insert or update or delete on app.platform_admins
  for each row execute function app.platform_admins_guard();

-- Auditoria append-only de concessões e revogações.
create or replace function app.platform_admins_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r app.platform_admins%rowtype := case when tg_op = 'DELETE' then old else new end;
begin
  insert into app.platform_admin_audit (action, user_id, granted_by, note, revoked_at)
  values (
    case tg_op
      when 'INSERT' then 'grant'
      when 'DELETE' then 'delete'
      else case when old.revoked_at is null and new.revoked_at is not null then 'revoke'
                when old.revoked_at is not null and new.revoked_at is null then 'reactivate'
                else 'update' end
    end, r.user_id, r.granted_by, r.note, r.revoked_at);
  return null;
end $$;
revoke all on function app.platform_admins_audit() from public, anon, authenticated;
create trigger platform_admins_audit after insert or update or delete on app.platform_admins
  for each row execute function app.platform_admins_audit();

-- Histórico já existente entra na auditoria (concessões e revogações anteriores a esta migration).
insert into app.platform_admin_audit (at, action, user_id, granted_by, note, revoked_at, db_role, db_session)
select granted_at, 'grant', user_id, granted_by, note, null, 'backfill-mig67', 'backfill-mig67' from app.platform_admins
union all
select revoked_at, 'revoke', user_id, granted_by, note, revoked_at, 'backfill-mig67', 'backfill-mig67' from app.platform_admins where revoked_at is not null;

-- Quem detém o papel (sem olhar o fator): conta confirmada, ativa, não banida, papel não revogado.
create or replace function app.platform_admin_holder()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from app.platform_admins p join auth.users u on u.id = p.user_id
     where p.user_id = (select auth.uid()) and p.revoked_at is null
       and u.email_confirmed_at is not null and u.deleted_at is null
       and (u.banned_until is null or u.banned_until < now())
  )
$$;
revoke all on function app.platform_admin_holder() from public, anon, authenticated;

-- Administrador efetivo = detém o papel E a sessão passou pelo segundo fator (aal2, assinado pelo Supabase Auth).
create or replace function app.is_platform_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select app.platform_admin_holder() and coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2'
$$;
revoke all on function app.is_platform_admin() from public, anon, authenticated;

-- Porta da página: 'none' (404), 'mfa_required' (só para o próprio administrador em sessão aal1) ou 'ok'.
create or replace function public.platform_admin_gate()
returns text language sql stable security definer set search_path = '' as $$
  select case when (select auth.uid()) is null or not app.platform_admin_holder() then 'none'
              when app.is_platform_admin() then 'ok'
              else 'mfa_required' end
$$;
revoke all on function public.platform_admin_gate() from public, anon;
grant execute on function public.platform_admin_gate() to authenticated;

-- Conceder (operador, SQL Editor): insert into app.platform_admins (user_id, granted_by, note) values ('<uuid>', 'operador', 'fundador');
--   Falha com "duplicate key ... platform_admins_single_active" se já houver um administrador ativo: revogue antes.
-- Revogar: update app.platform_admins set revoked_at = now() where user_id = '<uuid>' and revoked_at is null;
