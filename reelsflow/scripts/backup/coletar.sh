#!/usr/bin/env bash
# Coleta a "impressão digital" de um banco (SOMENTE LEITURA): inventário do schema, contagens/hashes dos dados e
# metadados. Não grava nada no banco e não exporta dados pessoais.
# uso: DATABASE_URL=... bash coletar.sh <arquivo-de-saida>     (SCRIPTS=<pasta scripts/> se rodar fora do repo)
set -euo pipefail
S="${SCRIPTS:-$(cd "$(dirname "$0")/.." && pwd)}"
: "${DATABASE_URL:?defina DATABASE_URL}"
q() { psql "$DATABASE_URL" -X -At -F ' | ' -v ON_ERROR_STOP=1 -c 'set default_transaction_read_only = on' "$@" | sed '/^SET$/d'; }
{
  echo "== schema (inventario)";   q -f "$S/rc/inventario-schema.sql"
  echo "== dados (fingerprint)";   q -f "$S/backup/fingerprint-dados.sql"
  echo "== metadados";             q -f "$S/backup/metadados.sql"
} > "$1"
echo "coletado: $(grep -c . "$1") linhas em $(basename "$1")"
