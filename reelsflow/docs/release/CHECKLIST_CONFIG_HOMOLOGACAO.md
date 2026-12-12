# Checklist guiado — configuração da homologação (Fase 9.1)

Data: 12/12/2026 · Ambiente-alvo: **somente homologação**:

- site: https://criaflow-demo.vercel.app;
- projeto Vercel: `criaflow-demo`;
- projeto Supabase: `criaflow-demo`, ref `oejdfucnvrsusdbjkfmm`.

**Não use nenhum destes passos** no projeto Vercel `reelsflow` nem no Supabase `mxeazufhstmdvpvhfjhw` (produção).

## Regras para todos os passos

- Cole as chaves e as senhas **somente nos painéis** (Vercel, Supabase ou Stripe). Nunca no chat, em commit ou em issue.
- Os IDs de preço (`price_…`) e os IDs de produto **não são segredos**. Pode me enviar esses IDs para eu cadastrar os preços no banco da demo.
- Depois de mudar variáveis na Vercel, é preciso um novo deploy para elas valerem. Eu faço esse deploy quando você me avisar.
- Os nomes de menus podem variar um pouco conforme a versão dos painéis. O que importa é o **nome da variável** e o **valor de destino**.

---

## A. Supabase Auth: URLs (5 min, sem custo)

O objetivo é que os e-mails de cadastro e de recuperação de senha voltem para a demo, e não para `localhost`.

1. Abra o Supabase, projeto **criaflow-demo**, e vá em **Authentication → URL Configuration**.
2. Em **Site URL**, preencha `https://criaflow-demo.vercel.app`.
3. Em **Redirect URLs**, adicione:
   - `https://criaflow-demo.vercel.app/auth/confirm`
   - `https://criaflow-demo.vercel.app/auth/confirm?**`

   A rota `/auth/confirm` aceita os dois formatos: `?code=` (padrão PKCE) e `?token_hash=&type=`.
4. Salve.
5. Não é preciso mudar os templates de e-mail: o padrão (`{{ .ConfirmationURL }}`) funciona com o fluxo `?code=`.

**Como eu valido depois:**

- cadastro de um e-mail de teste e recuperação de senha;
- o link precisa abrir em `criaflow-demo.vercel.app/auth/confirm` e terminar logado.

## B. SMTP (10–20 min; pode exigir um domínio)

Hoje a demo usa o e-mail padrão do Supabase, que envia poucos e-mails por hora e não serve para teste comercial.

1. Escolha um provedor de SMTP. É uma decisão sua; eu não contrato nada.
   - Opções com plano gratuito: Resend, Brevo, Amazon SES (este exige conta AWS).
   - O provedor pede um **domínio verificado**, com registros DNS SPF e DKIM.
   - Sem domínio próprio, o SMTP fica bloqueado. Nesse caso, mantenha o e-mail padrão e saiba que o teste de cadastro fica limitado.
2. No Supabase, projeto **criaflow-demo**, vá em **Authentication → Emails → SMTP Settings** e ative **Enable Custom SMTP**.
3. Preencha:
   - **Sender email**: por exemplo `nao-responda@<seu-dominio>`;
   - **Sender name**: `Zellon AI (homologação)`;
   - **Host**, **Port** (465 ou 587), **Username** e **Password**: copie do painel do provedor. A senha vai só aqui.
4. Salve e, na mesma área, ajuste **Rate limits → emails per hour**. Por exemplo, 30.
5. *(Opcional; alertas operacionais do worker, outro canal.)* Vá em **Edge Functions → Secrets** e crie:
   - `RESEND_API_KEY`;
   - `EMAIL_FROM`;
   - `APP_URL` = `https://criaflow-demo.vercel.app`.

   Sem esses três, o worker registra `email_configured:false`, o que é esperado.

**Como eu valido:** os e-mails de cadastro e de recuperação chegam; e o registro do Auth (Logs → Auth) não pode ter erro de SMTP.

## C. Stripe Sandbox (20–30 min; sem cobrança real)

O código recusa a chave `sk_live_`, a não ser que `BILLING_ALLOW_LIVE=true` esteja definida. **Não crie essa variável.**

1. No Stripe Dashboard, entre no **modo de teste / Sandbox**: seletor de conta → *Sandboxes*, ou o botão *Test mode*. Confirme que o painel mostra a faixa de teste.
2. **Produtos e preços:** em *Product catalog*, crie os planos que serão vendidos. Para cada plano, crie um preço **mensal** e, se houver, um **anual**, em **BRL**.
   - Anote os IDs `price_…` e me envie. Eles não são segredos.
   - Eu cadastro esses IDs em `billing_prices` no banco da demo, com `livemode=false`. O app lê os preços dessa tabela, não das variáveis `STRIPE_PRICE_*`.
3. **Chave secreta:** vá em *Developers → API keys* e copie a **Secret key** (`sk_test_…`).
   - Prefira uma **Restricted key** (`rk_test_…`) com escrita em Customers, Checkout Sessions, Subscriptions e Billing Portal, e leitura em Prices, Products, Invoices e Events.
4. **Webhook:** vá em *Developers → Webhooks* (ou *Workbench → Webhooks*) e clique em **Add endpoint / destination**.
   - URL: `https://criaflow-demo.vercel.app/api/billing/webhook`.
   - Eventos, exatamente os que o código trata:
     - `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`;
     - `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`, `customer.subscription.trial_will_end`;
     - `invoice.paid`, `invoice.payment_succeeded`, `invoice.payment_failed`, `invoice.payment_action_required`.
   - Depois de criar, copie o **Signing secret** (`whsec_…`).
