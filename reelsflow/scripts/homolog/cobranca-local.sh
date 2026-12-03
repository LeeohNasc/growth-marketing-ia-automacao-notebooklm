#!/usr/bin/env bash
# Homologação LOCAL e ISOLADA de login + cobrança (Linux/macOS/WSL; requer Docker, Node 20+, pnpm, psql, curl).
# Sobe um Supabase próprio (projeto "cfhomolog", portas 573xx) com TODAS as migrations do repositório, dados fictícios,
# Stripe SIMULADA (webhook assinado com segredo de teste local), compila e sobe o app real e roda o fluxo no navegador.
# Não usa a produção, a prévia da Vercel, chaves reais, contas reais de redes sociais nem cobra nada.
# uso (na pasta reelsflow):  bash scripts/homolog/cobranca-local.sh        (MANTER=1 deixa o ambiente de pé)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CLI="npx -y supabase@3.5.0"
APP_PORT=3100; STRIPE_PORT=12111; APP="http://127.0.0.1:$APP_PORT"
OUT="${OUT:-${TMPDIR:-/tmp}/criaflow-homolog-evidencias}"; mkdir -p "$OUT"
for c in docker node pnpm psql curl; do command -v $c >/dev/null || { echo "falta $c"; exit 1; }; done
docker info >/dev/null 2>&1 || { echo "Docker não está rodando"; exit 1; }

PROJ="$(mktemp -d)"; PIDS=()
limpar() {
  for p in "${PIDS[@]:-}"; do [[ -n "$p" ]] && kill "$p" 2>/dev/null || true; done
  if [[ "${MANTER:-0}" != 1 ]]; then (cd "$PROJ" && $CLI stop --no-backup >/dev/null 2>&1) || true; rm -rf -- "$PROJ"; fi
}
trap limpar EXIT
mkdir -p "$PROJ/supabase/migrations"
cp "$ROOT"/supabase/migrations/*.sql "$PROJ/supabase/migrations/"
cat > "$PROJ/supabase/config.toml" <<EOF
project_id = "cfhomolog"
[api]
enabled = true
port = 57321
[db]
port = 57322
shadow_port = 57320
major_version = 17
[db.pooler]
enabled = false
port = 57329
[studio]
enabled = false
port = 57323
[local_smtp]
enabled = false
port = 57324
[auth]
enabled = true
site_url = "$APP"
additional_redirect_urls = ["$APP/**"]
EOF
echo "1/7 Supabase local isolado + migrations ($(ls "$PROJ/supabase/migrations" | wc -l) arquivos)"
(cd "$PROJ" && $CLI start -x studio,realtime,edge-runtime,imgproxy,mailpit,vector,logflare,postgres-meta,supavisor >/dev/null)
eval "$(cd "$PROJ" && $CLI status -o env | grep -E '^(API_URL|DB_URL|ANON_KEY|SERVICE_ROLE_KEY)=')"
[[ "$API_URL" == http://127.0.0.1:57321 ]] || { echo "API local inesperada: $API_URL"; exit 1; }

echo "2/7 usuários e dados fictícios"
SENHA="homolog-$(openssl rand -hex 8)"
for e in homolog-a@exemplo.test homolog-b@exemplo.test; do
  curl -sf -X POST "$API_URL/auth/v1/admin/users" -H "apikey: $SERVICE_ROLE_KEY" -H "authorization: Bearer $SERVICE_ROLE_KEY" \
    -H 'content-type: application/json' -d "{\"email\":\"$e\",\"password\":\"$SENHA\",\"email_confirm\":true}" >/dev/null
done
psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -f "$ROOT/scripts/homolog/seed.sql"

echo "3/7 build do app apontando para o Supabase local"
WHSEC="whsec_local_$(openssl rand -hex 16)"
export NEXT_PUBLIC_SITE_URL="$APP" NEXT_PUBLIC_SUPABASE_URL="$API_URL" NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$ANON_KEY"
(cd "$ROOT/apps/web" && pnpm build > "$OUT/build.log" 2>&1) || { tail -20 "$OUT/build.log"; exit 1; }

echo "4/7 Stripe simulada e app"
NODE_PATH="$ROOT/apps/web/node_modules" WHSEC="$WHSEC" APP_URL="$APP" FAKE_PORT=$STRIPE_PORT \
  PRICES_JSON='{"price_localbusinessmonth":{"amount":1000,"interval":"month"},"price_localbusinessyear":{"amount":10000,"interval":"year"},"price_localpromonth":{"amount":2000,"interval":"month"},"price_localproyear":{"amount":20000,"interval":"year"},"price_localpremiummonth":{"amount":3000,"interval":"month"}}' \
  node "$ROOT/scripts/homolog/fake-stripe.cjs" > "$OUT/stripe-simulada.log" 2>&1 & PIDS+=($!)
(cd "$ROOT/apps/web" && SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" STRIPE_SECRET_KEY="sk_test_local_only" \
  STRIPE_WEBHOOK_SECRET="$WHSEC" STRIPE_API_BASE="http://127.0.0.1:$STRIPE_PORT" AUTH_RATE_SECRET="$(openssl rand -hex 32)" \
  BILLING_RECONCILE_TOKEN="$(openssl rand -hex 32)" exec pnpm exec next start -p $APP_PORT -H 127.0.0.1 > "$OUT/app.log" 2>&1) & PIDS+=($!)
for _ in $(seq 1 60); do curl -sf "$APP/login" >/dev/null && break; sleep 1; done

echo "5/7 fluxo no navegador"
FALHAS=0
AXE="$(ls "$ROOT"/node_modules/.pnpm/axe-core@*/node_modules/axe-core/axe.min.js | head -1)"
NODE_PATH="$ROOT/apps/web/node_modules" APP="$APP" SENHA="$SENHA" AXE_FILE="$AXE" OUT="$OUT" \
  node "$ROOT/scripts/homolog/fluxo-cobranca.cjs" || FALHAS=$((FALHAS + 1))

