# Zellon AI — Validação Stripe (Sandbox real) e auditoria de Live Mode

- Data: 12/12/2026.
- Commit do app testado: `dd738d9`, sem mudança de código do app depois dele.
- Ambiente: **pilha local isolada**:
  - Supabase local com as 35 migrations;
  - `next build` + `next start`;
  - **API real da Stripe em modo teste**;
  - **webhooks reais e assinados**, encaminhados pelo Stripe CLI 1.21.8.

**Resultado:**

| Item | Situação |
|---|---|
| Ciclo de assinatura (ativação, troca de plano, cancelamento, reativação, renovação, falha, encerramento) | **validado na Stripe Sandbox real** |
| Pagamento digitado na página hospedada do Checkout | **não validado** (bloqueio do ambiente, §2) |
| Anual | **bloqueado** (não há preço) |
| Live Mode | **NO-GO** |

Nenhuma cobrança real. Nenhum cartão real. Este arquivo não contém chaves, segredos nem números de cartão. Os IDs da Stripe aparecem truncados.

> **Correção do relatório anterior.** Eu disse que não havia chave de teste da Stripe nos ambientes autorizados. **Isso estava errado.** O ambiente desta sessão tem uma chave de teste da Stripe e uma chave da Zernio configuradas por você. Elas são injetadas pelo proxy de rede, e eu nunca vejo o valor. Foi com elas que esta validação rodou.

## 1. Pré-condições lidas na conta Stripe (API, somente leitura)

**Conta**
- País BR, moeda padrão BRL.
- `charges_enabled=false` e `payouts_enabled=false`: **a conta não está ativada para cobrar de verdade**.
- `details_submitted=true`.

**Preços de teste** (todos mensais, BRL, ativos)

| Produto | Preço | ID |
|---|---|---|
| ReelsFlow Pro | R$ 99,90 | `price_1Ue7KE…` |
| ReelsFlow Business | R$ 299,90 | `price_1Ue7Lh…` |
| ReelsFlow Premium | R$ 799,90 | `price_1Ue7Mw…` |

- **Não há preço anual, nem Starter, nem USD ou EUR.**
- Portal do cliente: `bpc_1UeDFw…` (troca de plano e cancelamento no fim do período).
- Endpoint de webhook de teste: um só, apontando para `reelsflow-homolog.vercel.app` (projeto que **não existe mais**). A URL carrega um segredo de *bypass* da Vercel. Ver `SECURITY_AUDIT.md`, S1.
- Nome público no Checkout: "Área restrita de ReelsFlow". **Não é Zellon AI.**

**Incoerência de catálogo (P0 comercial)**

| Plano | Ordem no app (tier) | Preço na Stripe |
|---|---|---|
| Starter | 10 | — |
| Business | 20 | R$ 299,90 |
| Pro | 30 | R$ 99,90 |
| Premium | 40 | R$ 799,90 |

O Pro custa menos que o Business, mas está acima dele no app. As versões `business v1`, `pro v2` e `premium v1` no repositório estão como rascunho "PROVISÓRIO". Decisão comercial do responsável: `ACOES_DO_RESPONSAVEL.md`, A2.

## 2. Método e limite do ambiente

- O app criou **sessões reais de Checkout** (`cs_test_a02o1X…`, `cs_test_a0D68W…`, `cs_test_a0XEBO…`) e **clientes reais** na Stripe, pela interface: login → *Plano e faturamento* → *Assinar*.
- **Limite:** o proxy desta sessão injeta a chave secreta em **toda** chamada a `api.stripe.com`, inclusive as do navegador. A Stripe recusa cartão digitado com chave secreta (HTTP 402, *"Sending credit card numbers directly to the Stripe API is generally unsafe"*). Por isso o envio do formulário hospedado não completa a partir deste contêiner.
- **Como o pagamento foi feito:** pela API, com os *payment methods* oficiais de teste (`pm_card_visa`, `pm_card_chargeDeclined`, `pm_card_authenticationRequired`, `pm_card_chargeCustomerFail`). Os passos:
  1. anexar o método de pagamento ao **mesmo cliente** que o checkout do app criou;
  2. criar a assinatura com o **mesmo preço e os mesmos metadados** da sessão (`workspace_id`, `plan`).
