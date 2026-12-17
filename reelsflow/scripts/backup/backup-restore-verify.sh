#!/usr/bin/env bash
# Backup lógico + cópia dos arquivos do Storage + restauração ISOLADA + verificação automática origem × destino.
#
#   1. dump de papéis, esquema e dados (Supabase CLI `db dump`) + o que o `db dump` NÃO leva e é exportado do catálogo:
#      políticas e gatilhos dos esquemas gerenciados (storage, auth), jobs do pg_cron, nomes dos segredos do Vault;
#   2. (opcional, recomendado) cópia de todos os arquivos do Storage com conferência de tamanho/MD5 contra o banco;
#   3. sobe um Supabase local DESCARTÁVEL (projeto rfrestore, só 127.0.0.1) e restaura tudo nele;
#      os jobs do pg_cron voltam DESATIVADOS (o comando chama a Edge Function de produção);
#   4. compara: contagem + hash de cada tabela (public, auth, storage, histórico de migrations), políticas, RLS, grants,
#      papéis, extensões, CORPO das funções, gatilhos, jobs; arquivos do Storage por sha256 lidos do destino;
#      referências banco → Storage (caminhos em media_assets/editorial_cards sem arquivo);
#   5. derruba o destino. Os arquivos do backup ficam em <pasta-saida> (CONTÉM DADOS PESSOAIS: guardar cifrado).
#
# NÃO altera a origem (só leitura). Nunca restaura sobre a origem: o destino é sempre um stack local novo, e o script
# aborta se a porta dele já estiver em uso ou coincidir com a origem.
#
# uso:
#   export SOURCE_DB_URL='postgresql://…'            # obrigatório (senha nunca vai para argv nem para os logs)
#   export SOURCE_STORAGE_URL='https://<ref>.supabase.co' SOURCE_SERVICE_KEY='…'   # para copiar os arquivos
#   bash scripts/backup/backup-restore-verify.sh <pasta-saida>
# Sem as variáveis do Storage o banco é verificado, mas o resultado final é PARCIAL (arquivos não protegidos).
# Opcional: RESTORE_PORT_BASE (padrão 58920; usa base..base+9).
set -Eeuo pipefail
umask 077
OUT="${1:?pasta de saída}"
: "${SOURCE_DB_URL:?defina SOURCE_DB_URL}"
HERE="$(cd "$(dirname "$0")" && pwd)"
BASE="${RESTORE_PORT_BASE:-58920}"
API_PORT=$((BASE + 1)) DB_PORT=$((BASE + 2))
CLI=(npx -y supabase@3.5.0)
for c in docker psql npx node python3; do command -v $c >/dev/null || { echo "falta $c"; exit 1; }; done
mkdir -p "$OUT"
[[ -z "$(ls -A "$OUT" 2>/dev/null)" ]] || { echo "pasta de saída precisa estar vazia: $OUT"; exit 1; }
LOG="$OUT/execucao.log"

# Senha fora da URL: vai para PGPASSWORD (ambiente), que psql e o Supabase CLI leem; não aparece em `ps` nem em logs.
read -r SRC SRC_HOST SRC_PORT < <(python3 - <<'PY'
import os, urllib.parse as u
p = u.urlsplit(os.environ["SOURCE_DB_URL"])
net = (u.quote(u.unquote(p.username or ""), safe="") + "@" if p.username else "") + (p.hostname or "") + (f":{p.port}" if p.port else "")
print(u.urlunsplit((p.scheme, net, p.path, p.query, "")), p.hostname or "", p.port or 5432)
PY
)
export PGPASSWORD="$(python3 -c 'import os,urllib.parse as u; print(u.unquote(u.urlsplit(os.environ["SOURCE_DB_URL"]).password or ""))')"
unset SOURCE_DB_URL
redact() { sed -E 's#(postgres(ql)?://[^:/@]*):[^@]*@#\1:***@#g; s#(Bearer |apikey: )[A-Za-z0-9._-]+#\1***#g; s#eyJ[A-Za-z0-9._-]{20,}#<jwt>#g; s#sb_(secret|publishable)_[A-Za-z0-9_-]+#sb_\1_***#g; s#(\"[A-Z0-9_]*(SECRET|KEY)[A-Z0-9_]*\":\")[^\"]+#\1***#g'; }
run() { "$@" 2>&1 | redact >> "$LOG"; return "${PIPESTATUS[0]}"; }
# BACKUP_PUBLIC_LOG=1 (CI com logs públicos): nunca imprime trechos de dados nem contagens de linhas.
PUB="${BACKUP_PUBLIC_LOG:-0}"
fail() {
  echo "   FALHOU: $1"
  if [[ $PUB == 1 ]]; then grep -m3 -oiE '(error|fatal)[: ][^"(]{0,100}' "$LOG" | redact || true; else echo "   (ver $LOG)"; tail -5 "$LOG" | redact; fi
  exit 1
}
q() { psql "$1" -XtA -v ON_ERROR_STOP=1 -c "$2"; }

