-- Rollback da migration 44: remove a exigência da chave do servidor (volta ao estado da 43).
-- ATENÇÃO: reabre o abuso descrito na 44 (cotas globais esgotáveis pela API do banco). Usar só junto com a volta do
-- app anterior. Sem perda de dados de negócio (app.server_keys guarda só o hash da chave).
drop function public.ai_begin(uuid, text, text, bigint, int, int, text);
drop function public.ai_finish(uuid, text, text, text, int, int, bigint, int, text, int, int, int, int, int, text);
drop function public.transcribe_begin(uuid, uuid, text, numeric, text);
drop function public.transcribe_finish(uuid, text, text, jsonb, int, int, text, text);

alter function app.ai_begin(uuid, text, text, bigint, int, int) set schema public;
alter function app.ai_finish(uuid, text, text, text, int, int, bigint, int, text, int, int, int, int, int) set schema public;
alter function app.transcribe_begin(uuid, uuid, text, numeric) set schema public;
alter function app.transcribe_finish(uuid, uuid, text, text, jsonb, int, int, text) set schema public;
grant execute on function public.ai_begin(uuid, text, text, bigint, int, int) to authenticated;
grant execute on function public.ai_finish(uuid, text, text, text, int, int, bigint, int, text, int, int, int, int, int) to authenticated;
grant execute on function public.transcribe_begin(uuid, uuid, text, numeric) to authenticated;
grant execute on function public.transcribe_finish(uuid, uuid, text, text, jsonb, int, int, text) to service_role;

drop function app.server_key_ok(text);
drop table app.server_keys;
