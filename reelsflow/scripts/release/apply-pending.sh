#!/usr/bin/env bash
# Aplica as migrations pendentes (hoje 19..40) num banco, UMA por transação, gravando o histórico em
# supabase_migrations.schema_migrations, parando no primeiro erro. Não substitui `supabase db push` (que nunca deve
# ser usado aqui: as versões gravadas em produção não batem com os nomes de arquivo — ver docs/HISTORICO_MIGRATIONS.md).
#
# uso:
#   DB_URL='postgresql://…'  EXPECT_REF=<ref do projeto>  bash scripts/release/apply-pending.sh [--dry-run]
#   - DB_URL: lida só do ambiente (nunca argv); a senha não aparece em log.
#   - EXPECT_REF: o ref do projeto precisa aparecer no host/usuário de DB_URL — evita aplicar no projeto errado.
#   - --dry-run: só mostra o estado e o que seria aplicado.
# Pré-condições checadas: histórico contém exatamente o esperado antes da 19 (1–11, 15, 17, por NOME) e nada além
# das pendentes; cada migration já aplicada (por nome) é pulada, então reexecutar após uma falha é seguro.
set -Eeuo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
: "${DB_URL:?defina DB_URL no ambiente}"
: "${EXPECT_REF:?defina EXPECT_REF (ref do projeto Supabase de destino)}"
DRY=0; [[ "${1:-}" == "--dry-run" ]] && DRY=1
[[ "$DB_URL" == *"$EXPECT_REF"* || "$EXPECT_REF" == "local" ]] || { echo "DB_URL não corresponde a EXPECT_REF=$EXPECT_REF"; exit 2; }
export PGCONNECT_TIMEOUT=15
q() { psql "$DB_URL" -XqtA -v ON_ERROR_STOP=1 -c "$1"; }

applied="$(q "select name from supabase_migrations.schema_migrations order by version")"
base="foundation media_library scheduling meta_integration teams_limits_analytics production_adjustments worker_schedule pg_net_schema instagram_login zernio_accounts editorial_cards reliability_alerts overdue_draft_fixes"
for n in $base; do grep -qx "$n" <<<"$applied" || { echo "histórico sem a migration base '$n': pare e confira docs/HISTORICO_MIGRATIONS.md"; exit 3; }; done

pending=()
for f in "$ROOT"/supabase/migrations/*.sql; do
  v=$(basename "$f" .sql | cut -d_ -f1); name=$(basename "$f" .sql | cut -d_ -f2-); n=$((10#${v:8:6}))
  (( n >= 19 )) || continue
  if grep -qx "$name" <<<"$applied"; then echo "já aplicada: $(basename "$f")"; else pending+=("$f"); fi
done
extra=$(comm -13 <(ls "$ROOT"/supabase/migrations/*.sql | xargs -n1 basename | sed -E 's/^[0-9]+_//; s/\.sql$//' | sort) <(sort <<<"$applied") || true)
[[ -z "$extra" ]] || { echo "histórico tem migrations fora do repositório: $extra — pare e investigue"; exit 4; }
echo "pendentes: ${#pending[@]}"; for f in "${pending[@]}"; do echo "  $(basename "$f")"; done
(( DRY )) && exit 0
(( ${#pending[@]} )) || { echo "nada a aplicar"; exit 0; }

for f in "${pending[@]}"; do
  v=$(basename "$f" .sql | cut -d_ -f1); name=$(basename "$f" .sql | cut -d_ -f2-)
  t0=$(date +%s)
  {
    echo "\\set ON_ERROR_STOP on"; echo "set lock_timeout = '10s';"; echo "begin;"; echo "\\i $f"
    echo "insert into supabase_migrations.schema_migrations (version, name, statements) values ('$v', '$name', array[]::text[]);"
    echo "commit;"
  } > "${TMPDIR:-/tmp}/apply-$v.sql"
  if psql "$DB_URL" -Xq -v ON_ERROR_STOP=1 -f "${TMPDIR:-/tmp}/apply-$v.sql"; then
    echo "OK  $(basename "$f") ($(( $(date +%s) - t0 )) s)"
  else
    echo "ERRO em $(basename "$f"): transação desfeita; as anteriores ficaram aplicadas. Rollback: docs/rollback/ em ordem reversa."
    exit 5
  fi
  rm -f "${TMPDIR:-/tmp}/apply-$v.sql"
done
echo "concluído: ${#pending[@]} migration(s)"