# Guardas do destino: só local, porta livre, diferente da origem.
if [[ "$SRC_HOST" =~ ^(127\.0\.0\.1|localhost)$ && "$SRC_PORT" == "$DB_PORT" ]]; then echo "origem e destino na mesma porta"; exit 1; fi
for p in "$API_PORT" "$DB_PORT"; do
  (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null && { echo "porta $p já em uso: escolha outra RESTORE_PORT_BASE"; exit 1; }
done

echo "1/6 dump (papéis, esquema, dados) + objetos fora do db dump"
t0=$(date +%s)
run "${CLI[@]}" db dump --db-url "$SRC" --role-only -f "$OUT/roles.sql" || fail "dump de papéis"
run "${CLI[@]}" db dump --db-url "$SRC" -f "$OUT/schema.sql" || fail "dump de esquema"
run "${CLI[@]}" db dump --db-url "$SRC" --data-only --use-copy -f "$OUT/data.sql" || fail "dump de dados"
# Políticas de storage (o db dump omite esquemas gerenciados; sem elas ninguém envia nem lê arquivos).
q "$SRC" "select format('drop policy if exists %I on %I.%I;' || chr(10) || 'create policy %I on %I.%I as %s for %s to %s%s%s;',
  policyname, schemaname, tablename, policyname, schemaname, tablename, permissive, cmd,
  (select string_agg(quote_ident(r), ', ') from unnest(roles) r),
  coalesce(' using (' || qual || ')', ''), coalesce(' with check (' || with_check || ')', ''))
  from pg_policies where schemaname in ('storage','auth') order by schemaname, tablename, policyname" > "$OUT/managed_policies.sql"
# Gatilhos da aplicação em tabelas de auth/storage (ex.: criação de perfil em auth.users).
q "$SRC" "select format('drop trigger if exists %I on %I.%I;', g.tgname, n.nspname, c.relname) || chr(10) || pg_get_triggerdef(g.oid) || ';'
  from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace
  join pg_proc p on p.oid = g.tgfoid join pg_namespace pn on pn.oid = p.pronamespace
  where n.nspname in ('auth','storage') and not g.tgisinternal and pn.nspname not in ('auth','storage')
  order by 1" > "$OUT/managed_triggers.sql"
# Permissões (GRANT/REVOKE) de esquemas, tabelas, sequências e funções da aplicação: o db dump não reproduz os REVOKE
# feitos sobre os privilégios padrão da Supabase (sem isto, anon/authenticated voltam com acesso total a tabelas internas).
q "$SRC" "with o as (
    select 'SCHEMA' k, quote_ident(nspname) obj, nspacl acl, nspowner own from pg_namespace where nspname in ('public','app')
    union all select case c.relkind when 'S' then 'SEQUENCE' else 'TABLE' end, format('%I.%I', n.nspname, c.relname), c.relacl, c.relowner
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public','app') and c.relkind in ('r','p','v','m','S')
    union all select case p.prokind when 'p' then 'PROCEDURE' else 'FUNCTION' end, format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)), p.proacl, p.proowner
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','app') and p.prokind in ('f','p'))
  select format('revoke all on %s %s from public, anon, authenticated, service_role;', k, obj)
    || coalesce((select string_agg(format(' grant %s on %s %s to %s;', a.privilege_type, k, obj,
         case a.grantee when 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end), '' order by a.grantee, a.privilege_type)
       from aclexplode(o.acl) a where a.grantee <> o.own), '')
  from o where o.acl is not null order by k, obj" > "$OUT/grants.sql"
