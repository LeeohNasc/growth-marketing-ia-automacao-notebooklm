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
