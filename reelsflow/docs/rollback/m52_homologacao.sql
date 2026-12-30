-- ROLLBACK da migration 52 (markets_beta) na HOMOLOGAÇÃO. Só executar com autorização.
-- Backup criado antes da aplicação (22/12/2026): schema backup_m52 (não exposto pela API) com
--   subscriptions (12), billing_prices (0), billing_plan_versions (6), functions (5 definições originais), indexes (1).
-- Não apaga dados anteriores à migration. Apaga apenas o que a 52 criou (feedback/erros/convites gerados depois dela).
begin;
drop function if exists public.beta_metrics(timestamptz);
drop table if exists public.workspace_beta_features;
drop table if exists public.client_errors, public.feedback;
drop function if exists app.rate_limit_beta_rows();
drop trigger if exists on_auth_user_beta_gate on auth.users;
drop function if exists app.enforce_beta_invite(), public.beta_signup_allowed(text), app.beta_invited(text);
drop table if exists public.beta_invites, app.beta_settings;
delete from public.billing_plan_versions where plan = 'pro' and version = 3 and status = 'draft';
drop trigger if exists subscriptions_market_guard on public.subscriptions;
drop function if exists app.guard_subscription_market();
alter table public.subscriptions drop column if exists market;
-- restaura as 5 funções originais (billing_begin_checkout, billing_price_lookup, guard_price, workspace_features, billing_sellable_price/3)
do $$ declare f record; begin
  for f in select definition from backup_m52.functions loop execute f.definition; end loop;
end $$;
drop function if exists app.billing_sellable_price(text, text, boolean, text);
drop trigger if exists billing_prices_guard on public.billing_prices;
create trigger billing_prices_guard before update on public.billing_prices for each row execute function app.guard_price();
drop index if exists public.billing_prices_one_active;
alter table public.billing_prices drop column if exists market;
do $$ declare i record; begin for i in select indexdef from backup_m52.indexes loop execute i.indexdef; end loop; end $$;
drop table if exists public.billing_markets;
delete from supabase_migrations.schema_migrations where name = 'markets_beta';
-- conferir: contagens de users/workspaces/media/subscriptions iguais às do backup; 70 políticas; 0 tabelas sem RLS
commit;