echo "6/7 webhook: assinatura inválida é recusada"
c1=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$APP/api/billing/webhook" -H 'content-type: application/json' -d '{"id":"evt_x","type":"checkout.session.completed"}')
c2=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$APP/api/billing/webhook" -H 'content-type: application/json' -H "stripe-signature: t=$(date +%s),v1=$(openssl rand -hex 32)" -d '{"id":"evt_y","type":"checkout.session.completed"}')
if [[ $c1 == 400 && $c2 == 400 ]]; then echo "✓ sem assinatura → $c1; assinatura falsa → $c2"; else echo "✗ webhook sem/assinatura falsa: $c1/$c2"; FALHAS=$((FALHAS + 1)); fi

echo "7/7 estado no banco"
q() { psql "$DB_URL" -X -At -c "$1"; }
chk() { if [[ "$(q "$2")" == "$3" ]]; then echo "✓ $1"; else echo "✗ $1 (obtido: $(q "$2"))"; FALHAS=$((FALHAS + 1)); fi; }
chk "A: business/active via Stripe, sem cancelamento" "select plan||'/'||status||'/'||coalesce(provider,'-')||'/'||cancel_at_period_end from public.subscriptions s join public.workspaces w on w.id=s.workspace_id where w.slug='homolog-a'" "business/active/stripe/false"
# (o cliente Stripe é vinculado ao abrir o checkout, de propósito; o que não pode existir é assinatura)
chk "A2 (desistiu): continua starter, sem assinatura Stripe" "select plan||'/'||coalesce(stripe_subscription_id,'-') from public.subscriptions s join public.workspaces w on w.id=s.workspace_id where w.slug='homolog-a2'" "starter/-"
chk "B (outro cliente): intocado" "select plan||'/'||coalesce(provider,'-') from public.subscriptions s join public.workspaces w on w.id=s.workspace_id where w.slug='homolog-b'" "starter/-"
chk "nenhum preço em modo produção" "select count(*) from public.billing_prices where livemode" "0"
chk "eventos de webhook com falha" "select count(*) from public.billing_events where status not in ('processed','ignored')" "0"
echo "evidências: $OUT"
if [[ $FALHAS == 0 ]]; then echo "HOMOLOGAÇÃO LOCAL: APROVADA"; else echo "HOMOLOGAÇÃO LOCAL: $FALHAS FALHA(S)"; exit 1; fi
