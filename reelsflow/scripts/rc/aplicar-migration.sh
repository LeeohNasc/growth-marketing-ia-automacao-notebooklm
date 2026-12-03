#!/usr/bin/env bash
# Aplica UMA migration com segurança (Gate B). NÃO executar em produção sem autorização explícita e backup restaurado.
# uso: DATABASE_URL=... bash scripts/rc/aplicar-migration.sh <19|20|21|22|23|24> [--registrar]
#   --registrar: grava a migration em supabase_migrations.schema_migrations (versão, nome e CONTEÚDO do arquivo do
#                repositório) NA MESMA TRANSAÇÃO; recusa se a versão ou o nome já estiverem registrados.
# Garantias:
# - com --registrar: recusa fora de ordem (19 → 24) e reaplicação;
# - transação única: qualquer erro (inclusive deadlock ou timeout) desfaz TUDO; basta repetir;
# - lock_timeout=5s e statement_timeout=60s: não fica preso atrás do worker;
# - 21 e 22: pega os locks antes, na mesma ordem dos escritores (tabela-base → subscriptions). Isso reduziu o deadlock
#   observado na simulação (0 em 5 execuções com carga), mas NÃO é garantia absoluta: se ocorrer, nada fica aplicado.
# Não altera dados existentes além do que a própria migration faz; rollback de schema NÃO recupera dados (use o backup).
# No Windows: scripts/backup/3-aplicar-migration.ps1 (roda este script num contêiner postgres:17, sem instalar nada).
set -euo pipefail
N="${1:?informe o número da migration}"; REG="${2:-}"
ROOT="${REPO_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
F=$(ls "$ROOT"/supabase/migrations/*0000${N}_*.sql)
: "${DATABASE_URL:?defina DATABASE_URL (nunca a cole em chat, log ou arquivo versionado)}"
B=$(basename "$F" .sql); VER="${B%%_*}"; NOME="${B#*_}"
case "$N" in
  21) PRE="lock table public.media_assets, public.social_accounts, public.workspace_invitations, public.publication_jobs in share row exclusive mode;
lock table public.subscriptions in access exclusive mode;" ;;
  22) PRE="lock table public.subscriptions in access exclusive mode;" ;;
  *)  PRE="" ;;
esac
W=$(mktemp); trap 'rm -f "$W"' EXIT
{
  echo "set local lock_timeout = '5s'; set local statement_timeout = '60s';"
  if [[ "$REG" == "--registrar" ]]; then
    # ordem: todas as anteriores do lote (19..N-1) precisam estar registradas
    for ((k = 19; k < N; k++)); do
      P=$(basename "$(ls "$ROOT"/supabase/migrations/*0000${k}_*.sql)" .sql); PV="${P%%_*}"
      echo "do \$o\$ begin if not exists (select 1 from supabase_migrations.schema_migrations where version = '$PV') then raise exception 'fora de ordem: a migration $k (%) ainda não foi aplicada', '$PV'; end if; end \$o\$;"
    done
    echo "do \$g\$ begin if exists (select 1 from supabase_migrations.schema_migrations where version = :'ver' or name = :'nome') then raise exception 'migration % já registrada', :'ver'; end if; end \$g\$;" \
      | sed "s/:'ver'/'$VER'/g; s/:'nome'/'$NOME'/g"
  fi
  echo "$PRE"
  echo "\\i $F"
  if [[ "$REG" == "--registrar" ]]; then
    echo "insert into supabase_migrations.schema_migrations (version, name, statements) values (:'ver', :'nome', array[:'conteudo']);"
  fi
} > "$W"
echo "aplicando $B (preâmbulo de locks: $([[ -n "$PRE" ]] && echo sim || echo não); registrar histórico: ${REG:-não})"
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -q --single-transaction \
  -v ver="$VER" -v nome="$NOME" -v conteudo="$(tr -d '\r' < "$F")" -f "$W"
echo "ok $B"
