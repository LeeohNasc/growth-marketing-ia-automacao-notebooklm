-- ReelsFlow · Desconexão na Zernio quando uma conta social, um workspace ou um usuário é removido.
--
-- Problema: remover/desconectar no ReelsFlow só alterava o banco; a autorização continuava ativa na Zernio.
-- Solução: fila DURÁVEL preenchida por gatilhos em social_accounts — inclusive nas exclusões em cascata
-- (workspace/usuário) — que guarda os identificadores ANTES de a linha sumir. O worker processa a fila
-- (idempotente, com retentativas e alerta). Sem FK de propósito: a fila sobrevive à exclusão do workspace.
--
-- Proteções:
--  * espera de 10 min antes da primeira tentativa: reconectar logo após remover cancela o pedido sem chamada;
--  * reivindicação atômica: o worker só chama a Zernio se, no MESMO comando, não houver linha ativa com a
--    mesma conta (contas compartilhadas/reconectadas não são desconectadas);
--  * reconexão DURANTE a chamada: marcada em reconnected_at → status 'done_reconnected' + alerta (a chamada
--    já enviada não pode ser desfeita; o operador é avisado para reconectar);
--  * contas do operador: settings.zernio_keep_on_remove = true → 'skipped_protected';
--  * contas Zernio que JÁ EXISTEM quando esta migration roda ficam protegidas até decisão explícita;
--  * o worker só chama a Zernio com o interruptor ligado (desligado = fila acumula).

create table public.zernio_disconnect_queue (
  id                     bigint generated always as identity primary key,
  external_account_id    text not null check (external_account_id ~ '^[0-9a-f]{24}$'),
  provider_profile_id    text,
  source_social_account  uuid not null,
  workspace_id           uuid not null,
  reason                 text not null check (reason in ('account_removed', 'account_disconnected', 'workspace_deleted')),
  protected              boolean not null default false,
  status                 text not null default 'pending'
                         check (status in ('pending', 'in_progress', 'done', 'done_reconnected', 'skipped_shared',
                                           'skipped_protected', 'failed', 'cancelled')),
  attempts               integer not null default 0,
  next_attempt_at        timestamptz not null default (now() + interval '10 minutes'),
  claimed_until          timestamptz,
  reconnected_at         timestamptz,
  last_error             text check (char_length(last_error) <= 500),
  created_at             timestamptz not null default now(),
  finished_at            timestamptz
);
-- Idempotência: no máximo um pedido aberto (pendente ou em andamento) por conta Zernio.
create unique index zernio_disconnect_one_open on public.zernio_disconnect_queue (external_account_id)
  where status in ('pending', 'in_progress');
create index zernio_disconnect_due on public.zernio_disconnect_queue (next_attempt_at) where status = 'pending';
alter table public.zernio_disconnect_queue enable row level security;
revoke all on public.zernio_disconnect_queue from anon, authenticated;

create or replace function app.enqueue_zernio_disconnect()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_reason text;
begin
  if old.provider is distinct from 'zernio' then
    return null;
  end if;
  if tg_op = 'UPDATE' then
    -- só a transição para 'disconnected'
    if new.status <> 'disconnected' or old.status = 'disconnected' then
      return null;
    end if;
    v_reason := 'account_disconnected';
  else
    -- já desconectada antes: o pedido foi registrado naquela hora
    if old.status = 'disconnected' then
      return null;
    end if;
    -- na cascata (workspace ou usuário excluído) o workspace já não existe aqui
    v_reason := case when exists (select 1 from public.workspaces w where w.id = old.workspace_id)
                     then 'account_removed' else 'workspace_deleted' end;
  end if;
  insert into public.zernio_disconnect_queue
    (external_account_id, provider_profile_id, source_social_account, workspace_id, reason, protected)
  values (old.external_account_id, old.provider_profile_id, old.id, old.workspace_id, v_reason,
          coalesce((old.settings ->> 'zernio_keep_on_remove')::boolean, false))
  on conflict (external_account_id) where status in ('pending', 'in_progress') do nothing;
  return null;
end $$;

create trigger social_accounts_zernio_disconnect_delete
  after delete on public.social_accounts
  for each row execute function app.enqueue_zernio_disconnect();
create trigger social_accounts_zernio_disconnect_update
  after update of status on public.social_accounts
  for each row execute function app.enqueue_zernio_disconnect();

-- Reconectar a mesma conta (nova linha ativa ou volta a 'active'): cancela o pedido pendente; se a chamada
-- já estiver em andamento, registra reconnected_at para o worker alertar.
create or replace function app.cancel_zernio_disconnect_on_reconnect()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.provider = 'zernio' and new.status <> 'disconnected' then
    update public.zernio_disconnect_queue
       set status = 'cancelled', finished_at = now(), last_error = 'reconnected'
     where external_account_id = new.external_account_id and status = 'pending';
    update public.zernio_disconnect_queue
       set reconnected_at = now()
     where external_account_id = new.external_account_id and status = 'in_progress';
  end if;
  return null;
end $$;

create trigger social_accounts_zernio_reconnect
  after insert or update of status on public.social_accounts
  for each row execute function app.cancel_zernio_disconnect_on_reconnect();

revoke all on function app.enqueue_zernio_disconnect() from public, anon, authenticated;
revoke all on function app.cancel_zernio_disconnect_on_reconnect() from public, anon, authenticated;

-- Contas Zernio existentes na data desta migration: preservadas até decisão explícita (remover a marca
-- `zernio_keep_on_remove` para permitir a desconexão automática).
update public.social_accounts
   set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('zernio_keep_on_remove', true)
 where provider = 'zernio' and not (coalesce(settings, '{}'::jsonb) ? 'zernio_keep_on_remove');
