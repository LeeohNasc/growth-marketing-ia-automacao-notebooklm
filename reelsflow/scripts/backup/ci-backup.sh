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
export REF="${PROJECT_REF:-mxeazufhstmdvpvhfjhw}"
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
  # Somente leitura. Segredos nunca vão para argv: psql usa PGPASSWORD; Storage e B2 são consultados por Python (stdlib).
  out "### Conectividade (somente leitura)"
  for h in "${SUPABASE_POOLER_HOST:-}" aws-0-sa-east-1.pooler.supabase.com aws-1-sa-east-1.pooler.supabase.com; do
    [[ -z "$h" ]] && continue
    if timeout 8 bash -c "exec 3<>/dev/tcp/$h/5432" 2>/dev/null; then out "- TCP 5432 $h: aberto"; else out "- TCP 5432 $h: fechado/sem rota"; fi
  done
  code=$(curl -s -o /dev/null -w '%{http_code}' "https://$REF.supabase.co/storage/v1/version" || true); out "- HTTPS API do projeto: HTTP $code"
  FAILS=0; OBJ=""
  # 1) PostgreSQL
  if has_db_creds; then
    [[ "$SUPABASE_POOLER_HOST" =~ ^[a-z0-9.-]+\.pooler\.supabase\.com$ ]] || die "SUPABASE_POOLER_HOST inválido"
    export PGPASSWORD="$SUPABASE_DB_PASSWORD"; unset SUPABASE_DB_PASSWORD
    DBN="postgresql://postgres.$REF@$SUPABASE_POOLER_HOST:5432/postgres?sslmode=require&application_name=criaflow-backup-check"
    if r=$(psql "$DBN" -XtA -v ON_ERROR_STOP=1 -c "set default_transaction_read_only = on; select current_setting('server_version_num')::int / 10000, has_table_privilege('auth.users','select') and has_table_privilege('storage.objects','select') and has_schema_privilege('cron','usage')" 2>/dev/null); then
      read -r ver priv <<<"$(tr '|' ' ' <<<"$r")"
      [[ "$priv" == t ]] && out "- PostgreSQL: **autenticado** (PG $ver, sessão somente leitura, leitura de auth/storage/cron OK)" || { out "- PostgreSQL: autenticado, mas SEM leitura de auth/storage/cron"; FAILS=$((FAILS + 1)); }
      OBJ=$(psql "$DBN" -XtA -c "select bucket_id || '/' || name from storage.objects order by created_at limit 1" 2>/dev/null || true)
    else out "- PostgreSQL: **FALHOU** (login recusado ou host incorreto)"; FAILS=$((FAILS + 1)); fi
    unset PGPASSWORD
  else out "- PostgreSQL: não testado (faltam SUPABASE_DB_PASSWORD e/ou a variável SUPABASE_POOLER_HOST)"; FAILS=$((FAILS + 1)); fi
  # 2) Storage: lê 1 byte de um objeto real (Range) — prova leitura sem baixar o arquivo; o nome não é impresso.
  if [[ -n "${SUPABASE_SERVICE_ROLE_KEY:-}" ]]; then
    r=$(OBJ="$OBJ" python3 - <<'PY2'
import os, urllib.request as q, urllib.parse as u
k = os.environ["SUPABASE_SERVICE_ROLE_KEY"]; base = f"https://{os.environ['REF']}.supabase.co/storage/v1"
h = {"apikey": k, "authorization": "Bearer " + k}
def st(url, extra={}):
    try: return q.urlopen(q.Request(url, headers={**h, **extra}), timeout=20).status
    except q.HTTPError as e: return e.code
    except Exception: return 0
b = st(base + "/bucket")
o = st(base + "/object/authenticated/" + u.quote(os.environ["OBJ"]), {"range": "bytes=0-0"}) if os.environ.get("OBJ") else "sem-objeto"
print(b, o)
PY2
)
    read -r bst ost <<<"$r"
    if [[ $bst == 200 && ( $ost == 206 || $ost == 200 ) ]]; then out "- Storage: **leitura OK** (lista de buckets HTTP $bst, 1 byte de um objeto real HTTP $ost)"
    else out "- Storage: **FALHOU** (buckets HTTP $bst, objeto $ost)"; FAILS=$((FAILS + 1)); fi
  else out "- Storage: não testado (falta SUPABASE_SERVICE_ROLE_KEY)"; FAILS=$((FAILS + 1)); fi
  # 3) B2: autoriza a chave (só leitura de metadados), mostra as permissões dela e lista o prefixo de destino.
  if [[ -n "${RCLONE_CONFIG_DEST_ACCOUNT:-}" && -n "${RCLONE_CONFIG_DEST_KEY:-}" ]]; then
    caps=$(python3 - <<'PY2'
import os, json, base64, urllib.request as q
t = base64.b64encode(f"{os.environ['RCLONE_CONFIG_DEST_ACCOUNT']}:{os.environ['RCLONE_CONFIG_DEST_KEY']}".encode()).decode()
try:
    d = json.load(q.urlopen(q.Request("https://api.backblazeb2.com/b2api/v3/b2_authorize_account", headers={"authorization": "Basic " + t}), timeout=20))
except Exception as e:
    print("ERRO", getattr(e, "code", "rede")); raise SystemExit
a = d["apiInfo"]["storageApi"]["allowed"]
restrito = "sim" if a.get("buckets") else "NAO"
print("OK", restrito, ",".join(sorted(a.get("capabilities", []))))
PY2
)
    read -r st restrito capl <<<"$caps"
    if [[ $st == OK ]]; then
      out "- B2: **chave autenticada** · restrita a 1 bucket: $restrito · permissões: $capl"
      [[ $restrito == sim ]] || { out "- B2: chave NÃO restrita a um bucket (menor privilégio violado)"; FAILS=$((FAILS + 1)); }
      [[ ",$capl," == *",deleteFiles,"* ]] && out "- B2: aviso — a chave pode APAGAR arquivos (proteja com Object Lock)"
      [[ ",$capl," == *",writeFiles,"* ]] || { out "- B2: chave sem writeFiles (o backup não conseguirá enviar)"; FAILS=$((FAILS + 1)); }
      if rclone lsf --max-depth 1 "dest:$DEST_PATH" >/dev/null 2>&1; then out "- B2: **bucket acessível** (listagem do destino OK, nada gravado)"
      else out "- B2: **FALHOU** a listagem do bucket (nome do bucket ou permissão)"; FAILS=$((FAILS + 1)); fi
    else out "- B2: **FALHOU** a autenticação ($restrito)"; FAILS=$((FAILS + 1)); fi
  else out "- B2: não testado (faltam B2_KEY_ID/B2_APPLICATION_KEY/B2_BUCKET)"; FAILS=$((FAILS + 1)); fi
  [[ -n "${BACKUP_PASSPHRASE:-}" ]] && { (( ${#BACKUP_PASSPHRASE} >= 24 )) && out "- BACKUP_PASSPHRASE: presente (≥ 24)" || { out "- BACKUP_PASSPHRASE: curta"; FAILS=$((FAILS + 1)); }; } \
    || { out "- BACKUP_PASSPHRASE: ausente"; FAILS=$((FAILS + 1)); }
  # No push sem segredos o job passa (só rede); com segredos parciais ou errados, falha.
  if (( FAILS )) && [[ -n "${SUPABASE_SERVICE_ROLE_KEY:-}${RCLONE_CONFIG_DEST_ACCOUNT:-}${PGPASSWORD:-}${SUPABASE_POOLER_HOST:-}" ]]; then die "conectividade incompleta ($FAILS item(ns))"; fi
  (( FAILS )) && out "**Resultado:** só rede verificada — segredos ainda não cadastrados" || out "**Resultado: conectividade autenticada COMPLETA** (PostgreSQL, Storage, B2) — nada foi gravado"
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
