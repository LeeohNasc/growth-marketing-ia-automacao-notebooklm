-- Reativa a oferta anual suspensa por anual_suspender.sql: reativa exatamente as linhas da última suspensão.
-- O índice único "um preço ativo por versão/periodicidade/ambiente/mercado/provedor" impede duplicidade: se outro preço
-- anual tiver sido ativado no meio tempo, a reativação falha e nada muda.
begin;
with last as (select price_ids from app.annual_offer_log where action = 'suspend' order by at desc limit 1),
r as (update public.billing_prices p set active = true from last where p.id = any (last.price_ids) and not p.active returning p.id)
insert into app.annual_offer_log (action, price_ids, note) select 'resume', coalesce(array_agg(id), '{}'), 'oferta anual reativada' from r;
commit;
select action, cardinality(price_ids) precos, at from app.annual_offer_log order by at desc limit 1;
