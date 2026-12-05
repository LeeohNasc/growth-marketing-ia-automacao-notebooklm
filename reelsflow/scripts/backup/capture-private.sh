#!/usr/bin/env bash
# Captura uma origem, restaura o banco localmente, verifica duas leituras do Storage e criptografa.
# A restauração conjunta banco + objetos continua sendo uma verificação separada.
set +x
set -euo pipefail
umask 077
export AWS_PAGER=''
[[ $# == 4 ]] || { echo 'Uso: capture-private.sh REF ENDPOINT PERFIL DIRETÓRIO_NOVO'; exit 2; }
ref="$1"; endpoint="$2"; profile="$3"; out="$4"
case "$ref" in mxeazufhstmdvpvhfjhw|znesaaydtvvhxszkhtpl) ;; *) echo 'Projeto não reconhecido'; exit 2 ;; esac
[[ "$endpoint" == "https://$ref.storage.supabase.co/storage/v1/s3" || "$endpoint" == "https://$ref.supabase.co/storage/v1/s3" ]] || { echo 'Endpoint diferente do projeto'; exit 2; }
: "${AGE_RECIPIENT:?Defina AGE_RECIPIENT com a chave pública}"
for cmd in docker psql node npx aws age tar sha256sum; do command -v "$cmd" >/dev/null || { echo "Dependência ausente: $cmd"; exit 2; }; done
docker info >/dev/null 2>&1 || { echo 'Docker local indisponível'; exit 2; }
root="$(cd "$(dirname "$0")/../.." && pwd -P)"
parent="$(cd "$(dirname "$out")" && pwd -P)"
out="$parent/$(basename "$out")"
case "$out/" in "$root/"*) echo 'Use um volume privado fora do repositório'; exit 2 ;; esac
[[ ! -e "$out" && ! -e "$out.tar.age" ]] || { echo 'Escolha um diretório novo'; exit 2; }
read -r -s -p 'URL do banco de origem: ' SOURCE_DB_URL
echo
export SOURCE_DB_URL
node -e 'const u=new URL(process.env.SOURCE_DB_URL);const r=process.argv[1];if(!["postgres:","postgresql:"].includes(u.protocol)||!(u.hostname==="db."+r+".supabase.co"||(u.hostname.endsWith(".pooler.supabase.com")&&u.username.endsWith("."+r))))process.exit(1)' "$ref" 2>/dev/null ||
  { echo 'A conexão não corresponde ao projeto indicado'; exit 2; }
mkdir -m 700 "$out" "$out/media" "$out/recheck"
if ! bash "$root/scripts/backup/backup-restore-verify.sh" "$out/db" >"$out/db-proof.txt" 2>&1; then
  echo 'Falha no backup/restauro do banco. Consulte db-proof.txt somente no ambiente privado.'; exit 1
fi
unset SOURCE_DB_URL
s3() { AWS_PROFILE="$profile" aws --endpoint-url "$endpoint" "$@"; }
{
  s3 s3api list-objects-v2 --bucket media --output json >"$out/before.json" &&
  s3 s3 sync s3://media "$out/media" --only-show-errors &&
  s3 s3 sync s3://media "$out/recheck" --only-show-errors &&
  s3 s3api list-objects-v2 --bucket media --output json >"$out/after.json" &&
  node "$root/scripts/backup/verify-storage-copy.mjs" "$out/before.json" "$out/after.json" "$out/media" "$out/recheck" >"$out/storage-validation.json"
} >"$out/storage-proof.txt" 2>&1 || { echo 'Falha na captura ou verificação do Storage. Consulte o log privado.'; exit 1; }
tar -C "$out" -cf - db db-proof.txt media before.json after.json storage-validation.json |
  age -r "$AGE_RECIPIENT" -o "$out.tar.age"
sha256sum "$out.tar.age" >"$out.tar.age.sha256"
node -e 'const r=JSON.parse(require("node:fs").readFileSync(process.argv[1]));console.log(JSON.stringify({objects:r.files,bytes:r.bytes,dbRestore:"ok",storageReadback:"pending"}))' "$out/storage-validation.json"
echo 'Pacote criptografado criado. Restore conjunto e leitura do arquivo age ainda precisam de verificação.'
