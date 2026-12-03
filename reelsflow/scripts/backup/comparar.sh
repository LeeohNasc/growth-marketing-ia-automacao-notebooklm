#!/usr/bin/env bash
# Compara duas coletas (coletar.sh). Critério do Gate B0:
#  - schema: idêntico nas 10 categorias;
#  - dados: idênticos (linhas e md5) em todas as tabelas NÃO voláteis; voláteis: mesma lista de tabelas;
#  - metadados: auth_mig, storage_mig e versão do Postgres iguais (extensões, cron e vault: só informativo).
# uso: bash comparar.sh <origem> <destino>   → imprime o resultado; sai 0 se APROVADO, 1 se DIVERGENTE.
set -uo pipefail
A="$1"; B="$2"; ok=1
sec() { awk -v s="== $2" '/^== /{on=($0==s); next} on' "$1"; }
cmp_() { # nome, filtro
  if diff <(sec "$A" "$2" | eval "$3") <(sec "$B" "$2" | eval "$3") > /tmp/cmp.$$; then echo "OK   $1"
  else echo "FALHA $1:"; sed 's/^/      /' /tmp/cmp.$$ | head -20; ok=0; fi
}
cmp_ "schema (10 categorias)"           "schema (inventario)"   "cat"
cmp_ "dados (tabelas não voláteis)"     "dados (fingerprint)"   "grep -v '(volátil)'"
cmp_ "dados (lista de tabelas voláteis)" "dados (fingerprint)"  "grep '(volátil)' | cut -d'|' -f1"
cmp_ "metadados (auth, storage, postgres)" "metadados"          "grep -E '^(auth_mig|storage_mig|postgres) '"
n=$(sec "$A" "dados (fingerprint)" | grep -vc '(volátil)')
echo "tabelas comparadas: $n"
if diff -q <(sec "$A" metadados | grep '^extensao') <(sec "$B" metadados | grep '^extensao') >/dev/null; then echo "info extensões: iguais"
else echo "info extensões: diferem (informativo; versões do ambiente local)"; fi
rm -f /tmp/cmp.$$
if [[ $ok == 1 ]]; then echo "RESULTADO: APROVADO"; else echo "RESULTADO: DIVERGENTE"; exit 1; fi
