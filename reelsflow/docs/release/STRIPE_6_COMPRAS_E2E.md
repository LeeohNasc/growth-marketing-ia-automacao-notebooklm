# Stripe — 6 compras de assinatura (Test Mode) e auditoria de Live Mode

Data: 12/12/2026 · Prazo: 14/12/2026 · Ambiente: homologação `criaflow-demo` (Supabase `oejdfucnvrsusdbjkfmm`)

**Resultado: 0/6 compras executadas, todas BLOQUEADAS por configuração ausente. Nenhuma cobrança real ou de teste foi feita. Stripe: NO-GO.**

Este arquivo não contém números de cartão, chaves, tokens nem segredos.

## 1. Pré-condições verificadas (12/12, somente leitura)

| Verificação | Resultado | Evidência |
|---|---|---|
| Stripe em Test Mode com chave de teste | **Não configurado** | O projeto Vercel `criaflow-demo` tem só estas variáveis: `AUTH_RATE_SECRET`, `ENABLE_SIMULATED_ACCOUNTS`, `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. Não há `STRIPE_*`. |
| App usa o Supabase de homologação | OK | `NEXT_PUBLIC_SUPABASE_URL` da demo aponta para `oejdfucnvrsusdbjkfmm`. O Preview do projeto de produção também foi isolado para a homologação (seção 13 do doc de release). |
| Webhook aponta para homologação | **Não configurado** | `POST /api/billing/webhook` sem assinatura retorna **503**, ou seja, o billing está desligado por falta de configuração. Não existe endpoint registrado na Stripe para a demo. |
| 6 clientes com workspaces independentes | OK | Ver seção 2. |
| Nenhuma compra alcança produção | OK | A produção não tem as migrations de billing (21–24) e `POST https://reelsflow-xi.vercel.app/api/billing/webhook` retorna **404**. |
| Nenhum cartão real | OK | Nenhum checkout foi aberto. |
| Conexão com Live Mode ou banco de produção | Nenhuma | O código recusa `sk_live_` sem `BILLING_ALLOW_LIVE=true`. |

**Execução financeira interrompida antes de começar.** O motivo é falta de configuração, e não risco de Live Mode.

## 2. Clientes fictícios criados na homologação

Senha aleatória única para os 6, guardada fora do repositório. Cada login foi validado via Auth, e a leitura com o token do próprio cliente (RLS) devolveu só o workspace e a assinatura dele.

| # | E-mail | Workspace | Plano atual | Isolamento (RLS) |
|---|---|---|---|---|
| 01 | cliente01@exemplo.test | cliente-teste-01-c0f086 | starter / active | vê 1 workspace e 1 assinatura |
| 02 | cliente02@exemplo.test | cliente-teste-02-498880 | starter / active | idem |
| 03 | cliente03@exemplo.test | cliente-teste-03-405e42 | starter / active | idem |
| 04 | cliente04@exemplo.test | cliente-teste-04-31d89b | starter / active | idem |
| 05 | cliente05@exemplo.test | cliente-teste-05-71bc2d | starter / active | idem |
| 06 | cliente06@exemplo.test | cliente-teste-06-cf394f | starter / active | idem |

## 3. Planos: o pedido não bate com a configuração real

| Plano pedido | Situação no catálogo (homologação) | Preço Stripe de teste conhecido |
|---|---|---|
| Starter (compras 01–02) | `starter v1` **ativo e gratuito** (plano de entrada) | **Nenhum.** Starter não tem cobrança. |
| Business (03–04) | `business v1` em **rascunho** (valores provisórios) | Produto "ReelsFlow Business", `price_1Ue7Lh…X7B` |
| Pro (05–06) | `pro v1` ativo (legado) e `pro v2` em **rascunho** | Produto "ReelsFlow Pro", `price_1Ue7KE…2Gm` |
| — | `premium v1` em **rascunho** | Produto "ReelsFlow Premium", `price_1Ue7Mw…d3N` |

- `billing_prices` está **vazio** na homologação.
- Os valores e a moeda desses preços **não foram verificados** nesta sessão, por falta de chave para consultar a Stripe. Por isso não estão registrados aqui.
- Conclusão: **Starter não é comprável.** Para 3 planos pagos × 2 compras, é preciso decidir entre:
  - (a) Business, Pro e Premium; ou
  - (b) criar um preço para Starter, o que muda a estratégia comercial.

## 4. Registro das 6 compras

