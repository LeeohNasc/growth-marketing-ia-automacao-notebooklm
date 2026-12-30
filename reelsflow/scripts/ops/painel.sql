-- Painel da operação (somente leitura). Rodar no SQL Editor do Supabase do ambiente desejado.
-- 1) alertas abertos, mais graves primeiro
select severity, kind, message, occurrences, first_seen_at, last_seen_at
  from public.ops_alerts where resolved_at is null
 order by case severity when 'critical' then 0 when 'error' then 1 else 2 end, last_seen_at desc;
-- 2) consumo do mês frente aos tetos
select round(app.ai_month_usage_micros() / 1e6, 4) as ia_usd_mes, (select global_monthly_budget_micros / 1e6 from public.ai_settings where id = 1) as ia_teto_usd,
       app.transcribe_month_seconds() as transcricao_s_mes, (select global_monthly_seconds from public.transcribe_settings where id = 1) as transcricao_teto_s;
-- 3) assinaturas por situação
select provider, status, count(*) from public.subscriptions group by 1, 2 order by 1, 2;
-- 4) rodar as verificações agora (sem esperar o agendamento de 15 min)
select app.ops_health_check();