# Histórico de migrations do CLI (fica fora do db dump): sem ele, um `db push` futuro tentaria reaplicar tudo.
q "$SRC" "select 'create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations ('
    || string_agg(format('%I %s', attname, format_type(atttypid, atttypmod)), ', ' order by attnum) || ', primary key (version));'
  from pg_attribute where attrelid = 'supabase_migrations.schema_migrations'::regclass and attnum > 0 and not attisdropped
  union all select * from (select format('insert into supabase_migrations.schema_migrations select * from json_populate_record(null::supabase_migrations.schema_migrations, %L) on conflict do nothing;', to_jsonb(t))
  from supabase_migrations.schema_migrations t order by version) x" > "$OUT/migration_history.sql" 2>/dev/null || : > "$OUT/migration_history.sql"
# Jobs do pg_cron (voltam DESATIVADOS; reativar é decisão manual do runbook).
HAS_CRON=$(q "$SRC" "select count(*) from pg_extension where extname = 'pg_cron'")
if [[ "$HAS_CRON" == 1 ]]; then
  q "$SRC" "select format('select cron.unschedule(%L) where exists (select 1 from cron.job where jobname = %L);', jobname, jobname)
    || chr(10) || format('select cron.alter_job(cron.schedule(%L, %L, %L), active := false); -- origem: active=%s', jobname, schedule, command, active)
    from cron.job order by jobname" > "$OUT/cron_jobs.sql"
else : > "$OUT/cron_jobs.sql"; fi
# Vault: só os NOMES (os valores são cifrados com a chave do projeto e não são restauráveis em outro projeto).
q "$SRC" "select name from vault.secrets order by name" > "$OUT/vault_secret_names.txt" 2>/dev/null || : > "$OUT/vault_secret_names.txt"
echo "   $(du -ch "$OUT"/*.sql | tail -1 | cut -f1) em $(( $(date +%s) - t0 )) s · políticas gerenciadas $(grep -c '^create policy' "$OUT/managed_policies.sql" || true) · gatilhos $(grep -c '^CREATE' "$OUT/managed_triggers.sql" || true) · cron $(grep -c 'cron.schedule' "$OUT/cron_jobs.sql" || true) · segredos (nomes) $(wc -l < "$OUT/vault_secret_names.txt")"

echo "2/6 arquivos do Storage"
STORAGE=0
if [[ -n "${SOURCE_STORAGE_URL:-}" && -n "${SOURCE_SERVICE_KEY:-}" ]]; then
  q "$SRC" "select bucket_id, name, coalesce(metadata->>'size',''), coalesce(metadata->>'eTag',''), coalesce(metadata->>'mimetype','')
    from storage.objects order by bucket_id, name" | tr '|' '\t' > "$OUT/storage_objects.tsv"
  STORAGE_URL="$SOURCE_STORAGE_URL" STORAGE_SERVICE_KEY="$SOURCE_SERVICE_KEY" node "$HERE/storage-files.mjs" backup "$OUT" | tee -a "$LOG" \
    || fail "cópia dos arquivos (manifesto parcial em $OUT/storage_manifest.tsv)"
  STORAGE=1
else
  echo "   PULADO: defina SOURCE_STORAGE_URL e SOURCE_SERVICE_KEY (arquivos NÃO protegidos por esta execução)"
