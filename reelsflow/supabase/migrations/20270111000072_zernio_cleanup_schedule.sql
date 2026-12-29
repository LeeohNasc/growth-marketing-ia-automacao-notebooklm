-- 72: limpeza periódica e automática das tentativas de conexão abandonadas (independente de acessos).
--
-- Como funciona (a cada 30 min, pg_cron):
--   1. app.zernio_cleanup_tick() roda SÓ no banco: marca como 'expired' as tentativas vencidas e conta a fila.
--      Fila vazia → termina aqui (nenhuma chamada HTTP, nenhuma chamada à Zernio).
--   2. Com fila, chama a Edge Function `zernio-cleanup` por pg_net, com o segredo do Vault no cabeçalho
--      x-cleanup-secret (gerado aqui, dentro do banco; nunca aparece em código, logs ou commits).
--   3. A função (verify_jwt desligado, autenticação só pelo segredo de servidor) processa até 5 itens com
--      arrendamento exclusivo da execução (app.zernio_cleanup_lease, seguro com pooler) e arrendamento por item (claim … for update skip locked), e registra a
--      execução em app.zernio_cleanup_runs.
--   4. Falhas repetidas, itens preservados para revisão e rotina parada abrem alertas em public.ops_alerts
--      (painel administrativo → Infraestrutura), que se resolvem sozinhos quando a causa some.
-- Só são apagados perfis da Zernio VAZIOS, criados pela própria tentativa, de tentativas ENCERRADAS
-- (substituída/cancelada/expirada/falha) e não referenciados por nenhuma conta nem tentativa viva.
-- Tentativas em andamento (pending, ou abandoned ainda no prazo) nunca entram na fila.
--
-- ROLLBACK: docs/rollback/20270111000072_down.sql

