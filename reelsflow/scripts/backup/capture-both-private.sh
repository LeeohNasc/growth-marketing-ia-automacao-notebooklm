#!/usr/bin/env bash
# Orquestra as duas origens em um executor privado já autorizado.
set +x
set -euo pipefail
umask 077

if [[ $# -ne 3 ]]; then
  echo 'Uso: bash capture-both-private.sh DIRETÓRIO_PRIVADO PERFIL_S3_PRODUÇÃO PERFIL_S3_HOMOLOGAÇÃO' >&2
  exit 2
fi
: "${AGE_RECIPIENT:?Configure a chave pública age}"
: "${AGE_IDENTITY_FILE:?Configure o caminho da identidade age}"
[[ -r "$AGE_IDENTITY_FILE" ]] || { echo 'Identidade age indisponível' >&2; exit 2; }
base="$(cd -- "$1" && pwd -P)"
scripts="$(cd -- "$(dirname -- "$0")" && pwd -P)"
root="$(cd -- "$scripts/../../.." && pwd -P)"
case "$base/" in "$root/"*) echo 'Use um volume privado fora do checkout' >&2; exit 2 ;; esac

# A captura existente valida o projeto da URL PostgreSQL solicitada sem eco.
capture_and_verify() {
  local label="$1" ref="$2" profile="$3"
  local capture="$base/$label"
  local restored="$base/$label-readback"
  bash "$scripts/capture-private.sh" "$ref" "https://$ref.storage.supabase.co/storage/v1/s3" "$profile" "$capture"
  bash "$scripts/verify-private-package.sh" "$capture.tar.age" "$restored"
}
for target in producao homologacao; do
  for suffix in "" .tar.age .tar.age.sha256 -readback; do
    [[ ! -e "$base/$target$suffix" && ! -L "$base/$target$suffix" ]] ||
      { echo 'Escolha um diretório de execução vazio' >&2; exit 2; }
  done
done
capture_and_verify producao mxeazufhstmdvpvhfjhw "$2"
capture_and_verify homologacao znesaaydtvvhxszkhtpl "$3"
echo 'Captura e leitura dos dois pacotes concluídas. Restauração pós-transporte no PostgreSQL e no Storage descartável e reconciliação de migrations continuam pendentes.'
