#!/usr/bin/env bash
# Ambiente LOCAL de UX: Supabase isolado ("cfux", portas 576xx) com TODAS as migrations, dados FICTÍCIOS ricos
# (contas, vídeos com miniaturas reais, campanhas, fila em todos os estados, métricas) e o app em `next dev`.
# Não usa a produção, a prévia da Vercel, chaves reais nem contas reais.
# uso (na pasta reelsflow):  bash scripts/ux/ambiente-ux.sh      → imprime URL e credenciais LOCAIS de teste
#                            bash scripts/ux/ambiente-ux.sh parar
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CLI="npx -y supabase@3.5.0"
STATE="${UX_STATE:-${TMPDIR:-/tmp}/criaflow-ux}"
APP_PORT="${APP_PORT:-3200}"; APP="http://127.0.0.1:$APP_PORT"
mkdir -p "$STATE"
if [[ "${1:-}" == "parar" ]]; then
  [[ -f "$STATE/app.pid" ]] && kill "$(cat "$STATE/app.pid")" 2>/dev/null || true
  (cd "$STATE/proj" && $CLI stop --no-backup) || true
  exit 0
fi
for c in docker node pnpm psql curl ffmpeg openssl; do command -v $c >/dev/null || { echo "falta $c"; exit 1; }; done
mkdir -p "$STATE/proj/supabase/migrations" "$STATE/media"
cp "$ROOT"/supabase/migrations/*.sql "$STATE/proj/supabase/migrations/"
cat > "$STATE/proj/supabase/config.toml" <<CFG
project_id = "cfux"
[api]
enabled = true
port = 57621
[db]
port = 57622
shadow_port = 57620
major_version = 17
[db.pooler]
enabled = false
port = 57629
[studio]
enabled = false
port = 57623
[local_smtp]
enabled = false
port = 57624
[auth]
enabled = true
site_url = "$APP"
additional_redirect_urls = ["$APP/**"]
CFG
echo "1/4 Supabase local isolado + migrations"
(cd "$STATE/proj" && $CLI start -x studio,realtime,edge-runtime,imgproxy,mailpit,vector,logflare,postgres-meta,supavisor >/dev/null)
eval "$(cd "$STATE/proj" && $CLI status -o env | grep -E '^(API_URL|DB_URL|ANON_KEY|SERVICE_ROLE_KEY)=')"
[[ "$API_URL" == http://127.0.0.1:57621 ]] || { echo "API local inesperada: $API_URL"; exit 1; }

if [[ "$(psql "$DB_URL" -X -At -c "select count(*) from public.workspaces")" == "0" ]]; then
  echo "2/4 usuários e dados fictícios"
  SENHA="ux-$(openssl rand -hex 6)"; echo "$SENHA" > "$STATE/senha"
  for e in ux-dono@exemplo.test ux-vazio@exemplo.test; do
    curl -sf -X POST "$API_URL/auth/v1/admin/users" -H "apikey: $SERVICE_ROLE_KEY" -H "authorization: Bearer $SERVICE_ROLE_KEY" \
      -H 'content-type: application/json' -d "{\"email\":\"$e\",\"password\":\"$SENHA\",\"email_confirm\":true}" >/dev/null
  done
  psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -f "$ROOT/scripts/ux/seed-ux.sql"
  echo "3/4 vídeos e miniaturas fictícios (ffmpeg) → storage local"
  i=0
  psql "$DB_URL" -X -At -F ' ' -c "select storage_path, thumbnail_path from public.media_assets order by name" | while read -r sp tp; do
    i=$((i + 1)); hue=$(( (i * 37) % 360 ))
    ffmpeg -nostdin -v error -y -f lavfi -i "gradients=size=540x960:rate=30:duration=3:speed=0.02:seed=$i" -f lavfi -i "sine=frequency=$((300 + i * 40)):duration=3" \
      -vf "hue=h=$hue" -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest -movflags +faststart "$STATE/media/v$i.mp4"
    ffmpeg -nostdin -v error -y -i "$STATE/media/v$i.mp4" -frames:v 1 -vf "scale=360:-1" "$STATE/media/t$i.jpg"
    for pair in "$sp:$STATE/media/v$i.mp4:video/mp4" "$tp:$STATE/media/t$i.jpg:image/jpeg"; do
      IFS=: read -r path file ctype <<<"$pair"
      curl -sf -X POST "$API_URL/storage/v1/object/media/$path" -H "authorization: Bearer $SERVICE_ROLE_KEY" -H "content-type: $ctype" --data-binary "@$file" >/dev/null
    done
  done
fi
SENHA="$(cat "$STATE/senha")"

echo "4/4 app em modo de desenvolvimento ($APP)"
[[ -f "$STATE/app.pid" ]] && kill "$(cat "$STATE/app.pid")" 2>/dev/null || true
(cd "$ROOT/apps/web" && NEXT_PUBLIC_SITE_URL="$APP" NEXT_PUBLIC_SUPABASE_URL="$API_URL" NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$ANON_KEY" \
  SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" AUTH_RATE_SECRET="$(openssl rand -hex 32)" \
  setsid nohup pnpm exec next dev -p "$APP_PORT" -H 127.0.0.1 < /dev/null > "$STATE/app.log" 2>&1 & echo $! > "$STATE/app.pid")
for _ in $(seq 1 90); do curl -sf "$APP/login" >/dev/null && break; sleep 1; done
cat > "$STATE/env" <<ENV
APP=$APP
UX_EMAIL=ux-dono@exemplo.test
UX_EMAIL_VAZIO=ux-vazio@exemplo.test
UX_SENHA=$SENHA
ENV
echo "pronto: $APP · login ux-dono@exemplo.test (workspace cheio) ou ux-vazio@exemplo.test (vazio) · senha local em $STATE/senha"
