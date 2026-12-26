# Asaas — cobrança do mercado brasileiro (fase 1: só Brasil)

Atualizado em 24/12/2026. Estado: **implementado e validado em local + Asaas Sandbox**. Ainda não está na homologação: falta
autorizar as migrations 54 e 55 e configurar as variáveis do Vercel. Produção: nada alterado.

## Decisão comercial
- Fase 1 vende **só no Brasil**, em BRL, pelo **Asaas** (Pix, boleto e cartão). Plano único Pro v3: R$ 99,90/mês (anual R$ 899,10 cadastrado e **suspenso** desde 26/12/2026: `scripts/billing/anual_suspender.sql`).
- **Stripe preservada e desligada para novas contratações brasileiras** (mig 55: `billing_markets.br.payment_provider = 'asaas'`;
  `app.billing_sellable_price` só vende onde o provedor do mercado é Stripe). Assinantes Stripe existentes continuam
  funcionando: portal, cancelamento, reativação, webhook e reconciliação inalterados. Nenhuma assinatura é removida.
- Expansão internacional futura: basta um mercado com `payment_provider = 'stripe'` e preços Stripe (lógica já testada).

## Fluxo
1. **Checkout** (`POST /api/billing/asaas/checkout`): usuário escolhe periodicidade + forma (Pix/cartão/boleto) e, na 1ª vez,
   informa nome e CPF/CNPJ (validado localmente; **enviado só ao Asaas, não gravado no Zellon**). O valor vem do catálogo no
   banco. O servidor cria o cliente (vínculo workspace ↔ cliente gravado no servidor), cria a assinatura no Asaas e
   redireciona à fatura do Asaas (`invoiceUrl`). Os dados do cartão são digitados na página do Asaas, nunca no Zellon.
2. **Webhook** (`POST /api/billing/asaas/webhook`): autenticado por `asaas-access-token` = `ASAAS_WEBHOOK_TOKEN` (≥ 32
   caracteres, comparação em tempo constante); idempotente por id do evento (`billing_events`, chave `asaas:<evt>`); o
   payload só avisa: o servidor **relê assinatura + cobranças na API** e aplica. Responde 200 depois de gravar.
3. **Ativação automática**: cobrança `RECEIVED/CONFIRMED/RECEIVED_IN_CASH` → plano ativo até o vencimento + ciclo (fim do dia,
   horário de Brasília). Valor/ciclo diferentes do catálogo → `value_mismatch`, nada liberado.
4. **Inadimplência**: renovação vencida → "em atraso" com o plano mantido por **7 dias** de carência; depois → Starter
   (nada apagado; só novas criações acima dos limites ficam bloqueadas). Pagar regulariza na hora. Estorno/chargeback da
   cobrança vigente → Starter na hora.
5. **Cancelamento**: remove a assinatura no Asaas (sem novas cobranças; pendentes somem; pagas ficam). Acesso até o fim do
   período pago; a reconciliação rebaixa depois. **Reativar** = nova assinatura com 1º vencimento no fim do período.
6. **Renovação**: o Asaas gera a cobrança seguinte sozinho (cartão: cobrança automática; Pix/boleto: fatura enviada ao cliente).
7. **Conciliação**: `POST /api/billing/reconcile` (agendador, Bearer `BILLING_RECONCILE_TOKEN`) relê Stripe e Asaas
   (assinaturas sem sincronizar há 24 h, em atraso, ou com fim de período vencido). **Histórico**: `public.billing_payments`
   (status, valor bruto e líquido, vencimento, pagamento, link https); RLS só owner/admin; exibido no painel.

## Banco (migration 55, `20270101000055_billing_asaas.sql`)
`billing_markets.payment_provider`; `billing_prices.provider` (preço Asaas sem `stripe_price_id`); colunas `asaas_*` em
`subscriptions`; `billing_checkout_sessions.provider/provider_ref/billing_type`; tabela `billing_payments`; funções
`billing_asaas_*`, `billing_payment_upsert`, `billing_workspace_for_asaas` (só `service_role`); gatilho que impede evento
Stripe tardio de sobrescrever assinatura Asaas vigente. **Nenhum preço é semeado** na migration: preços de Sandbox em
`scripts/billing/asaas_sandbox_prices.sql` (aplicar à parte, com autorização). Reversão: `docs/rollback/m55_homologacao.sql`
(recusa se houver assinatura Asaas vigente; guarda o histórico em `app.billing_payments_m55_backup`). Ida e volta testada:
esquema idêntico. Depende da mig 54.

## Configuração (servidor; nunca no repositório)
| Variável | Valor |
|---|---|
| `ASAAS_API_KEY` | chave **Sandbox** (`$aact_hmlg_…`). Chave de produção (`$aact_prod_…`) é recusada sem `ASAAS_ALLOW_LIVE=1`. |
| `ASAAS_WEBHOOK_TOKEN` | segredo aleatório ≥ 32 caracteres; o mesmo no cadastro do webhook no Asaas. |
| `BILLING_RECONCILE_TOKEN` | já existente. |

Webhook no Asaas (Sandbox → Integrações → Webhooks, ou `POST /v3/webhooks`): URL `https://<homologação>/api/billing/asaas/webhook`,
API v3, envio sequencial, token acima, eventos `PAYMENT_*` e `SUBSCRIPTION_*`. Criar só quando a homologação tiver a mig 55.

## Testes (24/12/2026)
- Banco + núcleo (Postgres real, Asaas falso): `supabase/tests/src/billing-asaas.test.ts`, 9 testes (CPF/CNPJ, ciclo, token,
  estados, Stripe desligada no BR, checkout/reuso/troca, só owner/admin, ativação, duplicado, valor adulterado, RLS do
  histórico, renovação, carência, inadimplência, regularização, cancelamento, reativação agendada, estorno, assinante
  Stripe preservado, gatilho, grants). Suíte completa: **373/373** banco, 43/43 rotas, worker 167 + 9 ignorados.