create table app.zernio_cleanup_runs (
  id bigint generated always as identity primary key,
  source text not null check (source in ('cron', 'request')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  claimed integer not null default 0,
  done integer not null default 0,
  kept integer not null default 0,
  retry integer not null default 0,
  failed boolean not null default false,
  error_code text check (char_length(error_code) <= 60)
);
create index zernio_cleanup_runs_started_idx on app.zernio_cleanup_runs (started_at desc);
alter table app.zernio_cleanup_runs enable row level security;
revoke all on app.zernio_cleanup_runs from public, anon, authenticated;

-- Estado da rotina (uma linha): endereço da função neste ambiente e marcas de tempo para o painel.
create table app.zernio_cleanup_state (
  id boolean primary key default true check (id),
  function_url text check (function_url is null or function_url ~ '^https://[a-z0-9]+\.supabase\.co/functions/v1/zernio-cleanup$'),
  last_check_at timestamptz,
  last_dispatch_at timestamptz,
  lease_until timestamptz -- execução em andamento (arrendamento atômico; vence sozinho se a função cair)
);
alter table app.zernio_cleanup_state enable row level security;
revoke all on app.zernio_cleanup_state from public, anon, authenticated;
-- O endereço vem do agendamento do worker já configurado NESTE ambiente (produção ou homologação): sem URL fixa.
insert into app.zernio_cleanup_state default values on conflict (id) do nothing;
do $$
declare v text;
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    execute $q$select substring(command from 'https://[a-z0-9]+\.supabase\.co') from cron.job
               where jobname = 'reelsflow-worker-tick' limit 1$q$ into v;
    if v is not null then
      update app.zernio_cleanup_state set function_url = v || '/functions/v1/zernio-cleanup';
    end if;
  end if;
end $$;

-- Uma execução por vez em todo o ambiente. Atômico (UPDATE condicional), vence em 5 min se a função cair.
create or replace function app.zernio_cleanup_lease(p_take boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare ok boolean;
begin
  if p_take then
    update app.zernio_cleanup_state set lease_until = now() + interval '5 minutes'
     where lease_until is null or lease_until < now() returning true into ok;
    return coalesce(ok, false);
  end if;
  update app.zernio_cleanup_state set lease_until = null;
  return true;
end $$;
revoke all on function app.zernio_cleanup_lease(boolean) from public, anon, authenticated;

-- Itens prontos para limpeza (sem efeito colateral além de expirar as vencidas).
create or replace function app.zernio_cleanup_due()
returns integer language plpgsql set search_path = '' as $$
declare n integer;
begin
  update app.zernio_oauth_reservations set status = 'expired', ended_at = now(), cleanup = 'pending', cleanup_next_at = now()
   where status in ('pending', 'abandoned') and expires_at <= now();
  select count(*) into n from app.zernio_oauth_reservations where cleanup = 'pending' and cleanup_next_at <= now();
  return n;
end $$;
revoke all on function app.zernio_cleanup_due() from public, anon, authenticated;

-- Alertas da rotina no painel (abre/resolve; deduplicados).
create or replace function app.zernio_cleanup_alerts()
returns void language plpgsql security definer set search_path = '' as $$
declare v_kept int; v_fail int; v_stale int; v_url text;
begin
  select count(*) into v_kept from app.zernio_oauth_reservations where cleanup = 'kept';
  if v_kept > 0 then
    perform app.raise_ops_alert('zernio_cleanup_kept', 'warning', null,
      format('Conexões: %s perfil(is) da Zernio preservado(s) para revisão manual (havia conta autorizada ou a limpeza falhou 5 vezes).', v_kept),
      jsonb_build_object('count', v_kept), 'zernio_cleanup_kept');
  else
    perform app.resolve_ops_alert('zernio_cleanup_kept');
  end if;
  select count(*) into v_fail from (select failed from app.zernio_cleanup_runs order by started_at desc limit 3) r where r.failed;
  if v_fail >= 3 then
    perform app.raise_ops_alert('zernio_cleanup_failing', 'error', null,
      'Conexões: as 3 últimas execuções da limpeza de perfis abandonados falharam.', '{}'::jsonb, 'zernio_cleanup_failing');
  else
    perform app.resolve_ops_alert('zernio_cleanup_failing');
  end if;
  -- Fila esperando há mais de 2 h: a função não está respondendo ou não está configurada.
  select function_url into v_url from app.zernio_cleanup_state;
  select count(*) into v_stale from app.zernio_oauth_reservations
   where cleanup = 'pending' and cleanup_next_at < now() - interval '2 hours';
  if v_stale > 0 or v_url is null then
    perform app.raise_ops_alert('zernio_cleanup_stalled', 'warning', null,
      case when v_url is null then 'Conexões: a limpeza automática de perfis abandonados não está configurada neste ambiente.'
           else format('Conexões: %s perfil(is) abandonado(s) aguardando limpeza há mais de 2 h.', v_stale) end,
      jsonb_build_object('count', v_stale), 'zernio_cleanup_stalled');
  else
    perform app.resolve_ops_alert('zernio_cleanup_stalled');
  end if;
end $$;
revoke all on function app.zernio_cleanup_alerts() from public, anon, authenticated;

-- Passo agendado. Só chama a função quando há fila e não há despacho recente sem execução registrada.
create or replace function app.zernio_cleanup_tick()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_due int; v_url text; v_last timestamptz; v_ran timestamptz; v_sent boolean := false;
begin
  v_due := app.zernio_cleanup_due();
  select function_url, last_dispatch_at into v_url, v_last from app.zernio_cleanup_state for update;
  select max(started_at) into v_ran from app.zernio_cleanup_runs where source = 'cron';
  if v_due > 0 and v_url is not null
     and exists (select 1 from pg_namespace where nspname = 'net')
     and exists (select 1 from pg_namespace where nspname = 'vault')
     and (v_last is null or v_last < now() - interval '10 minutes' or (v_ran is not null and v_ran >= v_last)) then
    execute $q$select net.http_post(url := $1,
        headers := jsonb_build_object('content-type', 'application/json',
          'x-cleanup-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'zernio_cleanup_secret')),
        body := '{"source":"cron"}'::jsonb, timeout_milliseconds := 30000)$q$ using v_url;
    v_sent := true;
  end if;
  update app.zernio_cleanup_state set last_check_at = now(),
    last_dispatch_at = case when v_sent then now() else last_dispatch_at end;
  perform app.zernio_cleanup_alerts();
  return jsonb_build_object('due', v_due, 'dispatched', v_sent);
end $$;
revoke all on function app.zernio_cleanup_tick() from public, anon, authenticated;

-- Leitura para o painel administrativo: só contagens (nenhum cliente, perfil ou conta identificável).
create or replace function public.admin_zernio_cleanup_status()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r jsonb; v_sched boolean := false;
begin
  perform app.admin_guard(false);
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    execute $q$select exists (select 1 from cron.job where jobname = 'zellon-zernio-cleanup' and active)$q$ into v_sched;
  end if;
  select jsonb_build_object(
    'configured', (select function_url is not null from app.zernio_cleanup_state),
    'scheduled', v_sched,
    'last_check_at', (select last_check_at from app.zernio_cleanup_state),
    'last_run', (select jsonb_build_object('at', started_at, 'finished_at', finished_at, 'claimed', claimed, 'done', done,
                   'kept', kept, 'retry', retry, 'failed', failed, 'error', error_code)
                   from app.zernio_cleanup_runs order by started_at desc limit 1),
    'runs_24h', (select count(*) from app.zernio_cleanup_runs where started_at > now() - interval '24 hours'),
    'failed_24h', (select count(*) from app.zernio_cleanup_runs where started_at > now() - interval '24 hours' and failed),
    'removed_7d', (select coalesce(sum(done), 0) from app.zernio_cleanup_runs where started_at > now() - interval '7 days'),
    'in_progress', (select count(*) from app.zernio_oauth_reservations where status in ('pending', 'abandoned') and expires_at > now()),
    'queued', (select count(*) from app.zernio_oauth_reservations where cleanup = 'pending' and cleanup_attempts = 0),
    'retrying', (select count(*) from app.zernio_oauth_reservations where cleanup = 'pending' and cleanup_attempts > 0),
    'kept', (select count(*) from app.zernio_oauth_reservations where cleanup = 'kept'),
    'kept_by_platform', (select coalesce(jsonb_object_agg(platform, n), '{}'::jsonb) from (
        select platform::text, count(*) n from app.zernio_oauth_reservations where cleanup = 'kept' group by 1) k)
  ) into r;
  return r;
end $$;
revoke all on function public.admin_zernio_cleanup_status() from public, anon;
grant execute on function public.admin_zernio_cleanup_status() to authenticated;

-- Segredo de servidor e agendamento (só onde há pg_cron/pg_net/Vault; o Postgres local de testes não tem).
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron')
     or not exists (select 1 from pg_extension where extname = 'pg_net')
     or not exists (select 1 from pg_namespace where nspname = 'vault') then
    raise notice 'pg_cron/pg_net/vault ausentes: limpeza automática não agendada';
    return;
  end if;
  if not exists (select 1 from vault.secrets where name = 'zernio_cleanup_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'zernio_cleanup_secret',
                                'Cabeçalho x-cleanup-secret da Edge Function zernio-cleanup');
  end if;
  perform cron.unschedule('zellon-zernio-cleanup') where exists (select 1 from cron.job where jobname = 'zellon-zernio-cleanup');
  perform cron.schedule('zellon-zernio-cleanup', '*/30 * * * *', $c$select app.zernio_cleanup_tick()$c$);
end $$;
