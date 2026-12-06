#!/usr/bin/env bash
# Pipeline de backup na nuvem (GitHub Actions; logs PÚBLICOS → nada de dados, contagens de linhas ou segredos).
#   MODE=autoteste     origem = Supabase descartável (selftest-source.sh), frase-senha aleatória, destino rclone local
#   MODE=conectividade só leitura: TCP/HTTPS até o Supabase; se houver credenciais, `select 1`, Storage e destino
#   MODE=backup        produção → backup-restore-verify.sh → gpg AES-256 → conferência total → envio → conferência remota
# Credenciais só por variáveis de ambiente vindas de GitHub Secrets:
#   SUPABASE_DB_PASSWORD, SUPABASE_SERVICE_ROLE_KEY, BACKUP_PASSPHRASE, RCLONE_CONFIG_DEST_* (destino), DEST_PATH
# Não-secretas: PROJECT_REF, SUPABASE_POOLER_HOST.
set -Eeuo pipefail
umask 077
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="${RUNNER_TEMP:-/tmp}/criaflow-bk"
REF="${PROJECT_REF:-mxeazufhstmdvpvhfjhw}"
export RCLONE_CONFIG="$WORK/rclone.conf"   # inexistente: a configuração do destino vem só de RCLONE_CONFIG_DEST_*
rm -rf "$WORK"; mkdir -p "$WORK"
trap 'rm -rf "$WORK"' EXIT
# Resumo + anotação (visível no check-run). Só conteúdo não sensível passa por aqui.
note() { [[ -n "${GITHUB_ACTIONS:-}" ]] && { local m="${2//$'\n'/%0A}"; echo "::$1 title=backup ${MODE:-}::${m//\*/}"; }; return 0; }
out() { echo "$*"; [[ -n "${GITHUB_STEP_SUMMARY:-}" ]] && echo "$*" >> "$GITHUB_STEP_SUMMARY"; note notice "$*"; }
mask() { [[ -n "${GITHUB_ACTIONS:-}" && -n "$1" ]] && echo "::add-mask::$1"; return 0; }
die() { echo "FALHA: $*"; [[ -n "${GITHUB_STEP_SUMMARY:-}" ]] && echo "**FALHA:** $*" >> "$GITHUB_STEP_SUMMARY"; note error "FALHA: $*"; exit 1; }
has_db_creds() { [[ -n "${SUPABASE_DB_PASSWORD:-}" && -n "${SUPABASE_POOLER_HOST:-}" ]]; }
build_source() {
  [[ "$SUPABASE_POOLER_HOST" =~ ^[a-z0-9.-]+\.pooler\.supabase\.com$ ]] || die "SUPABASE_POOLER_HOST inválido"
  local enc; enc=$(printf %s "$SUPABASE_DB_PASSWORD" | python3 -c 'import sys,urllib.parse as u; print(u.quote(sys.stdin.read(), safe=""))')
  mask "$enc"
  export SOURCE_DB_URL="postgresql://postgres.$REF:$enc@$SUPABASE_POOLER_HOST:5432/postgres?sslmode=require"
  export SOURCE_STORAGE_URL="https://$REF.supabase.co" SOURCE_SERVICE_KEY="${SUPABASE_SERVICE_ROLE_KEY:-}"
  unset SUPABASE_DB_PASSWORD
}

case "${MODE:?MODE}" in
conectividade)
  out "### Conectividade (somente leitura)"
  for h in "${SUPABASE_POOLER_HOST:-}" aws-0-sa-east-1.pooler.supabase.com aws-1-sa-east-1.pooler.supabase.com; do
    [[ -z "$h" ]] && continue
    if timeout 8 bash -c "exec 3<>/dev/tcp/$h/5432" 2>/dev/null; then out "- TCP 5432 $h: **aberto**"; else out "- TCP 5432 $h: fechado/sem rota"; fi
  done
  if timeout 8 bash -c "exec 3<>/dev/tcp/db.$REF.supabase.co/5432" 2>/dev/null; then out "- TCP 5432 conexão direta: aberto"; else out "- TCP 5432 conexão direta (só IPv6): sem rota (esperado nos runners)"; fi
  code=$(curl -s -o /dev/null -w '%{http_code}' "https://$REF.supabase.co/storage/v1/version" || true); out "- HTTPS API do projeto: HTTP $code"
  if has_db_creds; then
    build_source
    PGPASSWORD="" psql "$SOURCE_DB_URL" -XtA -v ON_ERROR_STOP=1 -c "select 1" >/dev/null 2>&1 && out "- Login no banco (Session pooler): **OK**" || die "login no banco recusado"
    psql "$SOURCE_DB_URL" -XtA -c "select has_table_privilege('storage.objects','select') and has_table_privilege('auth.users','select')" 2>/dev/null | grep -q t \
      && out "- Leitura de auth/storage: **OK**" || die "sem leitura em auth/storage"
  else out "- Banco: credenciais ausentes (SUPABASE_DB_PASSWORD / SUPABASE_POOLER_HOST) — teste de login pulado"; fi
  if [[ -n "${SUPABASE_SERVICE_ROLE_KEY:-}" ]]; then
    code=$(curl -s -o /dev/null -w '%{http_code}' -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" "https://$REF.supabase.co/storage/v1/bucket" || true)
    [[ $code == 200 ]] && out "- Storage com service_role: **OK**" || die "Storage recusou a chave (HTTP $code)"
  else out "- Storage: chave ausente — teste pulado"; fi
  if [[ -n "${RCLONE_CONFIG_DEST_TYPE:-}" && -n "${DEST_PATH:-}" ]]; then
    rclone lsf --max-depth 1 "dest:$DEST_PATH" >/dev/null 2>&1 && out "- Destino ($RCLONE_CONFIG_DEST_TYPE): **acessível**" || die "destino inacessível"
  else out "- Destino: credenciais ausentes — teste pulado"; fi
  exit 0 ;;
autoteste)
  : "${SOURCE_DB_URL:?origem descartável não preparada}"
  [[ "$SOURCE_DB_URL" =~ @127\.0\.0\.1: ]] || die "autoteste só aceita origem local"
  BACKUP_PASSPHRASE=$(openssl rand -base64 48); mask "$BACKUP_PASSPHRASE"
  export RCLONE_CONFIG_DEST_TYPE=local; DEST_PATH="$WORK/destino" ;;