| # | Plano | Cliente | Valor de teste | Checkout session | Payment | Subscription | Evento webhook | Stripe | Supabase | Benefícios | Resultado |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 01 | Starter | Cliente Teste 01 | — | — | — | — | — | — | starter/active (gratuito) | — | **BLOCKED** (plano gratuito, sem preço) |
| 02 | Starter | Cliente Teste 02 | — | — | — | — | — | — | starter/active (gratuito) | — | **BLOCKED** (idem) |
| 03 | Business | Cliente Teste 03 | — | — | — | — | — | — | starter/active | — | **BLOCKED** (sem chave Stripe, webhook ou service role; preço não cadastrado) |
| 04 | Business | Cliente Teste 04 | — | — | — | — | — | — | starter/active | — | **BLOCKED** (idem) |
| 05 | Pro | Cliente Teste 05 | — | — | — | — | — | — | starter/active | — | **BLOCKED** (idem) |
| 06 | Pro | Cliente Teste 06 | — | — | — | — | — | — | starter/active | — | **BLOCKED** (idem) |

### Evidência indireta já disponível (não substitui as 6 compras)

Um E2E local de 12/12 rodou com uma Stripe simulada (servidor falso, não a Stripe real) e Supabase local. Resultado: 22/22 após a correção do título da tela. O fluxo coberto:

- checkout criado e depois expirado (`checkout.session.expired`);
- novo checkout concluído (`checkout.session.completed`);
- `customer.subscription.updated` ×2;
- workspace mudou para business/active, e o outro workspace permaneceu starter.

Esse teste prova a lógica do app. Ele **não** prova a integração com a Stripe real.

## 5. O que configurar para desbloquear (responsável)

Tudo na Stripe em **modo de teste** e na Vercel do projeto `criaflow-demo`, ambiente Production da demo. Use o painel; não cole segredos no chat.

1. **Decidir os 3 planos pagos** (seção 3) e ativar as versões, saindo de rascunho, com `billing_activate_plan_version`, depois de aprovar os valores.
2. **Cadastrar os preços** de teste em `billing_prices` (`livemode=false`) com os `price_…` correspondentes. Posso fazer isso assim que a decisão 1 existir.
3. Vercel `criaflow-demo`:
   - `STRIPE_SECRET_KEY` (sk_test ou chave restrita de teste);
   - `STRIPE_WEBHOOK_SECRET`;
   - `STRIPE_PORTAL_CONFIGURATION`;
   - `SUPABASE_SERVICE_ROLE_KEY` **da homologação** (nunca a de produção);
   - `BILLING_RECONCILE_TOKEN` (valor aleatório).
4. Na Stripe (teste), criar um endpoint `https://criaflow-demo.vercel.app/api/billing/webhook` com os 14 eventos:
   - `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`;
   - `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`, `customer.subscription.trial_will_end`;
   - `invoice.paid`, `invoice.payment_succeeded`, `invoice.payment_failed`, `invoice.payment_action_required`.
5. Redeploy da demo. Depois disso, executo as 6 compras e a matriz da seção 6, e preencho a seção 4.

## 6. Matriz de testes adicionais (preparada, não executada)

| Cenário | Como (modo de teste) | Critério de aprovação |
|---|---|---|
| Pagamento recusado | Cartão de teste de recusa da Stripe | Nenhuma assinatura ativa; o plano não muda |
| Falha de 3DS | Cartão de teste 3DS com autenticação falha | `checkout.session.async_payment_failed` ou sessão expirada; plano inalterado |
| Webhook duplicado | Reenviar o mesmo evento pelo painel | 200, sem segunda linha em `billing_events` nem mudança de estado |
| Webhook atrasado ou fora de ordem | Reenviar `subscription.updated` antigo depois de um novo | Estado final segue o evento mais recente |
| Upgrade e downgrade | Portal do cliente | Plano e limites mudam só no workspace correto |
| Cancelamento | Portal, ao fim do período | `cancel_at_period_end`; benefícios mantidos até o fim do período |
| Renovação e falha de renovação | Test Clock: avançar 1 mês; cartão que falha depois de anexado | `invoice.paid` mantém ativo; `invoice.payment_failed` passa a `past_due` |
| Expiração | Test Clock depois do cancelamento | `customer.subscription.deleted` volta para starter |
| Reconciliação | `/api/billing/reconcile` com token | Stripe e Supabase iguais para os 6 workspaces |

## 7. Live Mode: auditoria somente leitura e NO-GO

### Fatos verificados em 12/12

