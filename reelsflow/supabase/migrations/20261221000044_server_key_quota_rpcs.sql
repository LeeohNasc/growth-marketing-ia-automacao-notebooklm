-- STATUS 15/12/2026: NÃO APLICADA em nenhum ambiente remoto (só Postgres local). Aplicar em homolog exige aprovação.
-- 44. Chave do servidor para as funções que reservam e fecham chamadas pagas (IA e transcrição).
--
-- PROBLEMA (auditoria RC1 V4.1): ai_begin/ai_finish (36–40) e transcribe_begin (43) eram executáveis por qualquer
-- usuário logado pela API do banco (/rest/v1/rpc, com o próprio JWT). Sem passar pelo servidor do app, um usuário:
--   1) reservava capacidade global do provedor (pedidos/tokens por minuto) sem chamar o provedor;
--   2) fechava a própria reserva declarando custo/tokens inflados (até US$ 100 e 2 M de tokens) → orçamento diário
--      GLOBAL esgotado → IA desligada para todos até o dia seguinte (reproduzido: tests/src/ai-abuse.test.ts);
--   3) com a transcrição ligada, gastava o teto acumulado de 600 s (contador nunca devolvido) sem transcrever.
--
-- CORREÇÃO (privilégio mínimo, sem service_role): as funções continuam exigindo a sessão do usuário (auth.uid(),
-- papel no workspace, cotas por pessoa) E passam a exigir uma chave que só o servidor do app tem. A chave:
--   - fica no servidor (variável AI_SERVER_KEY) e no banco só como hash SHA-256 (app.server_keys, fora da API);
--   - só autoriza ESTAS quatro funções: não lê nem grava tabelas, não ignora RLS, não serve para nada além disso
--     (vazamento = alguém consegue reservar/fechar chamadas como um usuário logado, nada mais);
--   - é trocada com um UPDATE do hash (sem migration).
-- transcribe_finish deixa de precisar do service_role: passa a ser chamada com a sessão do usuário + chave.
--
-- Os corpos das funções não mudam: as versões atuais vão para o schema `app` (fora da API) e as públicas viram
-- invólucros que conferem a chave. Ordem de implantação (docs/M5_MIGRATION43_AUDITORIA.md): 1) gravar o hash da
-- chave; 2) AI_SERVER_KEY no servidor; 3) esta migration; 4) app novo. Entre 3 e 4 a IA recusa (falha fechada).
-- Rollback: docs/rollback/20261221000044_down.sql.

create table app.server_keys (
  name       text primary key check (name in ('ai')),
  key_hash   text not null check (key_hash ~ '^[0-9a-f]{64}$'),
  rotated_at timestamptz not null default now()
);
alter table app.server_keys enable row level security;
revoke all on app.server_keys from public, anon, authenticated;

create function app.server_key_ok(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_key is not null and char_length(p_key) between 32 and 200 and exists (
    select 1 from app.server_keys where name = 'ai' and key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex'));
$$;
revoke all on function app.server_key_ok(text) from public, anon, authenticated;

-- corpos atuais → schema interno (mantêm search_path = '' e as referências qualificadas)
alter function public.ai_begin(uuid, text, text, bigint, int, int) set schema app;
alter function public.ai_finish(uuid, text, text, text, int, int, bigint, int, text, int, int, int, int, int) set schema app;
alter function public.transcribe_begin(uuid, uuid, text, numeric) set schema app;
alter function public.transcribe_finish(uuid, uuid, text, text, jsonb, int, int, text) set schema app;
revoke all on function app.ai_begin(uuid, text, text, bigint, int, int) from public, anon, authenticated, service_role;
revoke all on function app.ai_finish(uuid, text, text, text, int, int, bigint, int, text, int, int, int, int, int) from public, anon, authenticated, service_role;
revoke all on function app.transcribe_begin(uuid, uuid, text, numeric) from public, anon, authenticated, service_role;
revoke all on function app.transcribe_finish(uuid, uuid, text, text, jsonb, int, int, text) from public, anon, authenticated, service_role;

create function public.ai_begin(
  p_workspace uuid, p_feature text, p_tier text, p_est_cost_micros bigint, p_est_tokens int default 0, p_est_requests int default 1, p_server_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not app.server_key_ok(p_server_key) then raise exception 'server key required' using errcode = '42501'; end if;
  return app.ai_begin(p_workspace, p_feature, p_tier, p_est_cost_micros, p_est_tokens, p_est_requests);
end $$;

create function public.ai_finish(
  p_id uuid, p_token text, p_status text, p_model text, p_input_tokens int, p_output_tokens int,
  p_cost_micros bigint, p_latency_ms int, p_error_code text,
  p_rl_limit_requests int default null, p_rl_remaining_requests int default null, p_rl_limit_tokens int default null,
  p_rl_remaining_tokens int default null, p_requests int default null, p_server_key text default null)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if not app.server_key_ok(p_server_key) then raise exception 'server key required' using errcode = '42501'; end if;
  return app.ai_finish(p_id, p_token, p_status, p_model, p_input_tokens, p_output_tokens, p_cost_micros, p_latency_ms, p_error_code,
                       p_rl_limit_requests, p_rl_remaining_requests, p_rl_limit_tokens, p_rl_remaining_tokens, p_requests);
end $$;

create function public.transcribe_begin(p_workspace uuid, p_media uuid, p_language text, p_audio_seconds numeric, p_server_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not app.server_key_ok(p_server_key) then raise exception 'server key required' using errcode = '42501'; end if;
  return app.transcribe_begin(p_workspace, p_media, p_language, p_audio_seconds);
end $$;

-- Fechamento com a sessão do usuário: o dono do job é auth.uid() (não um parâmetro), mais o token do job e a chave.
create function public.transcribe_finish(
  p_job uuid, p_token text, p_status text, p_segments jsonb, p_duration_ms int, p_latency_ms int, p_error_code text, p_server_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not app.server_key_ok(p_server_key) then raise exception 'server key required' using errcode = '42501'; end if;
  return app.transcribe_finish(p_job, auth.uid(), p_token, p_status, p_segments, p_duration_ms, p_latency_ms, p_error_code);
end $$;

revoke all on function public.ai_begin(uuid, text, text, bigint, int, int, text) from public, anon, authenticated, service_role;
revoke all on function public.ai_finish(uuid, text, text, text, int, int, bigint, int, text, int, int, int, int, int, text) from public, anon, authenticated, service_role;
revoke all on function public.transcribe_begin(uuid, uuid, text, numeric, text) from public, anon, authenticated, service_role;
revoke all on function public.transcribe_finish(uuid, text, text, jsonb, int, int, text, text) from public, anon, authenticated, service_role;
grant execute on function public.ai_begin(uuid, text, text, bigint, int, int, text) to authenticated;
grant execute on function public.ai_finish(uuid, text, text, text, int, int, bigint, int, text, int, int, int, int, int, text) to authenticated;
grant execute on function public.transcribe_begin(uuid, uuid, text, numeric, text) to authenticated;
grant execute on function public.transcribe_finish(uuid, text, text, jsonb, int, int, text, text) to authenticated;
