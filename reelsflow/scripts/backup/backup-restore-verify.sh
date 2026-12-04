#!/usr/bin/env bash
# Backup lógico + restauração ISOLADA + verificação tabela a tabela.
#
# Faz:
#   1. dump de papéis, esquema e dados (Supabase CLI `db dump`, o método recomendado pela Supabase para o plano Free);
#   2. sobe um Supabase local DESCARTÁVEL (banco + Auth + Storage, projeto "rfrestore", portas 579xx), sem migrations,
#      porque os esquemas auth/storage precisam estar na versão que o Auth/Storage mantêm (um Postgres puro não serve);
#   3. restaura o dump nele (procedimento oficial: roles → schema → data com session_replication_role=replica);
#   4. compara origem × restaurado: contagem e hash (md5 do conteúdo ordenado) de cada tabela de
#      public, auth.users, auth.identities e storage.objects/buckets; e a estrutura de segurança
#      (texto de todas as políticas, tabelas com RLS, funções e gatilhos);
#   5. remove o banco descartável (os arquivos de dump ficam em <pasta>).
#
# NÃO altera a origem (somente leitura). NÃO copia os ARQUIVOS do Storage (vídeos, miniaturas): o banco só
# guarda os metadados; o backup dos arquivos é um passo separado (ver docs/studio/HOMOLOGACAO_FASE1.md).
#
# uso:  SOURCE_DB_URL='postgresql://…' bash scripts/backup/backup-restore-verify.sh <pasta-saida>
#       A URL vem de variável de ambiente e nunca é impressa. Para produção, quem roda é o dono do projeto,
#       na própria máquina (a senha do banco não deve ser colada em chat nem em arquivo versionado).
set -euo pipefail
OUT="${1:?pasta de saída}"
: "${SOURCE_DB_URL:?defina SOURCE_DB_URL}"
STACK="$(mktemp -d)/rfrestore"
CLI="npx -y supabase@3.5.0"
mkdir -p "$OUT"
for c in docker psql npx; do command -v $c >/dev/null || { echo "falta $c"; exit 1; }; done

echo "1/5 dump (papéis, esquema, dados)"
t0=$(date +%s)
$CLI db dump --db-url "$SOURCE_DB_URL" --role-only -f "$OUT/roles.sql" >/dev/null 2>&1
$CLI db dump --db-url "$SOURCE_DB_URL" -f "$OUT/schema.sql" >/dev/null 2>&1
$CLI db dump --db-url "$SOURCE_DB_URL" --data-only --use-copy -f "$OUT/data.sql" >/dev/null 2>&1
echo "   $(du -ch "$OUT"/*.sql | tail -1 | cut -f1) em $(( $(date +%s) - t0 )) s"
# `db dump` omite os esquemas gerenciados (auth, storage). As TABELAS deles voltam pelo dump de dados, mas as
# POLÍTICAS RLS que as migrations criaram em storage.objects não: sem elas, ninguém envia nem lê arquivos.
# Por isso são exportadas à parte, a partir do catálogo da origem.
psql "$SOURCE_DB_URL" -XtA -v ON_ERROR_STOP=1 > "$OUT/storage_policies.sql" <<'SQL'
select format('drop policy if exists %I on %I.%I;' || chr(10) || 'create policy %I on %I.%I as %s for %s to %s%s%s;',
              policyname, schemaname, tablename, policyname, schemaname, tablename, permissive, cmd,
              (select string_agg(quote_ident(r), ', ') from unnest(roles) r),
              coalesce(' using (' || qual || ')', ''), coalesce(' with check (' || with_check || ')', ''))
from pg_policies where schemaname = 'storage' order by policyname;
SQL
echo "   políticas de storage exportadas: $(grep -c '^create policy' "$OUT/storage_policies.sql")"
sha256sum "$OUT"/roles.sql "$OUT"/schema.sql "$OUT"/data.sql "$OUT"/storage_policies.sql > "$OUT/SHA256SUMS"