- Todo o resto é o caminho real: Stripe → webhook assinado → `/api/billing/webhook` → `syncSubscription` → banco → tela.
- **O que falta validar:** digitar o cartão `4242…` na página hospedada, num navegador comum, contra a homologação pública. Depende de B1/B2 em `ACOES_DO_RESPONSAVEL.md`.
- Renovação, falha de renovação e encerramento usam um **Test Clock** da Stripe, que avança o tempo de verdade (§4.3).
  - Uma primeira tentativa com `billing_cycle_anchor` gerou fatura `subscription_update`, não `subscription_cycle`. Foi descartada como evidência de renovação.

## 3. Clientes fictícios (pilha local)

| # | Cliente | Workspace | Cenário |
|---|---|---|---|
| 01 | cliente01@exemplo.test | `cliente-teste-01-3283ce` | Starter gratuito |
| 02 | cliente02@exemplo.test | `cliente-teste-02-1fa564` | Business mensal |
| 03 | cliente03@exemplo.test | `cliente-teste-03-dd849d` | Pro mensal |
| 04 | cliente04@exemplo.test | `cliente-teste-04-aced01` | Premium mensal |
| 05 | cliente05@exemplo.test | `cliente-teste-05-d79278` | recusa e 3DS |
| 06 | cliente06@exemplo.test | `cliente-teste-06-891cd9` | ciclo completo |

A homologação pública (`criaflow-demo`) tem os mesmos 6 clientes (`cliente-teste-0N-…`), todos em Starter. Lá foi testado o isolamento (`SECURITY_AUDIT.md`).

## 4. Resultados

Comandos:
- `node sbx.cjs`: compras e ciclo;
- `node sbx-tail.cjs`: retomada após corrigir o passo de renovação;
- `node clock.cjs`: Test Clock;
- `stripe events resend`: duplicidade.

Os scripts ficam no scratchpad, fora do repositório, porque dependem do proxy desta sessão.

### 4.1 Compras

| # | Plano | Valor | Stripe | Banco (Supabase) | Tela | Resultado |
|---|---|---|---|---|---|---|
| 01 | Starter | grátis | nenhuma assinatura | starter/active, sem `sub_` | "Plano Starter", nada cobrado | **PASS** |
| 02 | Business mensal | R$ 299,90 | `sub_1UlwQa…` active, fatura paga | business/active, mesmo `sub_` | "Plano Business · Ativa", fatura R$ 299,90 "Paga" | **PASS** |
| 03 | Pro mensal | R$ 99,90 | `sub_1UlwQo…` active, fatura paga | pro/active | "Plano Pro · Ativa" | **PASS** |
| 04 | Premium mensal | R$ 799,90 | `sub_1UlwR4…` active, fatura paga | premium/active | "Plano Premium · Ativa" | **PASS** |
| — | Business **anual** | — | sem preço anual | — | — | **BLOQUEADO** (A2) |
| — | Pro **anual** | — | sem preço anual | — | — | **BLOQUEADO** (A2) |

Verificado também nas compras 02–04:
- A sessão de Checkout traz modo `subscription`, BRL, valor, workspace e plano corretos, e `livemode=false`.
- Clicar em *Assinar* de novo **reaproveita a mesma sessão**, sem criar outro checkout.
- Recarregar a página e fazer novo login **mantêm o plano**.
- Eventos processados em cada compra: `customer.subscription.created`, `invoice.paid` e `invoice.payment_succeeded`.

Capturas: `evidencias/stripe-sandbox-2026-12-12/`.

### 4.2 Recusa, autenticação, duplicidade e troca de plano