fi
unset SOURCE_SERVICE_KEY
(cd "$OUT" && sha256sum ./*.sql ./*.txt ./*.tsv 2>/dev/null > SHA256SUMS)
# Storage vazio é válido (nenhum arquivo): a pasta pode não existir.
[[ $STORAGE == 1 ]] && { mkdir -p "$OUT/storage"; (cd "$OUT" && find storage -type f -print0 | sort -z | xargs -0 -r sha256sum >> SHA256SUMS); }

echo "3/6 Supabase descartável (projeto rfrestore, portas $BASE–$((BASE + 9)), só local)"
STACK="$(mktemp -d)/rfrestore"
mkdir -p "$STACK/supabase/migrations"
cat > "$STACK/supabase/config.toml" <<CFG
project_id = "rfrestore"
[api]
port = $API_PORT
[db]
port = $DB_PORT
shadow_port = $BASE
major_version = 17
[db.pooler]
enabled = false
port = $((BASE + 9))
[studio]
enabled = false
port = $((BASE + 3))
[local_smtp]
enabled = false
port = $((BASE + 4))
CFG
cleanup() { (cd "$STACK" && PGPASSWORD= "${CLI[@]}" stop --no-backup >/dev/null 2>&1) || true; rm -rf "$(dirname "$STACK")"; }
trap cleanup EXIT
(cd "$STACK" && run "${CLI[@]}" start -x studio,realtime,edge-runtime,imgproxy,mailpit,vector,logflare,postgres-meta,supavisor) || fail "subir stack"
DST="postgresql://postgres:postgres@127.0.0.1:$DB_PORT/postgres"
DST_ADMIN="postgresql://supabase_admin:postgres@127.0.0.1:$DB_PORT/postgres"   # superusuário do stack LOCAL
DST_KEY=$(cd "$STACK" && "${CLI[@]}" status -o env 2>/dev/null | sed -n 's/^SERVICE_ROLE_KEY="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p')

echo "4/6 restauração"
t0=$(date +%s)
psql "$DST_ADMIN" -X -q --single-transaction -v ON_ERROR_STOP=1 \
  -f "$OUT/roles.sql" -f "$OUT/schema.sql" -c 'SET session_replication_role = replica' -f "$OUT/data.sql" \
  -c 'SET session_replication_role = origin' -f "$OUT/managed_policies.sql" -f "$OUT/managed_triggers.sql" \
  -f "$OUT/cron_jobs.sql" -f "$OUT/grants.sql" -f "$OUT/migration_history.sql" > "$OUT/restore.log" 2>&1 || { echo "   FALHOU a restauração"; if [[ $PUB == 1 ]]; then grep -m1 -oE '^psql:[^ ]+:[0-9]+: ERROR: [a-z ]{0,60}' "$OUT/restore.log" | sed "s#$OUT/##" || true; else tail -5 "$OUT/restore.log"; fi; exit 1; }
if [[ $STORAGE == 1 ]]; then
  # Arquivos vão direto para o backend do stack local, na versão registrada em storage.objects (linhas ficam idênticas).
  STAGE="$STACK/files/stub/stub"
  while IFS='|' read -r b n v; do
    [[ -f "$OUT/storage/$b/$n" ]] || continue
    mkdir -p "$STAGE/$b/$n" && ln "$OUT/storage/$b/$n" "$STAGE/$b/$n/$v" 2>/dev/null || cp "$OUT/storage/$b/$n" "$STAGE/$b/$n/$v"
  done < <(q "$DST" "select bucket_id, name, version from storage.objects")
  [[ -d "$STAGE" ]] && docker cp "$STACK/files/stub/." supabase_storage_rfrestore:/mnt/stub/ >/dev/null
fi
echo "   ok em $(( $(date +%s) - t0 )) s"

echo "5/6 verificação origem × restaurado"
bad=0; ok=0; : > "$OUT/verificacao.txt"
TABLES_SQL="select format('%I.%I', schemaname, tablename) from pg_tables
  where schemaname in ('public','auth','storage','supabase_migrations')
    and (schemaname, tablename) not in (('auth','schema_migrations'),('storage','migrations'))
  order by 1"
# to_jsonb: hash independe da ordem das colunas.
fp() { psql "$1" -XtA -c "select count(*)::text || ':' || coalesce(md5(string_agg(to_jsonb(t)::text, '|' order by to_jsonb(t)::text)), '-') from $2 t" 2>/dev/null || echo "ausente"; }
while read -r t; do
  [[ -z "$t" ]] && continue
  a=$(fp "$SRC" "$t"); b=$(fp "$DST" "$t")
  if [[ "$a" == "$b" ]]; then ok=$((ok + 1)); r=OK; else bad=$((bad + 1)); r=DIFERENTE; if [[ $PUB == 1 ]]; then echo "   DIFERENTE $t"; else echo "   DIFERENTE $t  origem=${a%%:*}  restaurado=${b%%:*}"; fi; fi
  echo "tabela $t ${a%%:*} $r" >> "$OUT/verificacao.txt"
done < <(q "$SRC" "$TABLES_SQL")
echo "   tabelas: $ok idênticas, $bad diferentes"
# Cada verificação grava as linhas da origem e do destino em estrutura/ e compara o texto inteiro (diff legível).
CHECKS=(
  "politicas|select schemaname||'.'||tablename||' '||policyname||' '||permissive||' '||cmd||' '||roles::text||' '||coalesce(qual,'')||' '||coalesce(with_check,'') from pg_policies where schemaname in ('public','app','storage','auth') order by 1"
  "rls|select schemaname||'.'||tablename from pg_tables where schemaname in ('public','app','storage','auth') and rowsecurity order by 1"
  "grants|select n.nspname||'.'||c.relname||' '||coalesce((select string_agg(a::text, ',' order by a::text) from unnest(c.relacl) a),'') from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public','app') and c.relkind in ('r','v','m','S') order by 1"
  "funcoes|select md5(pg_get_functiondef(p.oid))||' '||coalesce((select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a),'')||' '||n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','app') and p.prokind in ('f','p') order by 1"
  "gatilhos|select pg_get_triggerdef(g.oid) from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace join pg_proc p on p.oid = g.tgfoid join pg_namespace pn on pn.oid = p.pronamespace where not g.tgisinternal and (n.nspname in ('public','app') or pn.nspname in ('public','app')) order by 1"
  "papeis|select rolname from pg_roles where rolname !~ '^pg_' order by 1"
  "extensoes|select extname||'@'||extversion from pg_extension order by 1"
  "cron|select jobname||' '||schedule||' '||md5(command) from cron.job order by 1"
  "storage_refs|with r as (select storage_path p from public.media_assets union select thumbnail_path from public.media_assets union select avatar_path from public.editorial_cards union select unnest(media_paths) from public.editorial_cards) select 'sem_arquivo=' || (select count(*) from r where p is not null and not exists (select 1 from storage.objects o where o.name = r.p)) || ' sem_referencia=' || (select count(*) from storage.objects o where not exists (select 1 from r where r.p = o.name))"
)
mkdir -p "$OUT/estrutura"
for c in "${CHECKS[@]}"; do
  k=${c%%|*}; s=${c#*|}
  q "$SRC" "$s" > "$OUT/estrutura/$k.origem" 2>&1 || true
  q "$DST" "$s" > "$OUT/estrutura/$k.destino" 2>&1 || true
  # Extensões: o stack local pode ter versões diferentes das gerenciadas pela Supabase → só registra.
  if cmp -s "$OUT/estrutura/$k.origem" "$OUT/estrutura/$k.destino"; then r=OK; elif [[ $k == extensoes ]]; then r=AVISO; else r=DIFERENTE; bad=$((bad + 1)); fi
  printf '%-12s %s (%s itens)\n' "$k" "$r" "$(wc -l < "$OUT/estrutura/$k.origem")" | tee -a "$OUT/verificacao.txt" | sed 's/^/   /'
  [[ $r == OK ]] || { diff "$OUT/estrutura/$k.origem" "$OUT/estrutura/$k.destino" || true; } | head -6 | cut -c1-200 | sed 's/^/      /' | tee -a "$OUT/verificacao.txt" || true
done
[[ "$(q "$DST" "select count(*) from cron.job where active" 2>/dev/null || echo 0)" == 0 ]] || { echo "   jobs do cron ATIVOS no destino"; bad=$((bad + 1)); }
echo "segredos do vault (só nomes, recriar à mão): $(paste -sd, "$OUT/vault_secret_names.txt")" >> "$OUT/verificacao.txt"
if [[ $STORAGE == 1 ]]; then
  if STORAGE_URL="http://127.0.0.1:$API_PORT" STORAGE_SERVICE_KEY="$DST_KEY" node "$HERE/storage-files.mjs" verify "$OUT" | tee -a "$OUT/verificacao.txt"; then
    echo "arquivos OK" >> "$OUT/verificacao.txt"
  else bad=$((bad + 1)); fi
  [[ "$(wc -l < "$OUT/storage_manifest.tsv")" == "$(q "$DST" 'select count(*) from storage.objects')" ]] \
    || { echo "   manifesto e storage.objects com contagens diferentes"; bad=$((bad + 1)); }
fi

echo "6/6 limpeza do Supabase descartável"
if [[ $bad -ne 0 ]]; then echo "RESULTADO: restauração com DIFERENÇAS ($bad)"; exit 2; fi
if [[ $STORAGE == 1 ]]; then echo "RESULTADO: restauração isolada COMPROVADA (banco + arquivos)"
else echo "RESULTADO: banco COMPROVADO; arquivos do Storage NÃO cobertos (PARCIAL)"; exit 3; fi
