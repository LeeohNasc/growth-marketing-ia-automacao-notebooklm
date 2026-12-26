-- 57 · Limite de requisições global e persistente para a rota de envio S3/R2 + endurecimento de privilégios.
--
-- 1. public.storage_rate_check(): conta a chamada do PRÓPRIO usuário (auth.uid(), nada vem do chamador — não dá para
--    esgotar o limite de outra pessoa) em duas janelas fixas, na tabela já existente public.auth_rate_limits.
--    Vale para todas as instâncias do app (antes: contador em memória, por instância).
-- 2. Privilégios padrão: funções NOVAS criadas pelo postgres no esquema public deixam de ser executáveis por
--    anon/authenticated/PUBLIC automaticamente; cada migration passa a conceder explicitamente. Nada muda nas
--    funções que já existem (as concessões delas continuam como estão).
-- Rollback: docs/rollback/m57_homologacao.sql.

create or replace function public.storage_rate_check()
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := auth.uid(); h text; w record; v_start timestamptz; v_hits integer;
        v_allowed boolean := true; v_retry integer := 0;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  h := encode(sha256(convert_to('storage|' || uid::text, 'UTF8')), 'hex');
  for w in select * from (values ('storage:user_min', 600, 60), ('storage:user_hour', 6000, 3600)) v(bucket, max_hits, secs) loop
    v_start := to_timestamp(floor(extract(epoch from now()) / w.secs) * w.secs);
    insert into public.auth_rate_limits as r (bucket, key_hash, window_start, hits)
    values (w.bucket, h, v_start, 1)
    on conflict (bucket, key_hash, window_start) do update set hits = r.hits + 1
    returning hits into v_hits;
    if v_hits > w.max_hits then
      v_allowed := false;
      v_retry := greatest(v_retry, ceil(extract(epoch from (v_start + make_interval(secs => w.secs) - now())))::integer);
    end if;
  end loop;
  delete from public.auth_rate_limits where ctid in (
    select ctid from public.auth_rate_limits where window_start < now() - interval '1 day' limit 50);
  return jsonb_build_object('allowed', v_allowed, 'retry_after', v_retry);
end $$;
revoke all on function public.storage_rate_check() from public, anon;
grant execute on function public.storage_rate_check() to authenticated, service_role;

-- O EXECUTE para PUBLIC é padrão GLOBAL do Postgres (não sai com revoke por esquema); o do anon/authenticated é por
-- esquema (Supabase). Os dois são retirados para funções criadas daqui em diante pelo postgres. Consequência: função
-- nova usada por política RLS ou chamada pelo app precisa de `grant execute` explícito na própria migration.
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public revoke execute on functions from public, anon, authenticated;
