#!/usr/bin/env bash
# Aplica UMA migration com segurança (Gate B). NÃO executar sem autorização explícita para produção.
# uso: DATABASE_URL=... bash scripts/rc/aplicar-migration.sh <número: 19|20|21|22|23|24> [--registrar]
#   --registrar: grava a migration em supabase_migrations.schema_migrations (versão e nome do arquivo do repositório)
#                NA MESMA TRANSAÇÃO; recusa se a versão já estiver registrada (não reaplica).
# - transação única (falha em qualquer ponto = nada aplicado);
# - lock_timeout=5s e statement_timeout=60s (não fica preso atrás do worker; em caso de timeout, nada muda: repetir);
# - para 21 e 22: pega os locks ANTES, na mesma ordem dos escritores (tabela-base → subscriptions), o que elimina o
#   deadlock observado na simulação com carga (upload × CREATE TRIGGER/ALTER subscriptions).
set -euo pipefail
N="$1"; REG="${2:-}"; ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; F=$(ls "$ROOT"/supabase/migrations/*0000${N}_*.sql)
: "${DATABASE_URL:?defina DATABASE_URL}"
case "$N" in
  21) PRE="lock table public.media_assets, public.social_accounts, public.workspace_invitations, public.publication_jobs in share row exclusive mode; lock table public.subscriptions in access exclusive mode;" ;;
  22) PRE="lock table public.subscriptions in access exclusive mode;" ;;
  *)  PRE="select 1;" ;;
esac
B=$(basename "$F" .sql); VER="${B%%_*}"; NOME="${B#*_}"
POS="select 1;"
if [[ "$REG" == "--registrar" ]]; then
  PRE="do \$\$ begin if exists (select 1 from supabase_migrations.schema_migrations where version = '$VER' or name = '$NOME') then raise exception 'migration $B já registrada'; end if; end \$\$; $PRE"
  POS="insert into supabase_migrations.schema_migrations (version, name) values ('$VER', '$NOME');"
fi
echo "aplicando $B (preâmbulo de locks: ${PRE%%;*}; registrar histórico: ${REG:-não})"
PGOPTIONS="-c lock_timeout=5s -c statement_timeout=60s" psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q --single-transaction -c "$PRE" -f "$F" -c "$POS"
echo "ok $(basename "$F")"
