#!/usr/bin/env bash
# Simulação isolada da implantação das migrations 19–24 sobre um schema equivalente ao de produção
# (migrations 1–17, equivalência provada por scripts/migration-history.mjs) com dados SINTÉTICOS.
# Mede tempos, compara integridade antes/depois, testa o rollback completo e reaplica.
# Não conecta em nenhum banco remoto. Uso: bash scripts/rc-migrations-sim.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; M="$ROOT/supabase/migrations"; RB="$ROOT/docs/rollback"; RC="$ROOT/scripts/rc"
PG_BIN="$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)"
T="$(mktemp -d)"; [[ "$(id -u)" == 0 ]] && chown postgres "$T" && RUN=(runuser -u postgres --) || RUN=()
"${RUN[@]}" "$PG_BIN/initdb" -D "$T/d" -U postgres -A trust -E UTF8 --locale=C.UTF-8 >/dev/null
"${RUN[@]}" "$PG_BIN/pg_ctl" -D "$T/d" -o "-p 54340 -k $T -c listen_addresses=''" -l "$T/log" -w start >/dev/null
trap '"${RUN[@]}" "$PG_BIN/pg_ctl" -D "$T/d" -m fast stop >/dev/null 2>&1; rm -rf "$T"' EXIT
DB="host=$T port=54340 user=postgres dbname=postgres"
q() { psql "$DB" -v ON_ERROR_STOP=1 -qAt "$@"; }
ms() { local s=$(date +%s%N); q -f "$1" >/dev/null 2>"$T/err" || { cat "$T/err"; return 1; }; echo $(( ($(date +%s%N) - s) / 1000000 )); }
bench() { psql "$DB" -qAt -c "\\timing on" -c "begin" -c "do \$\$ declare j record; s text; begin for j in select id from public.publication_jobs where status = 'scheduled' order by id limit 3000 loop foreach s in array array['queued','preparing','uploading','publishing','published'] loop update public.publication_jobs set status = s::public.job_status where id = j.id; end loop; end loop; end \$\$" -c "rollback" 2>&1 | grep -i "^time" | sed -n 2p; }
q -f "$ROOT/supabase/tests/supabase-shim.sql" >/dev/null 2>&1
echo "== 1. schema de produção (1–17)"
for f in "$M"/*.sql; do n=$(basename "$f" | cut -c9-14); [[ "$n" > "000017" ]] && continue; q -f "$f" >/dev/null 2>&1 || { echo "falhou $f"; exit 1; }; done
echo "== 2. dados sintéticos"; q -f "$RC/seed.sql" >/dev/null
q -f "$RC/integrity.sql" > "$T/antes.txt"; cat "$T/antes.txt" | sed 's/^/   /'
JOBS=$(q -c "select count(*) from public.publication_jobs where status = 'scheduled'")
echo "== 2b. linha de base (sem 19–24): $JOBS jobs × 5 transições, transação desfeita (3 execuções)"
for i in 1 2 3; do echo "   $(bench)"; done
echo "== 3. aplicação em ordem (ms)"
for n in 19 20 21 22 23 24; do f=$(ls "$M"/*0000${n}_*.sql); printf "   %-48s %6s ms\n" "$(basename "$f")" "$(ms "$f")"; done
q -f "$RC/integrity.sql" > "$T/depois.txt"
echo "== 4. integridade antes × depois (só as linhas que mudaram)"
diff "$T/antes.txt" "$T/depois.txt" | sed 's/^/   /' || true
echo "== 5. comportamento: limites efetivos por plano depois das migrations"
q -c "select s.plan, count(*), min((app.workspace_limits(s.workspace_id))::text) from public.subscriptions s group by 1 order by 1" | sed 's/^/   /'
echo "== 6. mesmas transições com os gatilhos de quota da 21 (transação desfeita, 3 execuções)"
for i in 1 2 3; do echo "   $(bench)"; done
echo "   linhas no usage_ledger depois do teste (deve ser o mesmo de antes; tudo desfeito): $(q -c 'select count(*) from public.usage_ledger')"
echo "== 7. rollback completo (24 → 19 não tem rollback próprio: 24, 23, 22, 21, 20)"
for n in 24 23 22 21 20; do f="$RB/2026120${n:0:1}0000${n}_down.sql"; f=$(ls "$RB"/*0000${n}_down.sql); q -f "$f" >/dev/null 2>"$T/err" && echo "   ok $(basename "$f")" || { echo "   FALHOU $(basename "$f")"; cat "$T/err"; }; done
q -f "$RC/integrity.sql" > "$T/rollback.txt"
echo "== 8. integridade após rollback × antes (deve diferir só em audit_logs e na 19, sem rollback)"
diff "$T/antes.txt" "$T/rollback.txt" | sed 's/^/   /' || true
echo "== 9. reaplicação 20–24"; for n in 20 21 22 23 24; do f=$(ls "$M"/*0000${n}_*.sql); q -f "$f" >/dev/null && echo "   ok $(basename "$f")"; done
q -f "$RC/integrity.sql" > "$T/reaplicado.txt"; diff "$T/depois.txt" "$T/reaplicado.txt" | sed 's/^/   /' || true
echo "== concluído"
