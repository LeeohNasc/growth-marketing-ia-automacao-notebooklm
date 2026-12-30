-- Zellon · ROLLBACK da migration 64. Reverta o APP antes (o app da rodada 23 chama esta função).
-- Cobranças já marcadas 'DELETED' continuam assim (correto: estão excluídas no Asaas).
begin;
drop function if exists public.billing_payments_mark_missing(text, text[], timestamptz);
commit;
