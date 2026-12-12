#!/usr/bin/env bash
# Verifica um pacote criado por capture-private.sh em um volume privado.
set +x
set -euo pipefail
umask 077
[[ $# == 2 ]] || { echo 'Uso: verify-private-package.sh PACOTE.tar.age DIRETÓRIO_NOVO'; exit 2; }
: "${AGE_IDENTITY_FILE:?Configure o caminho privado da identidade age}"
package="$1"
output="$2"
root="$(cd "$(dirname "$0")/../.." && pwd -P)"
package="$(cd "$(dirname "$package")" && pwd -P)/$(basename "$package")"
output="$(cd "$(dirname "$output")" && pwd -P)/$(basename "$output")"
case "$output/" in "$root/"*) echo 'Use um volume privado fora do repositório'; exit 2 ;; esac
[[ "$package" == *.tar.age && -f "$package" && -f "$package.sha256" && -r "$AGE_IDENTITY_FILE" ]] ||
  { echo 'Pacote, checksum ou identidade indisponível'; exit 2; }
for cmd in age tar sha256sum node cmp; do
  command -v "$cmd" >/dev/null || { echo "Dependência ausente: $cmd"; exit 2; }
done
read -r expected _ <"$package.sha256"
actual="$(sha256sum <"$package")"
[[ "$expected" =~ ^[0-9a-f]{64}$ && "$expected" == "${actual%% *}" ]] ||
  { echo 'Checksum do pacote divergente'; exit 1; }
mkdir -m 700 -- "$output" || exit 1
# Use somente pacotes gerados pelo procedimento privado e guardados sob custódia.
age -d -i "$AGE_IDENTITY_FILE" <"$package" 2>"$output/decrypt.log" |
  tar --extract --file=- --directory="$output" --no-same-owner --no-same-permissions 2>"$output/extract.log" ||
  { echo 'Decifragem ou extração falhou. Consulte os logs privados.'; exit 1; }
node "$root/scripts/backup/verify-storage-copy.mjs" "$output/before.json" "$output/after.json" "$output/media" >"$output/storage-readback.json" ||
  { echo 'Leitura dos objetos restaurados falhou'; exit 1; }
cmp -s "$output/storage-validation.json" "$output/storage-readback.json" ||
  { echo 'Objetos restaurados divergem do manifesto SHA-256 da captura'; exit 1; }
[[ -d "$output/db" && -s "$output/db-proof.txt" ]] ||
  { echo 'Pacote sem banco ou evidência de restauração'; exit 1; }
node -e 'const r=JSON.parse(require("node:fs").readFileSync(process.argv[1]));console.log(JSON.stringify({objects:r.files,bytes:r.bytes,encryptedPackage:"verified",storageFileReadback:"verified",storageServiceRestore:"pending",dbRestoreFromPackage:"pending"}))' "$output/storage-readback.json"
