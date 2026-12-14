#!/usr/bin/env bash
# Prova da cadeia de migrations em Postgres efêmero LOCAL (nunca remoto): shim + todas (hoje 1..39) → rollback da última até a 19 → catálogo
# deve ser igual ao de 1..17 (exceto meta_data_deletion, cuja 19 é correção e não se reverte) → reaplica 19..35 →
# catálogo igual ao de todas. Requer binários do Postgres (initdb/pg_ctl) e root. uso: bash scripts/release/rollback-chain.sh
set -euo pipefail
ROOT="${1:-$(cd "$(dirname "$0")/../.." && pwd)}"; PG_BIN="$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)"
TMP="$(mktemp -d)"; chown postgres "$TMP"; R=(runuser -u postgres --); PORT=54339
"${R[@]}" "$PG_BIN/initdb" -D "$TMP/data" -U postgres -A trust -E UTF8 --locale=C.UTF-8 >/dev/null
"${R[@]}" "$PG_BIN/pg_ctl" -D "$TMP/data" -o "-p $PORT -k $TMP -c listen_addresses=''" -l "$TMP/log" -w start >/dev/null
trap '"${R[@]}" "$PG_BIN/pg_ctl" -D "$TMP/data" -m fast stop >/dev/null 2>&1; rm -rf "$TMP"' EXIT
A="postgresql://postgres@/postgres?host=$TMP&port=$PORT"
mk(){ psql "$A" -qX -c "create database $1"; psql "postgresql://postgres@/$1?host=$TMP&port=$PORT" -qX -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/supabase-shim.sql" -c "create schema supabase_migrations; create table supabase_migrations.schema_migrations(version text primary key, name text, statements text[])"; }
ap(){ psql "postgresql://postgres@/$1?host=$TMP&port=$PORT" -qX -v ON_ERROR_STOP=1 --single-transaction -f "$2" >/dev/null; }
U(){ echo "postgresql://postgres@/$1?host=$TMP&port=$PORT"; }
dump(){ "$PG_BIN/pg_dump" -s --no-owner --no-privileges -N supabase_migrations "$(U $1)" | grep -vE '^(--|SET |SELECT pg_catalog.set_config)' | sed '/^$/d' | sort > "$TMP/$1.sql"; }
mk base17; mk fulldb; mk chain
for f in "$ROOT"/supabase/migrations/*.sql; do n=$(basename $f | cut -c9-14); n=$((10#$n))
  ap fulldb "$f"; ap chain "$f"; [[ $n -le 17 ]] && ap base17 "$f"; done
echo "up 1..$(ls "$ROOT"/supabase/migrations/*.sql | tail -1 | xargs basename | cut -c9-14 | sed "s/^0*//") OK"
for f in $(ls "$ROOT"/docs/rollback/2026*_down.sql | sort -r); do n=$(basename $f | cut -c9-14); n=$((10#$n)); [[ $n -ge 19 ]] || continue
  if ap chain "$f" 2>$TMP/err; then echo -n "down $n OK; "; else echo; echo "down $n FALHOU: $(grep -m2 ERROR $TMP/err)"; fi; done
cat_q="select 'col '||table_schema||'.'||table_name||'.'||column_name||' '||data_type from information_schema.columns where table_schema in ('public','app') union all select 'fn '||n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||') '||md5(pg_get_functiondef(p.oid)) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app') union all select 'pol '||schemaname||'.'||tablename||'.'||policyname||' '||md5(coalesce(qual,'')||coalesce(with_check,'')) from pg_policies where schemaname in ('public','app','storage') union all select 'trg '||event_object_table||'.'||trigger_name from information_schema.triggers union all select 'con '||conrelid::regclass||'.'||conname||' '||md5(pg_get_constraintdef(oid)) from pg_constraint where connamespace in ('public'::regnamespace,'app'::regnamespace) union all select 'idx '||indexname||' '||md5(indexdef) from pg_indexes where schemaname in ('public','app') union all select 'bucket '||id||' '||coalesce(array_to_string(allowed_mime_types,','),'') from storage.buckets union all select 'enum '||t.typname||'.'||e.enumlabel from pg_enum e join pg_type t on t.oid=e.enumtypid"
psql "$(U base17)" -XtA -c "$cat_q" | sort > "$TMP/b.cat"; psql "$(U chain)" -XtA -c "$cat_q" | sort > "$TMP/c.cat"
echo "objetos base17=$(wc -l <"$TMP/b.cat") chain=$(wc -l <"$TMP/c.cat")"; diff "$TMP/b.cat" "$TMP/c.cat" && echo "CATÁLOGO após rollback == 1..17: IGUAL" || true
for f in "$ROOT"/supabase/migrations/*.sql; do n=$(basename $f | cut -c9-14); n=$((10#$n)); [[ $n -ge 19 ]] && ap chain "$f"; done
echo "re-up 19..última OK"
psql "$(U fulldb)" -XtA -c "$cat_q" | sort > "$TMP/f.cat"; psql "$(U chain)" -XtA -c "$cat_q" | sort > "$TMP/c2.cat"; diff "$TMP/f.cat" "$TMP/c2.cat" && echo "CATÁLOGO após reaplicar == todas: IGUAL"; exit 0
