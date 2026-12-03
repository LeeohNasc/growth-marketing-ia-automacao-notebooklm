#!/usr/bin/env bash
# Gate B0 — robustez da aplicação das migrations 19–24 (banco ISOLADO, dados sintéticos; nunca produção).
# 1) cada migration em transação única com lock_timeout (como deve ser feito em produção);
# 2) falha injetada no fim da 21 → nada da 21 fica aplicado (inventário idêntico ao anterior);
# 3) carga concorrente tipo worker (transições de jobs, uploads) durante a aplicação de 21–24.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; M="$ROOT/supabase/migrations"; RC="$ROOT/scripts/rc"
PG_BIN="$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)"; T="$(mktemp -d)"; chown postgres "$T" 2>/dev/null; RUN=(runuser -u postgres --)
"${RUN[@]}" "$PG_BIN/initdb" -D "$T/d" -U postgres -A trust -E UTF8 --locale=C.UTF-8 >/dev/null
"${RUN[@]}" "$PG_BIN/pg_ctl" -D "$T/d" -o "-p 54360 -k $T -c listen_addresses=''" -l "$T/log" -w start >/dev/null
trap '"${RUN[@]}" "$PG_BIN/pg_ctl" -D "$T/d" -m fast stop >/dev/null 2>&1; rm -rf "$T"' EXIT
DB="host=$T port=54360 user=postgres dbname=postgres"; q() { psql "$DB" -qAt "$@"; }
apply() { PGOPTIONS="-c lock_timeout=5s -c statement_timeout=60s" psql "$DB" -q -v ON_ERROR_STOP=1 --single-transaction -f "$1" >/dev/null 2>"$T/err"; }
q -f "$ROOT/supabase/tests/supabase-shim.sql" >/dev/null 2>&1
for f in "$M"/*.sql; do n=$(basename "$f" | cut -c9-14); [[ "$n" > "000017" ]] && continue; q -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1; done
q -f "$RC/seed.sql" >/dev/null
echo "== 1. 19 e 20 em transação única com lock_timeout=5s"
for n in 19 20; do apply "$(ls "$M"/*0000${n}_*.sql)" && echo "   ok $n" || { echo "   FALHOU $n"; cat "$T/err"; }; done
echo "== 2. falha injetada no fim da 21 (transação única) → nada aplicado"
q -f "$RC/inventario-schema.sql" > "$T/inv-antes.txt"
{ cat "$(ls "$M"/*000021_*.sql)"; echo "select 1/0; -- falha proposital"; } > "$T/21-falha.sql"
apply "$T/21-falha.sql"; echo "   aplicação falhou como esperado: $(grep -c 'division by zero' "$T/err") (division by zero)"
q -f "$RC/inventario-schema.sql" > "$T/inv-depois-falha.txt"
diff -q "$T/inv-antes.txt" "$T/inv-depois-falha.txt" >/dev/null && echo "   inventário idêntico ao anterior: nada da 21 ficou (tabela billing_plans existe? $(q -c "select to_regclass('public.billing_plans') is not null"))" || { echo "   DIVERGÊNCIA após falha"; diff "$T/inv-antes.txt" "$T/inv-depois-falha.txt"; }
echo "== 3. 21–24 aplicadas por scripts/rc/aplicar-migration.sh com carga concorrente (2 sessões: transições de jobs e uploads, sem pausa)"
JOBS=$(q -c "select string_agg(id::text, ' ') from (select id from public.publication_jobs where status = 'scheduled' order by id limit 400) x")
# workspace "agency": limite de vídeos alto (sem ruído do limite de 200 vídeos do Starter)
WS=$(q -c "select w.id from public.workspaces w join public.subscriptions s on s.workspace_id = w.id where s.plan = 'agency' order by w.id limit 1")
U=$(q -c "select created_by from public.workspaces where id = '$WS'")
( n=0; e=0; for j in $JOBS; do for s in queued preparing uploading publishing published; do psql "$DB" -qAt -c "update public.publication_jobs set status = '$s' where id = '$j'" >/dev/null 2>>"$T/carga1.err" && n=$((n+1)) || e=$((e+1)); done; done; echo "$n $e" > "$T/carga1.out" ) &
P1=$!
( n=0; e=0; for i in $(seq 1 300); do psql "$DB" -qAt -c "insert into public.media_assets (workspace_id, uploaded_by, name, original_filename, storage_path, mime_type, size_bytes, sha256) values ('$WS', '$U', 'c$i', 'c$i.mp4', '$WS/carga/$i.mp4', 'video/mp4', 10, repeat('b', 64))" >/dev/null 2>>"$T/carga2.err" && n=$((n+1)) || e=$((e+1)); done; echo "$n $e" > "$T/carga2.out" ) &
P2=$!
sleep 0.5
for n in 21 22 23 24; do s=$(date +%s%N); DATABASE_URL="$DB" bash "$RC/aplicar-migration.sh" $n >/dev/null 2>"$T/err" && echo "   ok $n em $(( ($(date +%s%N) - s) / 1000000 )) ms (com carga)" || { echo "   FALHOU $n"; cat "$T/err"; }; done
wait $P1 $P2
read ok1 er1 < "$T/carga1.out"; read ok2 er2 < "$T/carga2.out"
echo "   carga jobs: $ok1 transições ok, $er1 erros · carga uploads: $ok2 inserções ok, $er2 erros"
[[ -s "$T/carga1.err" || -s "$T/carga2.err" ]] && { echo "   erros da carga (por mensagem):"; cat "$T/carga1.err" "$T/carga2.err" | grep -E "^(psql:.*)?ERROR" | sed -E "s/.*ERROR: +//" | sort | uniq -c | head -8; }
echo "   ledger: $(q -c "select state || '=' || count(*) from public.usage_ledger group by state order by 1" | tr '\n' ' ')"
echo "   integridade: jobs publicados por transição = $(q -c "select count(*) from public.publication_jobs where status = 'published'") · mídias = $(q -c "select count(*) from public.media_assets")"
echo "== concluído"
