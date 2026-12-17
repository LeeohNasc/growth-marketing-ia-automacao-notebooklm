#!/usr/bin/env bash
# Roda DENTRO do sandbox como root. PUB=https://<sandbox>.vercel.run  REV=<commit esperado>
set -euo pipefail
W=/vercel/sandbox; F=$W/files; export HOME=/root
step() { echo "== $(date +%T) $*"; }
step "1 pacotes"
for _ in 1 2 3; do command -v docker >/dev/null && command -v psql >/dev/null && break; dnf clean packages -q || true; dnf install -y -q docker git tar xz postgresql17 || sleep 3; done
docker info >/dev/null 2>&1 || (setsid dockerd >/var/log/dockerd.log 2>&1 &) ; for _ in $(seq 60); do docker info >/dev/null 2>&1 && break; sleep 1; done; docker info >/dev/null
curl -fsSL https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz | tar -xJ -C /tmp
cp /tmp/ffmpeg-*-static/ffmpeg /tmp/ffmpeg-*-static/ffprobe /usr/local/bin/
command -v pnpm >/dev/null || npm i -g pnpm@10 >/dev/null 2>&1
step "2 código"
rm -rf $W/repo; git clone -q --depth 20 -b claude/criaflow-v2-rc1-sync https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm.git $W/repo
cd $W/repo/reelsflow; git rev-parse --short HEAD; [[ "$(git rev-parse HEAD)" == "$REV"* ]] || { echo "commit inesperado"; exit 1; }
pnpm install --frozen-lockfile >/dev/null 2>&1 || pnpm install --frozen-lockfile
step "3 supabase local + dados fictícios"
sed '/^echo "4\/4/,$d' scripts/ux/ambiente-ux.sh > scripts/ux/.ux-sem-app.sh
UX_STATE=/tmp/criaflow-ux bash scripts/ux/.ux-sem-app.sh
eval "$(cd /tmp/criaflow-ux/proj && npx -y supabase@3.5.0 status -o env | grep -E '^(API_URL|DB_URL|ANON_KEY|SERVICE_ROLE_KEY)=')"
step "4 build do app (endereço público)"
cd apps/web
export NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_SITE_URL="$PUB" NEXT_PUBLIC_SUPABASE_URL="$PUB" NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$ANON_KEY"
pnpm exec next build > /tmp/build.log 2>&1 || { tail -40 /tmp/build.log; exit 1; }
step "5 serviços"
SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" AUTH_RATE_SECRET="$(openssl rand -hex 32)" NODE_OPTIONS="--require $F/fetch-shim.cjs" \
  setsid nohup pnpm exec next start -p 3200 -H 127.0.0.1 </dev/null >/tmp/app.log 2>&1 &
cd ../..
DATABASE_URL="$DB_URL" SUPABASE_URL="$API_URL" SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" \
  setsid nohup pnpm --filter @reelsflow/worker exec tsx scripts/local-edge-like.ts </dev/null >/tmp/worker.log 2>&1 &
setsid nohup node $F/proxy.cjs </dev/null >/tmp/proxy.log 2>&1 &
for _ in $(seq 60); do curl -sf -o /dev/null http://127.0.0.1:3000/login && break; sleep 1; done
step "6 autoverificação"
echo "login: $(curl -s -o /dev/null -w %{http_code} http://127.0.0.1:3000/login)"
echo "anon rest: $(curl -s -o /dev/null -w %{http_code} -H "apikey: $ANON_KEY" http://127.0.0.1:3000/rest/v1/workspaces?select=id)"
echo "chave servidor no proxy: $(curl -s -o /dev/null -w %{http_code} -H "apikey: $SERVICE_ROLE_KEY" -H "authorization: Bearer $SERVICE_ROLE_KEY" http://127.0.0.1:3000/rest/v1/workspaces?select=id)"
echo "admin auth no proxy: $(curl -s -o /dev/null -w %{http_code} -H "apikey: $ANON_KEY" http://127.0.0.1:3000/auth/v1/admin/users)"
cp /tmp/criaflow-ux/senha /root/senha
step "PRONTO"
