#!/usr/bin/env bash
# Backup assistido da produção (Ubuntu no WSL2, Linux ou macOS). Um comando:
#     bash scripts/backup/run-production-backup.sh
#  1. confere as ferramentas e diz como instalar o que faltar;
#  2. pede host do pooler, senha do banco e chave service_role SEM ECO (não vão para histórico, argv nem logs);
#  3. testa banco e Storage só com leitura e roda backup-restore-verify.sh (restauração num Supabase LOCAL descartável);
#  4. cifra a pasta (gpg AES-256; a frase-senha é pedida pelo próprio gpg), testa a decriptação e gera o sha256;
#  5. grava <backup>.evidencia.txt (sem dados pessoais nem segredos) e só então apaga a pasta não cifrada.
# Não altera a produção. Variáveis opcionais: BACKUP_DIR (padrão ~/criaflow-backups), PROJECT_REF.
set -Eeuo pipefail
umask 077
HERE="$(cd "$(dirname "$0")" && pwd)"
REF="${PROJECT_REF:-mxeazufhstmdvpvhfjhw}"
DEST="${BACKUP_DIR:-$HOME/criaflow-backups}"
say() { printf '\n== %s\n' "$*"; }

say "1/5 ferramentas"
grep -q $'\r' "$HERE/backup-restore-verify.sh" && { echo "Scripts com quebra de linha do Windows. Clone o repositório DENTRO do WSL (cd ~ && git clone …)."; exit 1; }
[[ "$HERE" == /mnt/* ]] && echo "aviso: repositório em /mnt (disco do Windows) é lento; prefira ~ no WSL."
miss=()
command -v psql >/dev/null || miss+=("sudo apt install -y postgresql-client")
command -v python3 >/dev/null || miss+=("sudo apt install -y python3")
command -v gpg >/dev/null || miss+=("sudo apt install -y gnupg")
if ! command -v node >/dev/null || (( $(node -p 'process.versions.node.split(".")[0]') < 20 )); then
  miss+=("curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -   e depois   sudo apt install -y nodejs")
fi
if ! command -v docker >/dev/null || ! docker info >/dev/null 2>&1; then
  miss+=("Docker Desktop aberto + Settings → Resources → WSL Integration → ativar sua distro Ubuntu (depois feche e reabra o terminal)")
fi
if (( ${#miss[@]} )); then echo "Falta preparar:"; printf '  - %s\n' "${miss[@]}"; exit 1; fi
echo "ok: docker $(docker version -f '{{.Server.Version}}'), $(psql --version | cut -d' ' -f3), node $(node -v), $(gpg --version | head -1)"
free_gb=$(df -Pk "$HOME" | awk 'NR==2 {print int($4/1048576)}')
(( free_gb >= 6 )) || { echo "pouco espaço em $HOME (${free_gb} GB; precisa ~6 GB na primeira vez)"; exit 1; }

say "2/5 credenciais (nada aparece na tela nem fica no histórico)"
if [[ -z "${SOURCE_DB_URL:-}" ]]; then
  read -rp "Host do Session pooler (Painel Supabase → Connect → Session pooler; ex.: aws-0-sa-east-1.pooler.supabase.com): " POOLER_HOST
  [[ "$POOLER_HOST" =~ ^[a-z0-9.-]+\.supabase\.com$ ]] || { echo "host inválido"; exit 1; }
  read -rsp "Senha do banco (Database password): " PW; echo
  SOURCE_DB_URL="postgresql://postgres.$REF:$(printf %s "$PW" | python3 -c 'import sys,urllib.parse as u; print(u.quote(sys.stdin.read(), safe=""))')@$POOLER_HOST:5432/postgres?sslmode=require"
  unset PW
fi
if [[ -z "${SOURCE_SERVICE_KEY:-}" ]]; then
  read -rsp "Chave service_role (Settings → API Keys → Legacy API keys → service_role → Reveal): " SOURCE_SERVICE_KEY; echo
fi
[[ "$SOURCE_SERVICE_KEY" =~ ^(eyJ|sb_secret_) ]] || { echo "isso não parece uma chave service_role"; exit 1; }
export SOURCE_DB_URL SOURCE_SERVICE_KEY SOURCE_STORAGE_URL="${SOURCE_STORAGE_URL:-https://$REF.supabase.co}"

say "3/5 teste de leitura + backup + restauração isolada (primeira vez: 15–20 min por causa das imagens Docker)"
# Teste do banco sem senha na linha de comando: URL sem senha + PGPASSWORD só para este processo.
read -r NOPW PGPW_ENC < <(python3 - <<'PY'
import os, urllib.parse as u
p = u.urlsplit(os.environ["SOURCE_DB_URL"])
net = (p.username + "@" if p.username else "") + (p.hostname or "") + (f":{p.port}" if p.port else "")
print(u.urlunsplit((p.scheme, net, p.path, p.query, "")), u.quote(u.unquote(p.password or ""), safe=""))
PY
)
OBJ=$(PGPASSWORD="$(python3 -c 'import sys,urllib.parse as u; print(u.unquote(sys.argv[1]))' "$PGPW_ENC")" \
      psql "$NOPW" -XtA -v ON_ERROR_STOP=1 -c "select count(*) from storage.objects" 2>&1) \
  || { echo "banco: conexão recusada (confira host do pooler e senha) — $(echo "$OBJ" | tail -1 | cut -c1-160)"; exit 1; }
unset PGPW_ENC
node -e 'fetch(process.env.SOURCE_STORAGE_URL + "/storage/v1/bucket", { headers: { authorization: "Bearer " + process.env.SOURCE_SERVICE_KEY, apikey: process.env.SOURCE_SERVICE_KEY } })
  .then((r) => { console.log("storage: HTTP " + r.status); process.exit(r.ok ? 0 : 1); }, (e) => { console.log("storage: " + e.message); process.exit(2); })' \
  || { echo "chave service_role recusada pelo Storage"; exit 1; }
echo "banco ok ($OBJ objetos no Storage)"
mkdir -p "$DEST"
NAME="criaflow-backup-$(date +%Y%m%d-%H%M%S)"; BK="$DEST/$NAME"
set +e
bash "$HERE/backup-restore-verify.sh" "$BK" 2>&1 | tee "$BK.console.txt"
RC=${PIPESTATUS[0]}
set -e
unset SOURCE_DB_URL SOURCE_SERVICE_KEY
echo "EXIT=$RC" >> "$BK.console.txt"
if (( RC != 0 )); then
  echo; echo "BACKUP NÃO COMPROVADO (EXIT=$RC). Envie só: $BK.console.txt e $BK/verificacao.txt (se existir)."
  echo "A pasta $BK tem dados pessoais e NÃO está cifrada: apague-a depois de enviar a evidência (rm -rf \"$BK\")."
  exit "$RC"
fi

say "4/5 criptografia (o gpg pede a frase-senha duas vezes; guarde-a no gerenciador de senhas)"
export GPG_TTY="$(tty 2>/dev/null || true)"
if ! { tar -C "$DEST" -cf - "$NAME" | gpg --symmetric --cipher-algo AES256 -o "$BK.tar.gpg"; }; then
  rm -f "$BK.tar.gpg"; echo "criptografia falhou; a pasta aberta $BK foi mantida (contém dados pessoais)"; exit 4
fi
ENTRIES=$(gpg -d --quiet "$BK.tar.gpg" | tar -tf - | wc -l)
EXPECTED=$(cd "$DEST" && find "$NAME" | wc -l)
gpg -d --quiet "$BK.tar.gpg" | tar -xOf - "$NAME/SHA256SUMS" | cmp -s - "$BK/SHA256SUMS" \
  || { echo "decriptação de teste falhou; a pasta aberta foi mantida"; exit 4; }
(( ENTRIES == EXPECTED )) || { echo "arquivo cifrado incompleto ($ENTRIES de $EXPECTED); a pasta aberta foi mantida"; exit 4; }
(cd "$DEST" && sha256sum "$NAME.tar.gpg" > "$NAME.tar.gpg.sha256")

say "5/5 evidência"
{
  echo "CriaFlow — evidência de backup ($(date -Iseconds))"
  echo "commit dos scripts: $(git -C "$HERE" rev-parse --short HEAD 2>/dev/null || echo '?')"
  echo "--- resultado"; tail -3 "$BK.console.txt"
  echo "--- arquivo cifrado"; cat "$BK.tar.gpg.sha256"; du -h "$BK.tar.gpg" | cut -f1
  echo "entradas no arquivo cifrado: $ENTRIES (esperado $EXPECTED) · decriptação testada: OK"
  echo "--- verificacao.txt"; cat "$BK/verificacao.txt"
} > "$BK.evidencia.txt"
rm -rf "$BK" "$BK.console.txt"
echo "PRONTO. Backup cifrado: $BK.tar.gpg"
echo "Copie $BK.tar.gpg e $BK.tar.gpg.sha256 para 2 lugares (ex.: disco externo em /mnt/d e uma nuvem pessoal)."
echo "Envie no chat APENAS o conteúdo de: $BK.evidencia.txt"
