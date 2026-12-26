-- Reversão da mig 57 (limite de envio persistente + privilégios padrão). Só homologação/local.
-- O app volta sozinho ao contador em memória quando a função não existe (ver lib/storage/upload-handler.ts).
begin;
alter default privileges for role postgres grant execute on functions to public;
alter default privileges for role postgres in schema public grant execute on functions to anon, authenticated;
drop function if exists public.storage_rate_check();
delete from public.auth_rate_limits where bucket like 'storage:%';
commit;
