#!/usr/bin/env bash
# Homologação LOCAL e ISOLADA da Tela Dividida (Linux/macOS/WSL; requer Docker, Node 20+, pnpm, psql, curl, ffmpeg).
# Sobe um Supabase próprio ("cfsplit", portas 574xx) com TODAS as migrations do repositório, um usuário fictício,
# compila e sobe o app real e roda no navegador: criar projeto → enviar 2 vídeos → configurar → gerar → Biblioteca.
# Não usa a produção, a prévia da Vercel, contas reais nem publica nada.
# uso (na pasta reelsflow):  bash scripts/homolog/split-local.sh        (MANTER=1 deixa o ambiente de pé)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CLI="npx -y supabase@3.5.0"
APP_PORT=3110; APP="http://127.0.0.1:$APP_PORT"
OUT="${OUT:-${TMPDIR:-/tmp}/criaflow-homolog-split}"; mkdir -p "$OUT"
for c in docker node pnpm psql curl ffmpeg openssl; do command -v $c >/dev/null || { echo "falta $c"; exit 1; }; done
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
project_id = "cfsplit"
[api]
enabled = true
port = 57421
[db]
port = 57422
shadow_port = 57420
major_version = 17
[db.pooler]
enabled = false
port = 57429
[studio]
enabled = false
port = 57423
[local_smtp]
enabled = false
port = 57424
[auth]
enabled = true
site_url = "$APP"
additional_redirect_urls = ["$APP/**"]
CFG
echo "1/6 Supabase local isolado + migrations ($(ls "$PROJ/supabase/migrations" | wc -l) arquivos)"
(cd "$PROJ" && $CLI start -x studio,realtime,edge-runtime,imgproxy,mailpit,vector,logflare,postgres-meta,supavisor >/dev/null)
eval "$(cd "$PROJ" && $CLI status -o env | grep -E '^(API_URL|DB_URL|ANON_KEY|SERVICE_ROLE_KEY)=')"
[[ "$API_URL" == http://127.0.0.1:57421 ]] || { echo "API local inesperada: $API_URL"; exit 1; }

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

echo "3/6 vídeos fictícios (ffmpeg)"
ffmpeg -v error -y -f lavfi -i testsrc2=size=1080x1920:rate=30:duration=4 -f lavfi -i sine=frequency=440:duration=4 \
  -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest -movflags +faststart "$OUT/superior.mp4"
ffmpeg -v error -y -f lavfi -i smptebars=size=720x1280:rate=30:duration=3 -f lavfi -i sine=frequency=880:duration=3 \
  -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest -movflags +faststart "$OUT/inferior.mp4"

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
  node "$ROOT/scripts/homolog/fluxo-split.cjs" || FALHAS=$((FALHAS + 1))

echo "6/6 estado no banco"
q() { psql "$DB_URL" -X -At -c "$1"; }
chk() { if [[ "$(q "$2")" == "$3" ]]; then echo "✓ $1"; else echo "✗ $1 (obtido: $(q "$2"))"; FALHAS=$((FALHAS + 1)); fi; }
# "pronto" só depois da análise do worker, que não roda aqui: o esperado é "processing" (em verificação).
chk "projeto em A: 40/60, vídeo final vinculado, em verificação" "select count(*) from public.split_projects s join public.workspaces w on w.id=s.workspace_id where w.slug='homolog-a' and s.render_status='processing' and s.rendered_media_id is not null and s.config->>'ratio'='40/60'" "1"
chk "vídeo final é mídia NOVA com origem no projeto" "select count(*) from public.media_assets m join public.split_projects s on s.rendered_media_id=m.id where m.source_split_id=s.id and m.id not in (s.top_media_id, s.bottom_media_id)" "1"
chk "origens intactas (2 vídeos enviados + 1 final)" "select count(*) from public.media_assets m join public.workspaces w on w.id=m.workspace_id where w.slug='homolog-a' and m.deleted_at is null" "3"
chk "nada criado no workspace B" "select (select count(*) from public.split_projects s join public.workspaces w on w.id=s.workspace_id where w.slug='homolog-b') + (select count(*) from public.media_assets m join public.workspaces w on w.id=m.workspace_id where w.slug='homolog-b')" "0"
chk "nenhuma publicação criada" "select count(*) from public.publication_jobs" "0"
echo "evidências: $OUT"
if [[ $FALHAS == 0 ]]; then echo "HOMOLOGAÇÃO LOCAL (Tela Dividida): APROVADA"; else echo "HOMOLOGAÇÃO LOCAL (Tela Dividida): $FALHAS FALHA(S)"; exit 1; fi