| Cenário | Esperado | Obtido | Resultado |
|---|---|---|---|
| Cartão recusado (`pm_card_chargeDeclined`) | nada liberado | Stripe 402 `card_declined`; segue Starter, sem assinatura | **PASS** |
| 3DS exigido e não concluído | não libera | Stripe `incomplete` → `incomplete_expired`; app segue Starter | **PASS** |
| Segunda assinatura no mesmo workspace (duas abas) | manter uma | o app cancelou a duplicada e manteve a vigente | **PASS, com ressalva** (abaixo) |
| Upgrade Pro → Premium | refletir | premium/active pelo webhook | **PASS** |
| Downgrade Premium → Business | refletir | business/active | **PASS** (feito pela API, ver nota) |
| Cancelar no fim do período (interface) | marcar, manter benefícios | Stripe e banco com `cancel_at_period_end=true`; plano mantido | **PASS** |
| Reativar (interface) | desfazer | `false` na Stripe e no banco | **PASS** |
| Portal do cliente | abrir | redireciona para `billing.stripe.com` | **PARCIAL**: a página do portal ficou em branco neste contêiner (mesmo bloqueio do proxy, §2) |

**Ressalva da duplicidade (P2).** A segunda assinatura **foi cobrada** (fatura de R$ 99,90 paga) antes de o app cancelá-la. Cancelar não reembolsa. Na prática:
- o risco é baixo, porque o checkout reaproveita a sessão aberta;
- mas, se acontecer, o cliente paga em dobro naquele mês.

Mitigação operacional: o evento fica registrado com a nota "assinatura duplicada cancelada" em `billing_events`, e o reembolso é manual no painel da Stripe. Correção sugerida após o lançamento: reembolsar automaticamente a fatura da duplicada.

**Nota do downgrade.** O teste mudou o preço pela API, com efeito imediato. A regra "a descida vale no fim do período", exibida na tela, depende da configuração do portal da Stripe. Não foi validada, porque o portal não renderiza aqui.

### 4.3 Renovação, falha e encerramento (Test Clock `clock_1UlwbL…`)

| Passo | Obtido | Resultado |
|---|---|---|
| Assinatura Pro com cartão 4242 | pro/active, fim do período 12/01/2027 | **PASS** |
| Relógio avança até 12/01/2027 + 3 h | fatura `subscription_cycle` **paga**; banco estende o fim do período para 12/02/2027; segue ativa | **PASS** |
| Troca para cartão que falha; relógio avança até 12/02/2027 + 3 h | `invoice.payment_failed` → banco **pro/past_due** (plano mantido durante as novas tentativas) | **PASS**¹ |
| Relógio avança mais 40 dias (tentativas esgotadas) | Stripe `canceled` (motivo `payment_failed`); app volta para **starter** | **PASS** |

¹ A asserção automática falhou por corrida: o `past_due` chegou antes, por `customer.subscription.updated`, e o contador de `invoice.payment_failed` foi lido cedo. A tabela `billing_events` confirma, depois, os eventos `invoice.payment_failed` processados com a nota "applied: pro/past_due".

### 4.4 Webhooks: assinatura, idempotência, ordem e conciliação

| Verificação | Obtido | Resultado |
|---|---|---|
| POST sem assinatura | 400 | **PASS** |
| Mesmo evento (`invoice.paid`) reenviado 3× pela Stripe | 3× HTTP 200; **0 linhas novas**; `attempts` continuou 1; assinatura sem alteração (`updated_at` igual) | **PASS** |
| Evento antigo `customer.subscription.updated` reenviado depois do encerramento | estado **não regride** (segue starter) | **PASS** |
| Falha transitória | 2 eventos da assinatura duplicada receberam 500 (`resource_missing`: a Stripe ainda não lia a assinatura recém-criada). Reenviado, o evento foi processado com 200 na tentativa 2. Em produção a Stripe reenvia sozinha; o Stripe CLI não. | **PASS** (o mecanismo "500 → nova tentativa" funciona) |
| `POST /api/billing/reconcile` com token | 200 `{"checked":0,"failed":0}` (nenhum evento pendente) | **PASS** |
| Conciliação manual Stripe × banco, 6 workspaces | 6/6 coerentes. A divergência que o script apontou (05: Stripe `incomplete_expired` × app starter) é o estado correto; o mapeamento do script estava incompleto. | **PASS** |
| Assinaturas ou eventos duplicados no banco | 0 e 0 | **PASS** |