backup)
  has_db_creds && [[ -n "${SUPABASE_SERVICE_ROLE_KEY:-}" ]] || die "faltam segredos do Supabase"
  [[ -n "${RCLONE_CONFIG_DEST_TYPE:-}" && -n "${DEST_PATH:-}" ]] || die "faltam segredos do destino"
  build_source ;;
*) die "MODE inválido" ;;
esac
[[ ${#BACKUP_PASSPHRASE} -ge 24 ]] || die "BACKUP_PASSPHRASE ausente ou curta (mínimo 24 caracteres)"

NAME="criaflow-${MODE}-$(date -u +%Y%m%dT%H%M%SZ)"; BK="$WORK/$NAME"
out "### Backup ($MODE) — $NAME"
set +e
BACKUP_PUBLIC_LOG=1 bash "$HERE/backup-restore-verify.sh" "$BK" 2>&1 | tee "$WORK/console.txt"
RC=${PIPESTATUS[0]}
set -e
unset SOURCE_DB_URL SOURCE_SERVICE_KEY SUPABASE_SERVICE_ROLE_KEY
out "$(grep -E '^RESULTADO' "$WORK/console.txt" || echo 'RESULTADO: não concluído')"
out "$(grep -E '^   (tabelas:|politicas|rls|grants|funcoes|gatilhos|papeis|extensoes|cron|storage_refs|arquivos) ' "$WORK/console.txt" | sed 's/^   /- /; s/ ([0-9]* itens)//')"
(( RC == 0 )) || die "restauração isolada não comprovada (código $RC); nada foi enviado"

# Criptografia antes de qualquer transferência; a frase-senha vai por descritor, nunca por argv.
gpgx() { gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 "$@" 3<<<"$BACKUP_PASSPHRASE"; }
tar -C "$WORK" -cf - "$NAME" | gpgx --symmetric --cipher-algo AES256 --s2k-mode 3 --s2k-digest-algo SHA512 --s2k-count 65011712 -o "$BK.tar.gpg"
# Conferência total: decifra num diretório à parte e confere o sha256 de CADA arquivo do backup.
mkdir "$WORK/check"
gpgx -d "$BK.tar.gpg" | tar -C "$WORK/check" -xf -
(cd "$WORK/check/$NAME" && sha256sum -c --quiet SHA256SUMS) || die "arquivo cifrado não confere com o backup"
FILES=$(wc -l < "$BK/SHA256SUMS")
rm -rf "$WORK/check" "$BK"   # nada aberto fica no disco
SUM=$(sha256sum "$BK.tar.gpg" | cut -d' ' -f1); SIZE=$(du -h "$BK.tar.gpg" | cut -f1)
echo "$SUM  $NAME.tar.gpg" > "$BK.tar.gpg.sha256"
out "- Cifrado (gpg AES-256): $SIZE · sha256 \`$SUM\` · decifrado e conferido: $FILES/$FILES arquivos"

rc() { rclone "$@" 2>"$WORK/rclone.err" || die "rclone $1: $(grep -m2 -E 'ERROR|Failed|error' "$WORK/rclone.err" | sed "s#$WORK/##g" | cut -c1-250)"; }
rc copyto --immutable "$BK.tar.gpg" "dest:$DEST_PATH/$NAME.tar.gpg"
rc copyto --immutable "$BK.tar.gpg.sha256" "dest:$DEST_PATH/$NAME.tar.gpg.sha256"
REMOTE=$(rc cat "dest:$DEST_PATH/$NAME.tar.gpg" | sha256sum | cut -d' ' -f1)
[[ "$REMOTE" == "$SUM" ]] || die "cópia no destino difere (sha256)"
out "- Destino ($RCLONE_CONFIG_DEST_TYPE): enviado e relido, sha256 **idêntico**"
out "**BACKUP $MODE CONCLUÍDO** — restauração isolada comprovada, cópia cifrada verificada no destino."
