#!/usr/bin/env bash
# Pré-checagem SOMENTE LEITURA da homologação antes da validação comercial. Não grava nada, não envia e-mail,
# não cria cobrança e nunca imprime valores de segredos (só nomes e sim/não).
# Uso: BASE=https://criaflow-demo.vercel.app VERCEL_PROJECT=prj_... VERCEL_TEAM=team_... \
#      VERCEL_TOKEN=<token> ASAAS_KEY=<chave sandbox> bash scripts/release/preflight-homolog.sh
# (Na sessão de nuvem do projeto, VERCEL_TOKEN e ASAAS_KEY podem ser "x": o proxy injeta as credenciais.)
set -uo pipefail
BASE="${BASE:-https://criaflow-demo.vercel.app}"
fail=0
ok() { printf '%-4s %s\n' "$1" "$2"; [[ "$1" == "OK" ]] || fail=1; }

# 1. Variáveis na Vercel (nomes apenas)
if [[ -n "${VERCEL_TOKEN:-}" && -n "${VERCEL_PROJECT:-}" ]]; then
  names=$(curl -s -H "Authorization: Bearer $VERCEL_TOKEN" "https://api.vercel.com/v10/projects/$VERCEL_PROJECT/env?teamId=${VERCEL_TEAM:-}" \
    | python3 -c "import json,sys; print(' '.join(e['key'] for e in json.load(sys.stdin).get('envs',[]) if 'production' in e.get('target',[])))")
  for k in ASAAS_API_KEY SUPABASE_SERVICE_ROLE_KEY ASAAS_WEBHOOK_TOKEN CRON_SECRET BILLING_RECONCILE_TOKEN NEXT_PUBLIC_SITE_URL; do
    [[ " $names " == *" $k "* ]] && ok OK "Vercel: $k presente" || ok FALTA "Vercel: $k ausente"
  done
else
  ok PULA "Vercel: VERCEL_TOKEN/VERCEL_PROJECT não informados"
fi

# 2. Asaas Sandbox: conta e webhook apontando para a homologação
if [[ -n "${ASAAS_KEY:-}" ]]; then
  st=$(curl -s -H "access_token: $ASAAS_KEY" https://api-sandbox.asaas.com/v3/myAccount/status | python3 -c "import json,sys; print(json.load(sys.stdin).get('general','?'))" 2>/dev/null)
  [[ "$st" == "APPROVED" ]] && ok OK "Asaas: conta Sandbox aprovada" || ok FALTA "Asaas: status da conta = $st"
  curl -s -H "access_token: $ASAAS_KEY" https://api-sandbox.asaas.com/v3/webhooks | python3 -c "
import json,sys
want='$BASE/api/billing/asaas/webhook'
hooks=json.load(sys.stdin).get('data',[])
h=[x for x in hooks if x.get('url')==want]
if not h: print('FALTA Asaas: nenhum webhook para', want, f'({len(hooks)} cadastrados)'); sys.exit(1)
x=h[0]; bad=[k for k,v in (('ativo',x.get('enabled')),('fila não interrompida',not x.get('interrupted'))) if not v]
print(('OK   ' if not bad else 'FALTA')+' Asaas: webhook cadastrado'+('' if not bad else ' mas '+', '.join(bad)), '| eventos:', len(x.get('events') or []))
sys.exit(1 if bad else 0)" || fail=1
else
  ok PULA "Asaas: ASAAS_KEY não informada"
fi

# 3. App publicado: rotas protegidas e páginas públicas
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
[[ $(code -X POST "$BASE/api/billing/asaas/webhook" -d '{}') == 401 ]] && ok OK "App: webhook sem token → 401" || ok ERRO "App: webhook sem token não retornou 401"
[[ $(code "$BASE/api/billing/reconcile") == 401 ]] && ok OK "App: conciliação sem token → 401" || ok ERRO "App: conciliação sem token não retornou 401"
for p in / /login /forgot-password /terms /privacy; do [[ $(code "$BASE$p") == 200 ]] && ok OK "App: $p 200" || ok ERRO "App: $p não respondeu 200"; done

# 4. Itens que só o painel mostra (não verificáveis por API sem credencial de gestão)
echo "MANUAL Supabase Auth → URL Configuration: Site URL = $BASE ; Redirect URLs contém $BASE/**"
echo "MANUAL Resend → Domains: domínio de envio com status Verified"
exit $fail