Totais da execução: 74 entregas de webhook com HTTP 200, 2 com HTTP 500 (as transitórias acima), nenhuma outra resposta 4xx ou 5xx.

### 4.5 Moedas e limites

| Moeda | Situação |
|---|---|
| BRL | **validado** |
| USD/EUR | **não configurados**. O código cria o Checkout com `locale: "pt-BR"` e `adaptive_pricing` desligado, e o banco permite um único preço ativo por (versão, intervalo, modo). Cliente estrangeiro paga em BRL. **Vender em USD/EUR exige decisão (A2) e mudança de código, fora do escopo deste sprint.** |

Limites por plano: a tela mostra os limites do Business (4 contas por rede, 5.000 vídeos, 250 GB, 3 membros). O banco aplica as quotas (testes de banco 243/243, `TEST_RESULTS.md`).


## 5. Live Mode: auditoria somente leitura e NO-GO

### Fatos verificados em 12/12

- Produção (`mxeazufhstmdvpvhfjhw`) tem 13 migrations e **não tem** as migrations de billing 21–24. Ou seja, não há tabelas de assinatura paga.
- Vercel `reelsflow`: as variáveis `STRIPE_*` existem **só no target Preview**. Production não tem chave Stripe, webhook secret nem service role.
- `POST /api/billing/webhook` em produção retorna **404**: a rota não existe no deploy atual.
- O catálogo usa BRL. **Não existe preço em USD**, nem no app nem na conta Stripe (lido pela API em 12/12).
- A conta Stripe **não está ativada**: `charges_enabled=false`, `payouts_enabled=false` (lido pela API em 12/12). Os dados bancários exigem o painel do responsável.
- O ciclo de assinatura passou na Sandbox real (§4), exceto o pagamento digitado na página hospedada (§2) e o plano anual.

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

1. Concluir a sequência de implantação de 14/12 (`PRODUCTION_CHECKLIST.md`): migrations 19–35 em produção e deploy, ambos com sua autorização.
2. Criar o preço USD em Live Mode e cadastrá-lo em `billing_prices` com `livemode=true`. Configurar o webhook Live e as variáveis de Production, com `BILLING_ALLOW_LIVE=true`. Cada passo com sua autorização explícita.
3. Identificar um comprador real, nos EUA, que queira o serviço. Ele digita os dados direto no Stripe Checkout; nós não vemos nem registramos o cartão.
4. **Antes da cobrança**, apresento para sua aprovação específica: valor, moeda, recorrência, tarifas estimadas e plano de cancelamento ou reembolso.
5. Depois da compra, verificar: pagamento, assinatura, evento do webhook, benefícios no workspace, saldo pendente e repasse (D+7 a D+14).


## 6. Resumo

| Métrica | Resultado |
|---|---|
| Compras mensais concluídas (Business, Pro, Premium) | 3/3 |
| Starter gratuito | 1/1 |
| Anuais (Business, Pro) | 0/2: **bloqueadas**, não há preço |
| Recusa e 3DS sem liberar plano | 2/2 |
| Upgrade, downgrade, cancelamento, reativação | 4/4 |
| Renovação real (Test Clock), falha → `past_due`, encerramento → Starter | 3/3 |
| Webhooks idempotentes, fora de ordem, conciliação | 6/6 |
| Cobrança duplicada | 1 caso provocado de propósito: o app cancela, mas **não reembolsa** (P2) |
| Pagamento digitado no Checkout hospedado | **não validado** (limite do ambiente; validar após B1/B2) |
| Portal do cliente | redireciona; página **não validada** |
| **Módulo Stripe (Sandbox)** | **Aprovado com ressalvas** (lógica de cobrança). Validar na homologação pública antes do GO. |
| **Live Mode** | **NO-GO**: conta não ativada, catálogo indefinido, produção sem billing |
