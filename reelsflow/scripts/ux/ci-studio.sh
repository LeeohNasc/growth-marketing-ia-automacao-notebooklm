#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="${RUNNER_TEMP:?}/criaflow-evidencias"
mkdir -p "$OUT"
eval "$(cd "$UX_STATE/proj" && npx -y supabase@3.5.0 status -o env | grep -E '^(API_URL|DB_URL|ANON_KEY|SERVICE_ROLE_KEY)=')"
set -a
source "$UX_STATE/env"
export ANON_KEY SUPA_URL="$API_URL" SERVICE_KEY="$SERVICE_ROLE_KEY" LOCAL_DB_URL="$DB_URL"
export DATABASE_URL="$DB_URL" SUPABASE_URL="$API_URL" SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY"
set +a
[[ "$API_URL" == http://127.0.0.1:57621 && "$DB_URL" == *@127.0.0.1:57622/* ]]
psql "$DB_URL" -XAt -v ON_ERROR_STOP=1 -c 'select version from supabase_migrations.schema_migrations order by version' > "$OUT/migrations.txt"
grep -qx '20261204000027' "$OUT/migrations.txt"
! grep -qx '20261204000028' "$OUT/migrations.txt"

cd "$ROOT"
psql "$DB_URL" -X -v ON_ERROR_STOP=1 -f scripts/ux/legacy-billing-fixture.sql | tee "$OUT/legacy-billing.txt"
pnpm --filter @reelsflow/worker exec tsx scripts/local-edge-like.ts > "$UX_STATE/worker.log" 2>&1 &
worker=$!
trap 'kill "$worker" 2>/dev/null || true' EXIT

# O pnpm não expõe dependências transitivas no diretório raiz.
export NODE_PATH="$(cd apps/web && node -p 'require("node:path").dirname(require("node:path").dirname(require.resolve("playwright/package.json", {paths:[require.resolve("@playwright/test/package.json")]})))')"
ffmpeg -v error -y -f lavfi -i "color=c=0x3730a3:s=360x640:r=30" -f lavfi -i "sine=frequency=440:sample_rate=48000" -t 100 -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -movflags +faststart apps/web/e2e-render/site/fixtures/long-v.mp4
node scripts/ux/studio-homolog.cjs "$OUT" | tee "$OUT/studio.txt"
