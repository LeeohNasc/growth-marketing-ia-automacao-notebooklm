#!/usr/bin/env bash
# Compara as coletas de origem e destino. Uma coleta incompleta nunca aprova o backup.
# Uso: bash comparar.sh <origem> <destino>; 0 = aprovado, 1 = divergente/inválido.
set -euo pipefail
falha() { printf 'FALHA: %s\nRESULTADO: DIVERGENTE\n' "$1" >&2; exit 1; }
[[ $# == 2 ]] || falha 'informe os dois arquivos de coleta'
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
separa() {
  local arquivo="$1" saida="$2"
  [[ -f "$arquivo" && -r "$arquivo" && -s "$arquivo" ]] || return 1
  mkdir -p "$saida"
  touch "$saida"/{schema,dados,volateis,metadados,extensoes}
  LC_ALL=C awk -v d="$saida" -F ' [|] ' '
    function hash(x) { return length(x) == 32 && x ~ /^[0-9a-f]+$/ }
    function invalid() { bad=1; exit 1 }
    /^== / {
      if ($0 == "== schema (inventario)" && secao == 0) { secao=1; next }
      if ($0 == "== dados (fingerprint)" && secao == 1) { secao=2; next }
      if ($0 == "== metadados" && secao == 2) { secao=3; next }
      invalid()
    }
    /^[[:space:]]*$/ { next }
    secao == 1 {
      if (NF != 3 || $1 !~ /^(colunas|constraints|enums|funcoes|grants_coluna|grants_tabela|indices|policies|rls|triggers)$/ ||
          schema[$1]++ || $2 !~ /^[0-9]+$/ || !hash($3)) invalid()
      categorias++; print > (d "/schema"); next
    }
    secao == 2 {
      nome=$1; sub(/ [(]volátil[)]$/, "", nome)
      if (NF != 3 || nome == "" || tabelas[nome]++ || $2 !~ /^[0-9]+$/ ||
          !($2 == "0" ? $3 == "-" : hash($3))) invalid()
      if ($1 == nome) { estaveis++; print > (d "/dados") }
      else print nome > (d "/volateis")
      next
    }
    secao == 3 {
      if ($1 ~ /^(auth_mig|storage_mig|postgres)$/) {
        if (NF != 2 || $2 == "" || metas[$1]++) invalid()
        if ($1 == "postgres" && $2 !~ /^[0-9]+$/) invalid()
        obrigatorias++; print > (d "/metadados"); next
      }
      if ($1 == "extensao" && NF == 2 && $2 != "") { print > (d "/extensoes"); next }
      if ($1 ~ /^(cron [(]não incluso no dump[)]|vault [(]só nomes; não incluso no dump[)])$/ && NF == 2) next
      invalid()
    }
    { invalid() }
    END { if (bad || secao != 3 || categorias != 10 || !estaveis || obrigatorias != 3) exit 1 }
  ' "$arquivo" || return 1
  local parte
  for parte in schema dados volateis metadados extensoes; do
    LC_ALL=C sort -o "$saida/$parte" "$saida/$parte" || return 1
  done
}
separa "$1" "$tmp/origem" || falha 'coleta da origem ausente, incompleta ou inválida'
separa "$2" "$tmp/destino" || falha 'coleta do destino ausente, incompleta ou inválida'
ok=1
compara() {
  if diff -u "$tmp/origem/$2" "$tmp/destino/$2" > "$tmp/diferencas"; then
    printf 'OK   %s\n' "$1"
  else
    printf 'FALHA %s:\n' "$1"
    sed -n '3,22p' "$tmp/diferencas"
    ok=0
  fi
}
compara 'schema (10 categorias)' schema
compara 'dados (tabelas não voláteis)' dados
compara 'dados (lista de tabelas voláteis)' volateis
compara 'metadados (auth, storage, postgres)' metadados
printf 'tabelas comparadas: %s\n' "$(wc -l < "$tmp/origem/dados")"
if cmp -s "$tmp/origem/extensoes" "$tmp/destino/extensoes"; then echo 'info extensões: iguais'
else echo 'info extensões: diferem (informativo; versões do ambiente local)'; fi
[[ $ok == 1 ]] || falha 'origem e destino não coincidem'
echo 'RESULTADO: APROVADO'