- Produção (`mxeazufhstmdvpvhfjhw`) tem 13 migrations e **não tem** as migrations de billing 21–24. Ou seja, não há tabelas de assinatura paga.
- Vercel `reelsflow`: as variáveis `STRIPE_*` existem **só no target Preview**. Production não tem chave Stripe, webhook secret nem service role.
- `POST /api/billing/webhook` em produção retorna **404**: a rota não existe no deploy atual.
- O catálogo usa BRL. **Não existe preço em USD** cadastrado no app. Na conta Stripe, não verifiquei, porque não tenho acesso.
- Não verifiquei se a conta Stripe está ativada para receber pagamentos reais, nem os dados bancários. Isso exige acesso ao painel do responsável.
- As compras em Sandbox (seção 4) **não passaram**: 0/6.

**Conclusão: produção não está pronta. Nenhuma compra real deve ser preparada para execução antes de fechar os itens abaixo.**

### Regras da Stripe (fontes oficiais lidas em 12/12)

- Testes com cartão real: *"Don't use real card details. The Stripe Services Agreement prohibits testing in live mode using real payment method details."* (https://docs.stripe.com/testing).
  - Uma compra real precisa ser uma **transação comercial legítima**, de um comprador real que quer o serviço, e não um "teste".
- Compra pelo próprio titular (autofinanciamento): **não encontrei regra específica** nas páginas lidas (testing; SSA até a seção 10.3). A cláusula geral mais próxima é a SSA 1.2(a)(iii), sobre atividade "fraudulent, deceptive, exploitative, or harmful".
  - Isso é ausência de evidência, não permissão. Recomendação: **não** usar cartão do titular nem de parentes ou sócios para "validar".

### Custos estimados (preços públicos da Stripe Brasil; confirmar no painel antes)

Hipótese de exemplo: **US$ 10,00/mês**. O valor real ainda não foi definido.

| Componente | Fonte | Exemplo sobre US$ 10 |
|---|---|---|
| Cartão: 3,99% + R$ 0,39 | stripe.com/br/pricing | ≈ US$ 0,40 + R$ 0,39 |
| Cartão internacional: +2% (após conversão) | idem | ≈ US$ 0,20 |
| Billing (assinaturas): 0,7% do volume | idem | ≈ US$ 0,07 |
| Conversão de moeda | Adaptive Pricing cita "a partir de 2%", pago pelo cliente. Liquidação USD → BRL **não verificada** | a confirmar |
| **Total estimado** | | **≈ 6,7% + R$ 0,39, mais a conversão** |

### Repasse (payout)

- Fonte: https://docs.stripe.com/payouts.
- Primeiro repasse: *"typically … within 7–14 days"* depois do primeiro pagamento real.
- Brasil: *"Payouts are always automatic and daily."*

### Riscos

- **Recorrência:** a assinatura renova sozinha. É preciso cancelar ou reembolsar de forma planejada.
- **Contestação:** um comprador "de favor" pode contestar a cobrança. Uma disputa custa tarifa e reputação da conta.
- **Bloqueio de conta:** se a Stripe classificar a transação como teste em Live Mode, a conta pode ser revisada ou bloqueada (violação da SSA citada acima).
- **Tributário:** nota fiscal de serviço para tomador no exterior e câmbio. Validar com contador. Não verificado.

### Procedimento separado para uma compra real legítima (só depois do GO de Sandbox e produção)

1. Concluir a sequência de implantação de 14/12 (`IMPLANTACAO_14_DEZ.md`): migrations 19–35 em produção e deploy, ambos com sua autorização.
2. Criar o preço USD em Live Mode e cadastrá-lo em `billing_prices` com `livemode=true`. Configurar o webhook Live e as variáveis de Production, com `BILLING_ALLOW_LIVE=true`. Cada passo com sua autorização explícita.
3. Identificar um comprador real, nos EUA, que queira o serviço. Ele digita os dados direto no Stripe Checkout; nós não vemos nem registramos o cartão.
4. **Antes da cobrança**, apresento para sua aprovação específica: valor, moeda, recorrência, tarifas estimadas e plano de cancelamento ou reembolso.
5. Depois da compra, verificar: pagamento, assinatura, evento do webhook, benefícios no workspace, saldo pendente e repasse (D+7 a D+14).

## 8. Resumo

| Métrica | Resultado |
|---|---|
| Compras concluídas | 0/6 |
| Pagamentos aprovados | 0/6 |
| Assinaturas ativas (pagas) | 0/6 |
| Webhooks processados | 0/6 |
| Planos corretos | 0/6 (2 pedidos são de plano gratuito) |
| Cobranças duplicadas | 0 |
| Falhas corrigidas | 0 nesta rodada (o teste de título foi corrigido no sprint final) |
| Clientes e workspaces isolados | 6/6 |
| **Módulo Stripe** | **NO-GO** |
| **Live Mode** | **NO-GO**: produção sem billing |
