-- Pro V3 com 30 GB/mês de tráfego — SOMENTE homologação, para testes controlados (autorizado em 26/12/2026).
-- Não ativa a versão: o Pro V3 continua 'draft' e o Pro V1 continua 'active' (nada é aposentado).
-- O teste acontece fixando a versão (subscriptions.plan_version_id) em UM workspace de teste.
-- Reversão: scripts/billing/pro_v3_homolog_30gb_rollback.sql (restaura os valores salvos aqui).
-- Uso: psql -v ws_slug=cliente-teste-01-c0f086 -f ...  (no MCP: substitua :'ws_slug').
begin;
create table if not exists app.pro_v3_test_backup (
  id bigint generated always as identity primary key, taken_at timestamptz not null default now(),
  v3_limits jsonb not null, ws uuid not null, sub jsonb);
revoke all on app.pro_v3_test_backup from public;
do $$
declare v public.billing_plan_versions; ws uuid; s jsonb;
begin
  select * into v from public.billing_plan_versions where plan = 'pro' and version = 3;
  if v.id is null then raise exception 'pro v3 inexistente'; end if;
  if v.status <> 'draft' then raise exception 'pro v3 não está em rascunho (%): este script não muda versões ativas', v.status; end if;
  select id into ws from public.workspaces where slug = current_setting('zellon.ws_slug');
  if ws is null then raise exception 'workspace de teste não encontrado'; end if;
  if exists (select 1 from public.subscriptions where workspace_id = ws and (provider is not null or stripe_subscription_id is not null)) then
    raise exception 'o workspace tem assinatura paga: use um workspace de teste';
  end if;
  select to_jsonb(x) into s from (select plan, status, plan_version_id, limits from public.subscriptions where workspace_id = ws) x;
  insert into app.pro_v3_test_backup (v3_limits, ws, sub) values (v.limits, ws, s);
  update public.billing_plan_versions
     set limits = v.limits || jsonb_build_object('egress_bytes_month', 30::bigint * 1024 * 1024 * 1024),
         note = coalesce(note, '') || ' | 26/12: tráfego 30 GB/mês enquanto o armazenamento for Supabase (150 GB após R2 + margem validados)'
   where id = v.id;
  update public.subscriptions set plan = 'pro', plan_version_id = v.id where workspace_id = ws;
  perform app.audit(ws, 'billing.pro_v3_test_pinned', 'subscription', ws::text, jsonb_build_object('egress_gb', 30));
end $$;
commit;
