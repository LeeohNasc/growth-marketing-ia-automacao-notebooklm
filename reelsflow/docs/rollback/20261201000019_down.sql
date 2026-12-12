-- ROLLBACK da migration 20261201000019 (contagem do callback de exclusão da Meta).
--
-- Recomendação: NÃO reverter. A 19 só corrige a contagem de contas afetadas em chamadas concorrentes; mesma
-- assinatura, retorno e permissões. Reverter reintroduz o defeito e não desfaz nenhum dado.
-- Se for indispensável, reaplique a definição de public.meta_data_deletion(text) da migration
-- 20261119000004_meta_integration.sql (bloco "create or replace function public.meta_data_deletion")
-- e, em seguida:
--   revoke all on function public.meta_data_deletion(text) from public, anon, authenticated;
--   grant execute on function public.meta_data_deletion(text) to service_role;
select 1;