5. **Portal do cliente:** vá em *Settings → Billing → Customer portal*.
   - Ative a troca de plano entre os preços criados e o cancelamento ao fim do período.
   - Salve e copie o ID da configuração (`bpc_…`). Ele é opcional; sem ele, vale a configuração padrão.
6. **Vercel:** abra o projeto **criaflow-demo** e vá em *Settings → Environment Variables*, ambiente **Production** (é o único ambiente que a demo usa). Crie:

   | Variável | Valor | Marcar Sensitive |
   |---|---|---|
   | `STRIPE_SECRET_KEY` | `sk_test_…` ou `rk_test_…` | sim |
   | `STRIPE_WEBHOOK_SECRET` | `whsec_…` | sim |
   | `SUPABASE_SERVICE_ROLE_KEY` | chave **secreta da demo**: Supabase criaflow-demo → *Project Settings → API Keys → secret* (`sb_secret_…`) | sim |
   | `BILLING_RECONCILE_TOKEN` | texto aleatório com ≥ 32 caracteres, gerado por você (por exemplo `openssl rand -hex 32`) | sim |
   | `STRIPE_PORTAL_CONFIGURATION` | `bpc_…` (opcional) | não |

   - **Nunca** use aqui a chave secreta do Supabase de **produção**.
   - Sem `SUPABASE_SERVICE_ROLE_KEY`, a cobrança fica desligada; é o comportamento atual (403/503).
7. Me avise. Eu faço o deploy da demo e executo:
   - checkout com o cartão de teste `4242 4242 4242 4242`;
   - recusa com `4000 0000 0000 0002`;
   - 3DS com `4000 0025 0000 3155`;
   - conferência do webhook (Stripe → *Events* e tabela `billing_events`), do portal, do cancelamento e do `reconcile`.

## D. Zernio de teste (decisão sua antes de configurar)

**Atenção.** Não encontrei na documentação da Zernio um modo sandbox. Uma conta conectada pela Zernio publica **de verdade** na rede social. Por isso, o teste seguro se limita a:

- **conectar** e **desconectar**;
- **ler métricas**;
- publicar **somente** em uma conta de teste sua, privada ou não listada. Por exemplo, um canal de YouTube com vídeo "Não listado".

A publicação só acontece com a sua autorização explícita, conforme a regra "não publicar em redes reais".

1. No painel da Zernio, crie uma **chave de API separada** para a homologação. Não reutilize a chave de produção, se houver.
   - Confira no plano da Zernio se há **limite ou cobrança por perfil**.
   - Isso pesa porque cada tentativa de conexão cria um perfil novo e o app não apaga perfis abandonados (achado da revisão do PR #35).
2. No Supabase, projeto **criaflow-demo**, vá em **Edge Functions → Secrets** e crie:
   - `ZERNIO_API_KEY` = a chave de homologação;
   - `APP_URL` = `https://criaflow-demo.vercel.app` (se ainda não existir).
3. Me avise **antes** do passo 4. Antes de a chave valer, eu faço três coisas na demo:
   1. desconecto as 3 contas "(fictícia)", com IDs Zernio inventados. Hoje estão pausadas, mas a sincronização de métricas também consulta contas pausadas;
   2. faço o deploy da Edge Function `zernio-connect`;
   3. confirmo que a migration 29 está aplicada na demo (já está, desde a V3.0).
4. No Vercel, projeto **criaflow-demo**, em *Environment Variables*, crie `ZERNIO_SELF_CONNECT` = `true`. Eu faço o deploy.
5. Teste guiado, com você na tela:
   - **Contas → Conectar → YouTube** (ou a rede escolhida);
   - você autoriza com a **conta de teste**;
   - o app volta para `/w/estudio-aurora/accounts?zernio=retorno`;
   - eu confiro: conta ativa; `zernio_platform_identity` preenchida; registro `account.connected` na auditoria; métricas sincronizadas em até 3 h.

## E. Supabase: itens que só você consegue ver

- **Plano e backups:**
  - a demo está no plano Free, que **não tem** backup diário gerenciado;
  - a produção deve ter backups diários. Confirme em *Database → Backups*, no projeto de **produção**, **só olhando**, sem restaurar nada.
- **Pausa por inatividade:** o plano Free pausa o projeto após 7 dias sem atividade. Se pausar, use *Resume project*.

---

## Ordem sugerida e tempo

| Ordem | Bloco | Depende de | Tempo estimado |
|---|---|---|---|
| 1 | A. URLs do Auth | nada | 5 min |
| 2 | C. Stripe Sandbox | nada | 30 min |
| 3 | B. SMTP | domínio verificado | 20 min, mais a propagação de DNS |
| 4 | D. Zernio | sua decisão sobre a conta de teste | 20 min, mais a sessão guiada |

## O que este checklist NÃO cobre (exige autorização separada)

- Qualquer mudança no projeto Vercel `reelsflow` ou no Supabase de produção. Isso inclui a correção do Preview: ver o relatório da Fase 9.1.
- Aplicar as migrations 19–35 em produção.
- Uso de `sk_live_` ou `BILLING_ALLOW_LIVE`.