- **E2E local × Asaas Sandbox real: 23/23** (`docs/evidencias/homologacao/asaas-sandbox-e2e.cjs`): Pix mensal (QR Code,
  pagamento simulado `receiveInCash`, ativação, duplicado, token errado 401), cancelamento (assinatura removida no Asaas,
  acesso mantido), reativação com cartão (recusado com número de teste; aprovado com cartão fictício via
  `payWithCreditCard`), boleto anual com linha digitável, troca de forma sem duplicar, reconciliação.
- Limites honestos: o webhook foi **entregue pelo script** (o Sandbox não alcança `localhost`); entrega real pelo Asaas só
  na homologação. Cartão foi pago pela API, não digitado na página do Asaas (teste manual pendente). Atraso/carência
  real não dá para forçar no Sandbox sem esperar o vencimento: coberto nos testes com relógio controlado.

## Pix Automático
Existe na API (`pixAutomaticAuthorizationMode`), mas a conta Sandbox respondeu: "Sua conta não tem permissão para usar este
recurso". **Indisponível nesta conta**; depende de liberação pelo atendimento do Asaas. Taxa não publicada. Até lá: Pix com
fatura a cada ciclo (o cliente paga manualmente) ou cartão para renovação automática.

## Nota fiscal (NFS-e)
A API oferece emissão automática por assinatura (`/subscriptions/{id}/invoiceSettings`, emissão na confirmação do pagamento,
eventos `INVOICE_AUTHORIZED/ERROR`). Custo publicado: R$ 0,49 por nota ([nota-fiscal](https://www.asaas.com/nota-fiscal)).
**Bloqueio**: a conta Sandbox respondeu "Essa funcionalidade só está disponível para pessoa jurídica". Exige CNPJ, inscrição
municipal, certificado/credenciais da prefeitura e escolha do item de serviço (ex.: 1.03/1.05 da LC 116 para SaaS) —
**decisão do contador**. Não implementado; o código fica pronto para ligar `invoiceSettings` quando houver CNPJ.

## Taxas (padrão publicado, 24/12/2026; o contrato pode diferir)
| Forma | Taxa | Fonte |
|---|---|---|
| Pix (QR na fatura) | R$ 0,99 nos 3 primeiros meses; depois R$ 1,99 por fatura paga | [pix-asaas](https://www.asaas.com/pix-asaas) |
| Boleto | R$ 0,99 nos 3 primeiros meses; depois R$ 1,99 por boleto pago | [boleto-bancario](https://www.asaas.com/boleto-bancario) |
| Cartão | "a partir de 1,99% + R$ 0,49" nos 3 primeiros meses; valor regular **não exibido**; recebimento D+32 | [cobranca-cartao](https://www.asaas.com/cobranca-cartao) |
| Mensalidade | sem mensalidade nem adesão | mesmas páginas |

## Pendências para lançar
1. Autorizar mig 54 e mig 55 na homologação (+ preços de Sandbox).
2. Usuário cadastrar no Vercel (homologação) `ASAAS_API_KEY` (Sandbox) e `ASAAS_WEBHOOK_TOKEN`; depois criar o webhook.
3. Repetir o E2E na homologação com entrega real do webhook + 1 pagamento com cartão digitado na página do Asaas (manual).
4. Produção: conta Asaas PJ aprovada, chave `$aact_prod_`, `ASAAS_ALLOW_LIVE=1`, preços `livemode = true` — só com autorização.
5. Taxa regular do cartão: confirmar no painel/contrato. NFS-e: CNPJ + contador. Pix Automático: pedir liberação.


## 26/12/2026 — homologação
- Migs 54 e 55 **aplicadas** em `criaflow-demo` (51 registros) + preços Sandbox (R$ 99,90 / R$ 899,10, `livemode = false`).
  Backup `backup_m5455` (tabelas afetadas, 197 funções, 81 políticas, contagens de 67 tabelas). Dados preservados (só +3
  linhas de auditoria esperadas e +2 preços). Advisor: nada novo nas funções/tabela do Asaas.
- App `dpl_2Ek9YgzdjNz1T4vbN1bSsNiioLHY` publicado e promovido (rollback `dpl_Fbc7Lwz8q4fGMvfYxFYmqLCqEP6Z`).
  `ASAAS_WEBHOOK_TOKEN` cadastrado no Vercel (tipo sensível).
- Webhook publicado: sem token 401, token errado 401, token correto **503 "Cobrança não configurada"**.
- **Bloqueio**: o Vercel da homologação não tem `ASAAS_API_KEY` nem `SUPABASE_SERVICE_ROLE_KEY` (a cobrança — Stripe e
  Asaas — grava via service role). Sem elas não há webhook real, Pix/boleto/cartão, renovação, estorno ou conciliação
  na homologação. O webhook do Sandbox **não foi criado** (falharia e a fila do Asaas é interrompida após 15 falhas).
- Pro v3 continua **rascunho** na homologação: ativá-lo muda o plano vigente dos assinantes Pro — decisão à parte.

- 26/12 (rodada 2): chaves ainda **ausentes** no Vercel (`ASAAS_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) — teste com webhook
  real não executado. Nada foi simulado no lugar dele.
- App atual da homologação: `dpl_DficjuLCBnrkTCoEyrjzN2CauXTk` (rollback `dpl_2Ek9YgzdjNz1T4vbN1bSsNiioLHY`).
- 26/12 (rodada 3): app `dpl_Fev45Haa7qvszkVsxDDLttPGA6Pn`; chaves continuam ausentes; testes reais não executados.
