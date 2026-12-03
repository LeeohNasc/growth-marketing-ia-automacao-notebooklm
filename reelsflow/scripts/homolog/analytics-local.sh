#!/usr/bin/env bash
# Homologação LOCAL e ISOLADA de Resultados/analytics de conteúdo (Linux/macOS/WSL; requer Docker, Node 20+, pnpm, psql, curl).
# Sobe um Supabase próprio ("cfanalytics", portas 575xx) com TODAS as migrations do repositório, usuários fictícios e
# métricas FICTÍCIAS gravadas direto no banco local (como o worker gravaria a partir da Zernio). Não chama a Zernio,
# não usa a produção, a prévia da Vercel nem contas reais.
# uso (na pasta reelsflow):  bash scripts/homolog/analytics-local.sh        (MANTER=1 deixa o ambiente de pé)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CLI="npx -y supabase@3.5.0"
APP_PORT=3120; APP="http://127.0.0.1:$APP_PORT"
OUT="${OUT:-${TMPDIR:-/tmp}/criaflow-homolog-analytics}"; mkdir -p "$OUT"
for c in docker node pnpm psql curl openssl; do command -v $c >/dev/null || { echo "falta $c"; exit 1; }; done
docker info >/dev/null 2>&1 || { echo "Docker não está rodando"; exit 1; }

PROJ="$(mktemp -d)"; PIDS=()
limpar() {
  for p in "${PIDS[@]:-}"; do [[ -n "$p" ]] && kill "$p" 2>/dev/null || true; done
  if [[ "${MANTER:-0}" != 1 ]]; then (cd "$PROJ" && $CLI stop --no-backup >/dev/null 2>&1) || true; rm -rf -- "$PROJ"; fi
}
trap limpar EXIT
mkdir -p "$PROJ/supabase/migrations"
cp "$ROOT"/supabase/migrations/*.sql "$PROJ/supabase/migrations/"
cat > "$PROJ/supabase/config.toml" <<CFG
project_id = "cfanalytics"
[api]
enabled = true
port = 57521
[db]
port = 57522
shadow_port = 57520
major_version = 17
[db.pooler]
enabled = false
port = 57529
[studio]
enabled = false
port = 57523
[local_smtp]
enabled = false
port = 57524
[auth]
enabled = true
site_url = "$APP"
additional_redirect_urls = ["$APP/**"]
CFG
echo "1/6 Supabase local isolado + migrations ($(ls "$PROJ/supabase/migrations" | wc -l) arquivos)"
(cd "$PROJ" && $CLI start -x studio,realtime,edge-runtime,imgproxy,mailpit,vector,logflare,postgres-meta,supavisor >/dev/null)
eval "$(cd "$PROJ" && $CLI status -o env | grep -E '^(API_URL|DB_URL|ANON_KEY|SERVICE_ROLE_KEY)=')"
[[ "$API_URL" == http://127.0.0.1:57521 ]] || { echo "API local inesperada: $API_URL"; exit 1; }

echo "2/6 usuários e workspaces fictícios"
SENHA="homolog-$(openssl rand -hex 8)"
for e in homolog-a@exemplo.test homolog-b@exemplo.test; do
  curl -sf -X POST "$API_URL/auth/v1/admin/users" -H "apikey: $SERVICE_ROLE_KEY" -H "authorization: Bearer $SERVICE_ROLE_KEY" \
    -H 'content-type: application/json' -d "{\"email\":\"$e\",\"password\":\"$SENHA\",\"email_confirm\":true}" >/dev/null
done
psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
  if exists (select 1 from auth.users where email not like '%@exemplo.test') then
    raise exception 'banco com usuários reais: este seed só roda num Supabase local vazio';
  end if;
end $$;
with u as (select id, email from auth.users)
insert into public.workspaces (name, slug, created_by)
select n, s, (select id from u where email = e)
from (values ('Homologação A', 'homolog-a', 'homolog-a@exemplo.test'), ('Homologação B', 'homolog-b', 'homolog-b@exemplo.test')) v(n, s, e);
insert into public.workspace_members (workspace_id, user_id, role)
select id, created_by, 'owner' from public.workspaces where slug like 'homolog-%' on conflict do nothing;
insert into public.subscriptions (workspace_id, plan)
select id, 'starter' from public.workspaces where slug like 'homolog-%' on conflict (workspace_id) do nothing;
SQL

echo "3/6 métricas fictícias (A: 3 posts com histórico diário; B: 1 post que A não pode ver)"
psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -f "$ROOT/scripts/homolog/seed-analytics.sql"

echo "4/6 build do app apontando para o Supabase local"
export NEXT_PUBLIC_SITE_URL="$APP" NEXT_PUBLIC_SUPABASE_URL="$API_URL" NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$ANON_KEY"
(cd "$ROOT/apps/web" && pnpm build > "$OUT/build.log" 2>&1) || { tail -20 "$OUT/build.log"; exit 1; }
(cd "$ROOT/apps/web" && SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" AUTH_RATE_SECRET="$(openssl rand -hex 32)" \
  exec pnpm exec next start -p $APP_PORT -H 127.0.0.1 > "$OUT/app.log" 2>&1) & PIDS+=($!)
for _ in $(seq 1 60); do curl -sf "$APP/login" >/dev/null && break; sleep 1; done

echo "5/6 fluxo no navegador"
FALHAS=0
AXE="$(ls "$ROOT"/node_modules/.pnpm/axe-core@*/node_modules/axe-core/axe.min.js | head -1)"
NODE_PATH="$ROOT/apps/web/node_modules" APP="$APP" SENHA="$SENHA" AXE_FILE="$AXE" OUT="$OUT" \
  node "$ROOT/scripts/homolog/fluxo-analytics.cjs" || FALHAS=$((FALHAS + 1))

echo "6/6 estado no banco"
q() { psql "$DB_URL" -X -At -c "$1"; }
chk() { if [[ "$(q "$2")" == "$3" ]]; then echo "✓ $1"; else echo "✗ $1 (obtido: $(q "$2"))"; FALHAS=$((FALHAS + 1)); fi; }
chk "navegação não grava métricas (A com 3 posts, B com 1)" "select string_agg(n::text, '/' order by slug) from (select w.slug, count(p.id) n from public.workspaces w left join public.social_posts p on p.workspace_id = w.id group by w.slug) x" "3/1"
chk "nenhuma publicação criada" "select count(*) from public.publication_jobs" "0"
echo "evidências: $OUT"
if [[ $FALHAS == 0 ]]; then echo "HOMOLOGAÇÃO LOCAL (Resultados): APROVADA"; else echo "HOMOLOGAÇÃO LOCAL (Resultados): $FALHAS FALHA(S)"; exit 1; fi
