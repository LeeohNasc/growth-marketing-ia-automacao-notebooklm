-- Suspende a OFERTA ANUAL no Brasil (Asaas e Stripe BRL) — reversível, sem apagar preço nem histórico.
-- Efeito: o catálogo e o checkout deixam de oferecer o anual (só preços `active` são vendidos); o mensal R$ 99,90 continua.
-- Preserva: as linhas de preço (valor R$ 899,10, ids Stripe), `billing_payments`, `billing_events` e assinaturas
-- existentes (a renovação de quem já é anual usa a linha de preço pelo id, sem exigir `active`). Stripe internacional (USD) não muda.
-- Parâmetro: livemode (false = Sandbox/teste; true = produção, só com autorização). Reativar: anual_reativar.sql.
\if :{?livemode}
\else
  \set livemode false
\endif
begin;
create schema if not exists app;
create table if not exists app.annual_offer_log (
  at timestamptz not null default now(), action text not null check (action in ('suspend', 'resume')),
  price_ids uuid[] not null, note text);
revoke all on app.annual_offer_log from public, anon, authenticated;
with s as (
  update public.billing_prices set active = false
   where market = 'br' and billing_interval = 'year' and livemode = :livemode and active
  returning id)
insert into app.annual_offer_log (action, price_ids, note)
select 'suspend', coalesce(array_agg(id), '{}'), 'oferta anual suspensa (decisão comercial: lançar só com o mensal)' from s;
commit;
select action, cardinality(price_ids) precos, at from app.annual_offer_log order by at desc limit 1;
