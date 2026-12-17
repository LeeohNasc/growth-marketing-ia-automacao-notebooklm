# Cobrança ponta a ponta com Stripe simulada (local)

Roda o app real (`next start`) + Supabase local + uma **Stripe simulada** (`fake-stripe.cjs`) que implementa só o
que o app usa e entrega webhooks **assinados** com o mesmo segredo de teste. Nada sai da máquina; nenhuma
chave real é usada. Serve para validar a jornada; a homologação final exige o sandbox real da Stripe.

1. Supabase local com as migrations 21–23; ative versões de plano e cadastre preços **fictícios** em
   `billing_prices` (`price_local…`).
2. `WHSEC=whsec_$(openssl rand -hex 16) PRICES_JSON='{"price_localbusinessmonth":{"amount":1000,"interval":"month"}}' node fake-stripe.cjs`
3. Build com `NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3100` e
   `STRIPE_SECRET_KEY=sk_test_localfake STRIPE_WEBHOOK_SECRET=<mesmo WHSEC> STRIPE_API_BASE=http://127.0.0.1:12111 SUPABASE_SERVICE_ROLE_KEY=<local> next start -p 3100`
   (`STRIPE_API_BASE` só é aceito com chave de teste e host local).
4. `SLUG=<ws> SLUG2=<outro ws> OUT=<pasta> SEED_FILE=… AXE_FILE=… node flow.cjs`

## Ciclo Stripe Sandbox verificado por eventos

Use um ambiente de teste isolado e siga [o procedimento de Stripe Sandbox](../../../../docs/DESBLOQUEIO_RC2.md#stripe-sandbox).
No manifesto privado, inclua `cycle` com `subscriptionId` e os IDs de eventos
`checkout`, `activation`, `renewal`, `failure` e `cancellation`, também descritos no array `events`.
O coletor consulta a Stripe em modo leitura e verifica a mesma assinatura, primeira
fatura e renovação efetiva. A confirmação do Checkout e a primeira fatura podem
aparecer em qualquer ordem. As etapas posteriores devem seguir a sequência do ensaio.
Use Test Clocks ou relógio de teste no Sandbox e preserve a evidência do estado do
workspace no app. Entrega duplicada e permissões continuam sendo verificações do
aplicativo; a consulta da Stripe não as certifica.
