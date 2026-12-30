-- Plano de TESTE p/ validar o Asaas Sandbox — SOMENTE homologação criaflow-demo. Não toca Pro V3/V1 nem produção.
-- Uso: set zellon.ws = '<workspace de teste>'; \i plano_teste_criar.sql   → devolve o run_id.
-- Garantias: (1) nada é apagado nem sobrescrito aqui; backup em tabela de registro só-inserção (sem DROP);
-- (2) registra os IDs criados (plano, versão, preços) e o estado ANTERIOR (assinatura, checkouts e pagamentos já
-- existentes) para a reversão remover apenas o que este teste criou; (3) recusa rodar com execução anterior não revertida.
create schema if not exists backup_plano_teste;
create table if not exists backup_plano_teste.execucao (
  run_id        text primary key,
  workspace_id  uuid not null,
  plan_code     text not null,
  version_id    uuid,
  price_ids     uuid[] not null default '{}',
  sub_antes     jsonb not null,            -- linha completa de public.subscriptions antes do teste
  checkouts_antes uuid[] not null,         -- checkouts já existentes no workspace (nunca removidos)
  pagamentos_antes text[] not null,        -- pagamentos já existentes no workspace (nunca removidos)
  pro_v3_status text not null,
  criado_em     timestamptz not null default now(),
  revertido_em  timestamptz,
  verificacao   jsonb
);
do $$
declare
  w uuid := current_setting('zellon.ws')::uuid;
  r text := 'r' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS');
  v uuid; p uuid[];
begin
  if exists (select 1 from backup_plano_teste.execucao where revertido_em is null) then raise exception 'há execução não revertida'; end if;
  if exists (select 1 from public.billing_plans where code = 'teste_homolog') then raise exception 'plano teste_homolog já existe'; end if;
  if not exists (select 1 from public.subscriptions where workspace_id = w) then raise exception 'workspace sem assinatura'; end if;
  insert into backup_plano_teste.execucao (run_id, workspace_id, plan_code, sub_antes, checkouts_antes, pagamentos_antes, pro_v3_status)
  select r, w, 'teste_homolog', to_jsonb(s),
         coalesce((select array_agg(id) from public.billing_checkout_sessions where workspace_id = w), '{}'),
         coalesce((select array_agg(id) from public.billing_payments where workspace_id = w), '{}'),
         coalesce((select status from public.billing_plan_versions where plan = 'pro' and version = 3), 'inexistente')
    from public.subscriptions s where s.workspace_id = w;
  insert into public.billing_plans (code, name, audience, tier, purchasable, legacy)
    values ('teste_homolog', 'Pro (TESTE homologação)', 'creator', 43, true, false);
  insert into public.billing_plan_versions (plan, version, limits, note)
    values ('teste_homolog', 1, coalesce((select limits from public.billing_plan_versions where plan = 'pro' and version = 3), '{"seats": 3}'::jsonb),
            'TESTE homologação ' || r) returning id into v;
  perform public.billing_activate_plan_version(v);
  with ins as (
    insert into public.billing_prices (plan_version_id, billing_interval, currency, unit_amount, provider, livemode, market, active)
    values (v, 'month', 'brl', 9990, 'asaas', false, 'br', true), (v, 'year', 'brl', 89910, 'asaas', false, 'br', false)
    returning id)
  select array_agg(id) into p from ins;
  update backup_plano_teste.execucao set version_id = v, price_ids = p where run_id = r;
  raise notice 'run_id=%', r;
end $$;
select run_id, version_id, cardinality(price_ids) precos, pro_v3_status from backup_plano_teste.execucao where revertido_em is null;
