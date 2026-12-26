-- Migration 54: fecha o contorno do controle de egress pelo navegador, separa tráfego ESTIMADO de MEDIDO e grava a
-- configuração comercial provisória do plano único (rascunho).
--
-- 1. Leitura de vídeo/áudio no bucket `media` passa a exigir uma CONCESSÃO curta (`app.egress_grants`), criada por
--    `egress_reserve` depois de contar o tráfego e passar pelo anti-abuso. Imagens (miniaturas, imagens de card) e
--    arquivos de origem de Card Editorial continuam legíveis por qualquer membro, como antes. Autenticação e papéis não
--    mudam: continua exigindo ser membro do workspace do caminho. O worker usa service role e não é afetado.
-- 2. Tráfego MEDIDO (bytes efetivamente transferidos, vindos de logs do provedor ou de um proxy próprio) fica numa tabela
--    separada (`egress_measurements`). O limite continua aplicado sobre a ESTIMATIVA (emissão de URL = 1 download
--    completo), que é conservadora. As duas aparecem separadas no consumo.
-- 3. `pro` v3 (rascunho): `egress_bytes_month` = 150 GiB. Os demais limites provisórios já estão na versão.
-- Validação: supabase/tests/src/egress-grants.test.ts. Reversão: docs/rollback/m54_homologacao.sql.

create table app.egress_grants (
  user_id     uuid not null,
  object_name text not null,
  expires_at  timestamptz not null,
  primary key (user_id, object_name)
);
create index egress_grants_expires on app.egress_grants (expires_at);
revoke all on app.egress_grants from public, anon, authenticated;

-- Usada pela política do Storage (roda como o usuário): só responde sobre o próprio usuário.
create or replace function app.egress_granted(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from app.egress_grants g
                  where g.user_id = auth.uid() and g.object_name = p_name and g.expires_at > now())
$$;
revoke all on function app.egress_granted(text) from public, anon;
grant execute on function app.egress_granted(text) to authenticated;

-- Reserva do navegador/servidor do app: conta, aplica anti-abuso e, se permitido, concede leitura por 15 min.
create or replace function public.egress_reserve(p_workspace uuid, p_media uuid[], p_purpose text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  if auth.uid() is null or not app.has_role(p_workspace, 'viewer') then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  perform app.egress_take(auth.uid());
  r := app.egress_account(p_workspace, p_media, p_purpose, auth.uid()::text);
  if coalesce((r ->> 'ok')::boolean, false) then
    insert into app.egress_grants (user_id, object_name, expires_at)
    select auth.uid(), a.storage_path, now() + interval '15 minutes'
      from public.media_assets a
     where a.workspace_id = p_workspace and a.id = any (p_media) and a.deleted_at is null
    on conflict (user_id, object_name) do update set expires_at = excluded.expires_at;
    delete from app.egress_grants where user_id = auth.uid() and expires_at < now() - interval '1 hour';
  end if;
  return r;
end $$;
revoke all on function public.egress_reserve(uuid, uuid[], text) from public, anon;
grant execute on function public.egress_reserve(uuid, uuid[], text) to authenticated;

drop policy media_objects_select on storage.objects;
create policy media_objects_select on storage.objects for select to authenticated
  using (
    bucket_id = 'media'
    and app.has_role(app.try_uuid((storage.foldername(name))[1]), 'viewer')
    and (
      name ~* '\.(jpe?g|png|webp)$'                       -- miniaturas e imagens
      or name ~ '^[0-9a-f-]{36}/cards/[0-9a-f-]{36}/'      -- arquivos de origem de Card Editorial
      or app.egress_granted(name)                          -- vídeo/áudio: só depois de egress_reserve
    ));

-- Tráfego medido (bytes efetivamente transferidos), separado da estimativa.
create table public.egress_measurements (
  id           bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  period_start date not null,
  bytes        bigint not null check (bytes >= 0),
  source       text not null check (source in ('provider_logs', 'app_proxy', 'manual_audit')),
  window_start timestamptz not null,
  window_end   timestamptz not null check (window_end > window_start),
  recorded_at  timestamptz not null default now(),
  unique (workspace_id, source, window_start, window_end)
);
alter table public.egress_measurements enable row level security;
create policy egress_measurements_select on public.egress_measurements for select to authenticated
  using (app.has_role(workspace_id, 'viewer'));
revoke insert, update, delete on public.egress_measurements from anon, authenticated;

create or replace function public.egress_measured_record(p_workspace uuid, p_bytes bigint, p_source text,
  p_window_start timestamptz, p_window_end timestamptz, p_server_key text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.server_key_ok(p_server_key) then raise exception 'permission denied' using errcode = '42501'; end if;
  insert into public.egress_measurements (workspace_id, period_start, bytes, source, window_start, window_end)
  values (p_workspace, app.quota_period(p_workspace, p_window_start), p_bytes, p_source, p_window_start, p_window_end)
  on conflict (workspace_id, source, window_start, window_end) do update set bytes = excluded.bytes, recorded_at = now();
end $$;
revoke all on function public.egress_measured_record(uuid, bigint, text, timestamptz, timestamptz, text) from public, anon;
grant execute on function public.egress_measured_record(uuid, bigint, text, timestamptz, timestamptz, text) to authenticated, service_role;

-- Consumo: estimado × medido explícitos.
create or replace function public.workspace_egress(p_workspace uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_period date;
begin
  if not app.has_role(p_workspace, 'viewer') then raise exception 'permission denied' using errcode = '42501'; end if;
  v_period := app.quota_period(p_workspace);
  return jsonb_build_object(
    'period_start', v_period,
    'estimated_bytes', app.quota_used(p_workspace, 'egress_bytes_month', v_period),
    'estimated_method', 'url_issuance_full_file',
    'measured_bytes', (select sum(m.bytes) from public.egress_measurements m where m.workspace_id = p_workspace and m.period_start = v_period),
    'measured_sources', (select coalesce(jsonb_agg(distinct m.source), '[]'::jsonb) from public.egress_measurements m
                          where m.workspace_id = p_workspace and m.period_start = v_period),
    'limit', (app.workspace_limits(p_workspace) ->> 'egress_bytes_month')::bigint);
end $$;
revoke all on function public.workspace_egress(uuid) from public, anon;
grant execute on function public.workspace_egress(uuid) to authenticated;

-- Configuração comercial provisória (rascunho; nada ativado aqui).
update public.billing_plan_versions
   set limits = limits || jsonb_build_object('egress_bytes_month', 161061273600),
       note = 'RASCUNHO plano único Brazil first: R$ 99,90/mês ou R$ 899,10/ano (BRL); futuro US$ 20/US$ 180 (USD). Cotas provisórias: 50 GB, 150 GB/mês de tráfego (estimado), 300 min de transcrição, 300 créditos de IA, 1 conta por rede social; sem cobrança de excedente.'
 where plan = 'pro' and version = 3 and status = 'draft';
