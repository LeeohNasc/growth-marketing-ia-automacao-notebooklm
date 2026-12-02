-- CriaFlow · Limite de tentativas nas ações de autenticação (login, cadastro, recuperação, reenvio).
--
-- Por quê: o app chama o Supabase Auth a partir do SERVIDOR; os limites por IP do Auth enxergam o IP do servidor
-- (hipótese a confirmar), não o do visitante. Este limite usa o IP do visitante (e o e-mail), em janelas fixas.
--
-- Desenho:
-- - O servidor envia só HASHES (sha256) do IP e do e-mail; nada em claro fica no banco.
-- - Buckets e limites fixos aqui (lista branca); o chamador não escolhe limite nem janela.
-- - Executável por anon/authenticated (o app não tem service role em produção). Abuso possível: alguém chamar
--   direto e esgotar o bucket de um e-mail em "recuperação/reenvio" (adiar e-mails dessa pessoa por até 1 h).
--   O login só trava por IP+e-mail juntos, então não dá para bloquear o login de terceiros sem o IP deles.
-- - Linhas antigas são apagadas aos poucos a cada chamada.

create table public.auth_rate_limits (
  bucket       text not null,
  key_hash     text not null,
  window_start timestamptz not null,
  hits         integer not null default 0,
  primary key (bucket, key_hash, window_start)
);
alter table public.auth_rate_limits enable row level security;
revoke all on public.auth_rate_limits from anon, authenticated;

-- Política por bucket e tipo de chave: {limite, janela em segundos}.
create or replace function app.auth_rate_policy(p_bucket text, p_kind text)
returns table (max_hits integer, window_seconds integer) language sql immutable set search_path = '' as $$
  select p.m, p.w from (values
    ('login',  'ip',      30, 900),
    ('login',  'ipemail',  8, 900),
    ('signup', 'ip',      10, 3600),
    ('forgot', 'ip',      10, 3600),
    ('forgot', 'email',    5, 3600),
    ('resend', 'ip',      10, 3600),
    ('resend', 'email',    5, 3600)
  ) p(b, k, m, w) where p.b = p_bucket and p.k = p_kind
$$;

-- p_keys: ['ip:<sha256>', 'ipemail:<sha256>', ...]. Conta a tentativa em todas e responde se pode seguir.
create or replace function public.auth_rate_check(p_bucket text, p_keys text[])
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare k text; v_kind text; v_hash text; pol record; v_start timestamptz; v_hits integer;
        v_allowed boolean := true; v_retry integer := 0; v_seen integer := 0;
begin
  if p_bucket not in ('login', 'signup', 'forgot', 'resend') or p_keys is null or cardinality(p_keys) = 0 or cardinality(p_keys) > 3 then
    raise exception 'invalid rate limit request' using errcode = '22023';
  end if;
  foreach k in array p_keys loop
    v_kind := split_part(k, ':', 1);
    v_hash := split_part(k, ':', 2);
    if v_hash !~ '^[0-9a-f]{64}$' then raise exception 'invalid rate limit key' using errcode = '22023'; end if;
    select * into pol from app.auth_rate_policy(p_bucket, v_kind);
    if pol.max_hits is null then raise exception 'invalid rate limit key' using errcode = '22023'; end if;
    v_seen := v_seen + 1;
    v_start := to_timestamp(floor(extract(epoch from now()) / pol.window_seconds) * pol.window_seconds);
    insert into public.auth_rate_limits as r (bucket, key_hash, window_start, hits)
    values (p_bucket || ':' || v_kind, v_hash, v_start, 1)
    on conflict (bucket, key_hash, window_start) do update set hits = r.hits + 1
    returning hits into v_hits;
    if v_hits > pol.max_hits then
      v_allowed := false;
      v_retry := greatest(v_retry, ceil(extract(epoch from (v_start + make_interval(secs => pol.window_seconds) - now())))::integer);
    end if;
  end loop;
  -- Limpeza incremental (janelas encerradas há mais de 1 dia).
  delete from public.auth_rate_limits where ctid in (
    select ctid from public.auth_rate_limits where window_start < now() - interval '1 day' limit 50);
  return jsonb_build_object('allowed', v_allowed, 'retry_after', v_retry);
end $$;

revoke all on function public.auth_rate_check(text, text[]) from public;
grant execute on function public.auth_rate_check(text, text[]) to anon, authenticated, service_role;
revoke all on function app.auth_rate_policy(text, text) from public, anon, authenticated;
