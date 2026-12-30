-- Zellon · ROLLBACK da migration 63 (billing_asaas_abandon). Não é aplicado automaticamente.
-- Reverta o APP antes (o app da rodada 21 chama estas funções; o anterior não). Perde-se só o registro
-- abandoned_at/abandon_claimed_at; o histórico em audit_logs é mantido. Assinaturas já removidas no Asaas
-- continuam removidas (não há como "desremover" no Asaas).
begin;
drop function if exists public.billing_asaas_abandon_finish(uuid, text, jsonb);
drop function if exists public.billing_asaas_abandon_claim(uuid);
drop function if exists public.billing_asaas_abandon_candidates(interval, integer);
alter table public.billing_checkout_sessions drop column if exists abandon_claimed_at, drop column if exists abandoned_at;
commit;
