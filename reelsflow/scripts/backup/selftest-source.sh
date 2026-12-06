#!/usr/bin/env bash
# Origem DESCARTÁVEL para testar o backup sem tocar a produção: Supabase local "rfsource" com todas as migrations do
# repositório, 1 usuário fictício (o gatilho de cadastro cria perfil/workspace) e 3 arquivos aleatórios no Storage.
# Os jobs do pg_cron são removidos (as migrations apontam para a Edge Function de produção).
# uso: bash scripts/backup/selftest-source.sh <arquivo-env>   → grava SOURCE_DB_URL/SOURCE_STORAGE_URL/SOURCE_SERVICE_KEY
#      bash scripts/backup/selftest-source.sh --stop
set -Eeuo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DIR="${SELFTEST_DIR:-${RUNNER_TEMP:-/tmp}/rfsource}"
BASE="${SELFTEST_PORT_BASE:-59020}"
CLI=(npx -y supabase@3.5.0)
if [[ "${1:-}" == "--stop" ]]; then (cd "$DIR" && "${CLI[@]}" stop --no-backup >/dev/null 2>&1) || true; rm -rf "$DIR"; exit 0; fi
ENVF="${1:?arquivo env de saída}"
rm -rf "$DIR"; mkdir -p "$DIR/supabase"
cp -r "$ROOT/supabase/migrations" "$DIR/supabase/"
cat > "$DIR/supabase/config.toml" <<CFG
project_id = "rfsource"
[api]
port = $((BASE + 1))
[db]
port = $((BASE + 2))
shadow_port = $BASE
major_version = 17
[db.pooler]
enabled = false
port = $((BASE + 9))
[studio]
enabled = false
port = $((BASE + 3))
[local_smtp]
enabled = false
port = $((BASE + 4))
CFG
if ! (cd "$DIR" && "${CLI[@]}" start -x studio,realtime,edge-runtime,imgproxy,mailpit,vector,logflare,postgres-meta,supavisor > "$DIR/start.log" 2>&1); then
  # Stack local com dados fictícios: a saída não tem segredos de produção (chaves locais mascaradas por garantia).
  msg=$(grep -v '^\s*$' "$DIR/start.log" | tail -4 | sed -E 's#eyJ[A-Za-z0-9._-]{20,}#<jwt>#g' | cut -c1-300)
  echo "falha ao subir a origem descartável:"; echo "$msg"
  [[ -n "${GITHUB_ACTIONS:-}" ]] && echo "::error title=origem descartável::${msg//$'\n'/%0A}"
  exit 1
fi
DB="postgresql://postgres:postgres@127.0.0.1:$((BASE + 2))/postgres"
API="http://127.0.0.1:$((BASE + 1))"
KEY=$(cd "$DIR" && "${CLI[@]}" status -o env 2>/dev/null | sed -n 's/^SERVICE_ROLE_KEY="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p')
[[ -n "$KEY" ]] || { echo "chave local não encontrada"; exit 1; }
psql "$DB" -XqAt -c "select cron.unschedule(jobid) from cron.job" >/dev/null 2>&1 || true
curl -fsS -o /dev/null -X POST "$API/auth/v1/admin/users" -H "apikey: $KEY" -H "authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d '{"email":"selftest@example.invalid","password":"selftest-'"$RANDOM$RANDOM"'","email_confirm":true}'
WS=$(psql "$DB" -XtAc "select coalesce((select id::text from public.workspaces limit 1), gen_random_uuid()::text)")
for i in 1 2 3; do
  head -c $((200000 * i)) /dev/urandom > "$DIR/f$i.bin"
  curl -fsS -o /dev/null -X POST "$API/storage/v1/object/media/$WS/selftest-$i/original.mp4" -H "apikey: $KEY" \
    -H "authorization: Bearer $KEY" -H 'content-type: video/mp4' --data-binary @"$DIR/f$i.bin"
done
printf 'SOURCE_DB_URL=%s\nSOURCE_STORAGE_URL=%s\nSOURCE_SERVICE_KEY=%s\n' "$DB" "$API" "$KEY" > "$ENVF"
echo "origem descartável pronta: $(psql "$DB" -XtAc "select count(*) from auth.users") usuário(s), $(psql "$DB" -XtAc "select count(*) from storage.objects") arquivo(s), $(psql "$DB" -XtAc "select count(*) from public.workspaces") workspace(s)"
