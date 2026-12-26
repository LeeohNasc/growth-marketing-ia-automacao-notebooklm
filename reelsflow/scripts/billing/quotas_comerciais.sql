-- Cotas COMERCIAIS (fase paga) — PREPARADO, NÃO EXECUTADO. Muda o orçamento de IA: exige o portão
-- 'ai_budget_approved' em app.release_gates (registrado só com autorização do proprietário, com o valor aprovado).
-- Uso: psql -v clientes=100 -f scripts/billing/quotas_comerciais.sql   (clientes = assinantes pagantes previstos no mês)
-- Por cliente Pro V3 (limites do plano): 300 créditos de IA × US$ 0,00353 (pior caso medido) ≈ US$ 1,06/mês;
-- 300 min de transcrição = 18.000 s ≈ US$ 0,20/mês (Groq US$ 0,04/h). Teto mensal = clientes × limite do plano
-- (o orçamento escala com a receita; nunca passa do que os planos vendidos permitem). Tetos diários globais = 1/10 do
-- mensal (absorve picos sem permitir gastar o mês num dia). Teto acumulado de teste (600 s) é removido.
-- Reversão: scripts/billing/quotas_homolog.sql (volta aos valores da beta).
\if :{?clientes}
\else
  \echo 'defina -v clientes=N'
  \quit
\endif
begin;
select set_config('zellon.clientes', :'clientes', true);
do $$
declare n int := current_setting('zellon.clientes')::int;
begin
  if n < 1 or n > 100000 then raise exception 'clientes fora de 1..100000'; end if;
  if not exists (select 1 from app.release_gates where code = 'ai_budget_approved' and passed_at is not null) then
    raise exception 'portão não aprovado: ai_budget_approved (autorização do proprietário para o orçamento de IA)';
  end if;
  update public.ai_settings set enforce_plan_quotas = true,
         global_monthly_budget_micros = n::bigint * 1060000,
         global_daily_budget_micros   = greatest(500000, n::bigint * 1060000 / 10)
   where id = 1;
  update public.transcribe_settings set total_seconds_cap = null,
         global_monthly_seconds = n * 18000,
         global_daily_seconds   = greatest(3600, n * 1800)
   where id = 1;
end $$;
commit;
