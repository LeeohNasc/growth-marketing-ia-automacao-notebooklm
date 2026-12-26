-- 58 · Limite da rota de envio S3/R2 reduzido para 120/min e 1.500/h por usuário (antes 600 e 6.000).
-- Uso legítimo: ~5 chamadas por arquivo (máx. 50 MB) → 24 arquivos/min e 300/h por usuário.
-- Só troca os números; permissões (authenticated, service_role) são preservadas pelo create or replace.
-- Rollback: docs/rollback/m58_homologacao.sql.
create or replace function public.storage_rate_check()
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := auth.uid(); h text; w record; v_start timestamptz; v_hits integer;
        v_allowed boolean := true; v_retry integer := 0;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  h := encode(sha256(convert_to('storage|' || uid::text, 'UTF8')), 'hex');
  for w in select * from (values ('storage:user_min', 120, 60), ('storage:user_hour', 1500, 3600)) v(bucket, max_hits, secs) loop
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