echo "2/5 Supabase descartável (projeto rfrestore)"
mkdir -p "$STACK/supabase/migrations"
cat > "$STACK/supabase/config.toml" <<CFG
project_id = "rfrestore"
[api]
port = 57921
[db]
port = 57922
shadow_port = 57920
major_version = 17
[db.pooler]
enabled = false
port = 57929
[studio]
enabled = false
port = 57923
[local_smtp]
enabled = false
port = 57924
CFG
cleanup() { (cd "$STACK" && $CLI stop --no-backup >/dev/null 2>&1) || true; }
trap cleanup EXIT
(cd "$STACK" && $CLI start -x studio,realtime,edge-runtime,imgproxy,mailpit,vector,logflare,postgres-meta,supavisor >/dev/null)
DST="postgresql://postgres:postgres@127.0.0.1:57922/postgres"
# Restaura como supabase_admin (superusuário do stack LOCAL): tabelas de auth/storage pertencem aos papéis dos serviços.
DST_ADMIN="postgresql://supabase_admin:postgres@127.0.0.1:57922/postgres"

echo "3/5 restauração"
t0=$(date +%s)
psql "$DST_ADMIN" -X -q --single-transaction -v ON_ERROR_STOP=1 \
  -f "$OUT/roles.sql" -f "$OUT/schema.sql" -c 'SET session_replication_role = replica' -f "$OUT/data.sql" \
  -c 'SET session_replication_role = origin' -f "$OUT/storage_policies.sql" > "$OUT/restore.log" 2>&1 \
  || { echo "   FALHOU (ver $OUT/restore.log)"; tail -5 "$OUT/restore.log"; exit 1; }
echo "   ok em $(( $(date +%s) - t0 )) s"

echo "4/5 verificação tabela a tabela"
TABLES_SQL="select format('%I.%I', schemaname, tablename) from pg_tables
  where schemaname = 'public' or (schemaname, tablename) in (('auth','users'),('auth','identities'),('storage','objects'),('storage','buckets'))
  order by 1"
fp() { psql "$1" -XtA -c "select count(*)::text || ':' || coalesce(md5(string_agg(t::text, '|' order by t::text)), '-') from $2 t"; }
ok=0; bad=0
while read -r t; do
  [[ -z "$t" ]] && continue
  a=$(fp "$SOURCE_DB_URL" "$t"); b=$(fp "$DST" "$t" 2>/dev/null || echo "ausente")
  if [[ "$a" == "$b" ]]; then ok=$((ok + 1)); else bad=$((bad + 1)); echo "   DIFERENTE $t  origem=${a%%:*} linhas  restaurado=${b%%:*}"; fi
  echo "$t ${a%%:*} $([[ "$a" == "$b" ]] && echo OK || echo DIFERENTE)" >> "$OUT/verificacao.txt"
done < <(psql "$SOURCE_DB_URL" -XtA -c "$TABLES_SQL")
echo "   $ok tabelas idênticas, $bad diferentes (detalhe em $OUT/verificacao.txt)"
# Estrutura de segurança: políticas, RLS ligado, funções e gatilhos dos esquemas da aplicação.
STRUCT_SQL="select 'politicas=' || (select count(*) || '/' || md5(string_agg(schemaname||tablename||policyname||cmd||coalesce(qual,'')||coalesce(with_check,''), '|' order by schemaname, tablename, policyname)) from pg_policies where schemaname in ('public','storage'))
  || ' rls=' || (select count(*) from pg_tables where schemaname = 'public' and rowsecurity)
  || ' funcoes=' || (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','app'))
  || ' gatilhos=' || (select count(*) from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and not g.tgisinternal)"
sa=$(psql "$SOURCE_DB_URL" -XtA -c "$STRUCT_SQL"); sb=$(psql "$DST" -XtA -c "$STRUCT_SQL")
echo "   estrutura origem:     $sa"; echo "   estrutura restaurada: $sb"
[[ "$sa" == "$sb" ]] || bad=$((bad + 1))

echo "5/5 limpeza do Supabase descartável"
[[ $bad -eq 0 ]] && echo "RESULTADO: restauração isolada COMPROVADA" || { echo "RESULTADO: restauração com DIFERENÇAS"; exit 2; }
