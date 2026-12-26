-- Cotas da homologação após a mig 59 — NÃO aumentam o orçamento atual (só reduzem o máximo possível):
-- * IA: teto mensal US$ 5,00 (antes, o teto diário de US$ 0,50 permitia até ~US$ 15,50/mês);
-- * transcrição: teto mensal 600 s (igual ao teto acumulado de 600 s, que continua valendo);
-- * cotas por plano ligadas (`enforce_plan_quotas`): só afetam workspaces com chave no plano (hoje apenas o
--   workspace de teste do Pro V3: 300 créditos e 300 min/mês). Starter/beta continua só com os tetos globais.
-- Reversão: `update public.ai_settings set global_monthly_budget_micros = null, enforce_plan_quotas = false where id = 1;
--            update public.transcribe_settings set global_monthly_seconds = null where id = 1;`
begin;
-- também repõe os tetos diários/acumulado da beta (valores vigentes em 26/12/2026), servindo de reversão do script comercial
update public.ai_settings set global_monthly_budget_micros = 5000000, enforce_plan_quotas = true, global_daily_budget_micros = 500000 where id = 1;
update public.transcribe_settings set global_monthly_seconds = 600, global_daily_seconds = 3600,
       total_seconds_cap = coalesce(total_seconds_cap, 600) where id = 1;
commit;
