-- PROPOSTA — cotas mensais de IA e transcrição por plano (complemento da migration 46).
-- NÃO É MIGRATION. NÃO APLICAR sem autorização comercial explícita. Valores são SUGESTÕES, não aprovados.
-- Escopo: só versões em RASCUNHO ('draft') — versões ativas/aposentadas são imutáveis (app.guard_plan_version).
-- Não liga a chave: ai_settings.enforce_plan_quotas continua false. Nada muda para nenhum workspace até:
--   (1) aprovar valores, (2) ativar as versões novas (processo de billing), (3) ligar enforce_plan_quotas.
-- Rollback: bloco no fim do arquivo (remove só as duas chaves das mesmas versões em rascunho).
begin;

-- Starter: não há rascunho. Cria v2 em rascunho copiando limites/recursos da v1 ativa + as duas cotas.
insert into public.billing_plan_versions (plan, version, status, limits, features, note)
select 'starter', 2, 'draft',
       v.limits || '{"ai_credits_month": 50, "video_processing_minutes_month": 30}'::jsonb,
       v.features, 'PROPOSTA RC2 — v1 + cotas mensais de IA/transcrição. NÃO aprovada.'
  from public.billing_plan_versions v
 where v.plan = 'starter' and v.status = 'active'
   and not exists (select 1 from public.billing_plan_versions x where x.plan = 'starter' and x.version = 2);

update public.billing_plan_versions set limits = limits || '{"ai_credits_month": 300, "video_processing_minutes_month": 120}'::jsonb
 where plan = 'pro' and version = 2 and status = 'draft';
update public.billing_plan_versions set limits = limits || '{"ai_credits_month": 1000, "video_processing_minutes_month": 400}'::jsonb
 where plan = 'business' and version = 1 and status = 'draft';
update public.billing_plan_versions set limits = limits || '{"ai_credits_month": 3000, "video_processing_minutes_month": 1200}'::jsonb
 where plan = 'premium' and version = 1 and status = 'draft';

-- Conferência (deve listar 4 linhas com as duas chaves).
select plan, version, status, limits->'ai_credits_month' ai, limits->'video_processing_minutes_month' vmin
  from public.billing_plan_versions where status = 'draft' order by plan;
commit;

-- ROLLBACK (manual):
-- begin;
-- update public.billing_plan_versions set limits = limits - 'ai_credits_month' - 'video_processing_minutes_month'
--  where status = 'draft' and plan in ('pro','business','premium');
-- delete from public.billing_plan_versions where plan = 'starter' and version = 2 and status = 'draft'
--   and note like 'PROPOSTA RC2%';
-- commit;
