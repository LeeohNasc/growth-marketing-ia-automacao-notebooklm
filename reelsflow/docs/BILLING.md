# Cobrança — Stripe Checkout + Billing (modo de teste)

Status: **implementado e testado localmente (Postgres real + Stripe falsa).** Sem deploy, sem migration em
produção, sem cobrança real. Chaves `sk_live_` são recusadas (salvo `BILLING_ALLOW_LIVE=true`, que exige autorização).

Origem: porte da v1 (branch `claude/reelsflow-saas-platform-14055d`, migration 12 nunca aplicada, validada em
sandbox em 21/11 — 35/35) para o catálogo versionado da migration 21. A migration 12 antiga **não** deve ser aplicada.

## Fluxo
```
Plano e faturamento (owner/admin) → POST /api/billing/checkout {workspace, plan, interval}
  servidor: sessão + mesma origem + limite 10/min → billing_begin_checkout (banco):
     permissão owner/admin, preço VENDÁVEL resolvido no catálogo (versão ativa, preço ativo, modo teste/produção),
     assinatura vigente → "gerenciar"; checkout aberto do mesmo preço → reaproveita (recuperação);
     de outro preço → encerra e abre novo; criação concorrente → 55P03
  → confere o preço na Stripe (ativo, recorrente, valor, moeda, intervalo, modo) → cliente Stripe (idempotente)
  → Stripe Checkout hospedado
       ├─ cancelou → ?checkout=canceled (nada muda)
       └─ pagou → ?checkout=success → "Confirmando pagamento…" (só consulta /api/billing/status)
Stripe → POST /api/billing/webhook (assinatura no corpo bruto, tolerância 300 s)
  → idempotência (billing_events) → RELÊ a assinatura na Stripe → workspace pelo CLIENTE gravado no checkout
  → plano e VERSÃO derivados do preço NO BANCO → billing_apply_subscription
Agendador → POST /api/billing/reconcile (Bearer BILLING_RECONCILE_TOKEN): relê assinaturas sem sincronizar há 24 h
  ou com evento que falhou depois da última sincronização.
```

## Estados
| Stripe | CriaFlow |
|---|---|
| `active` | plano contratado |
| `trialing` | plano contratado; tela mostra "Período de teste até …" |
| `past_due` | mantém o plano (carência), `status=past_due`, aviso para atualizar o pagamento |
| `incomplete` | **nada liberado**; "Pagamento pendente — ainda não confirmado" |
| `unpaid` / `canceled` | volta ao Starter; nada é apagado; acima do limite só bloqueia novas criações |
| `incomplete_expired` | nada liberado; nunca rebaixa outro plano (manual/legado) |
| 2ª assinatura paga | mantém a vigente e cancela a nova (reembolso: decisão comercial pendente) |
| evento repetido | ignorado (`billing_events`) |
| fora de ordem / atrasado | estado sempre relido na Stripe; leitura mais antiga que a aplicada é descartada; evento antigo não reativa cancelada |
| falha temporária (Stripe/banco) | HTTP 500 → a Stripe reenvia; nota de diagnóstico sem segredos |
| modo diferente (`livemode`) | ignorado |

## Segurança
- Navegador escolhe só `{plano, intervalo}`; `workspace_id` validado por RLS + `can_manage_billing` no banco;
  `price_id`, cliente e assinatura nunca vêm do navegador.
- Funções `billing_*` executáveis só por `service_role`; `billing_prices`, `billing_events`,
  `billing_checkout_sessions` sem acesso de cliente; o navegador não lê IDs da Stripe em `subscriptions`.
- Vínculo pelo cliente Stripe criado no servidor (nunca e-mail); metadados apontando outro workspace são recusados.
- Sem dados de cartão no banco ou nos logs.

## Configuração (somente servidor; nomes em `apps/web/.env.example`)
`STRIPE_SECRET_KEY` (teste), `STRIPE_WEBHOOK_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, opcionais
`STRIPE_PORTAL_CONFIGURATION`, `BILLING_RECONCILE_TOKEN`, `STRIPE_HTTP_CLIENT=fetch`.
Preços: linhas em `billing_prices` (service role) apontando a versão do plano; nenhuma foi cadastrada.
Webhook: `<SITE>/api/billing/webhook` com `checkout.session.completed|expired|async_payment_succeeded|async_payment_failed`,
`customer.subscription.created|updated|deleted|paused|resumed|trial_will_end`, `invoice.paid|payment_failed|payment_action_required`.

## Testes
| Suíte | Resultado |
|---|---|
| `supabase/tests/src/billing-stripe.test.ts` (Postgres real + Stripe falsa) | 28/28 |
| banco completo | 174/174 · worker 128 + 5 skipped |
| E2E (rotas sem configuração: CSRF, login, 503, 401, 404) | 75 passed, 3 skipped (só desktop) |

Cobertos: permissões (dono, admin, editor, leitor, outro workspace), plano inválido/não vendável/sem preço, preço
divergente na Stripe (valor, modo), falha da Stripe e nova tentativa, anual, duplo clique e concorrência, troca de
plano com checkout aberto, ativação só pelo webhook, pendente/expirado/cancelado, pagamento assíncrono, duplicata,
fora de ordem, renovação, falha de pagamento, carência, cancelamento, evento antigo não reativa, 500 + reenvio,
falha de banco, segunda assinatura, preço fora do catálogo, cliente desconhecido, metadados de outro workspace,
livemode, legado não rebaixado, assinatura do webhook (corpo alterado, segredo errado, ausente, reformatado, antiga),
reconciliação de evento perdido, mesmo evento entregue 5× ao mesmo tempo (processado uma vez), eventos diferentes simultâneos, período de teste, preço desativado depois da compra, cancelamento acima do limite.

**Não testado nesta rodada:** Stripe real (sandbox) — sem chave de teste neste ambiente. A v1 equivalente passou em
sandbox em 21/11; refazer com as rotas novas antes da homologação.

Rollback da 22: `docs/rollback/20261203000022_down.sql`.

## Gestão da assinatura (PR D/E)
| Ação | Como | Quem |
|---|---|---|
| Mudar de plano ou periodicidade | Portal da Stripe, fluxo `subscription_update` da assinatura vigente | owner/admin |
| Forma de pagamento, faturas | Portal da Stripe | owner/admin |
| Cancelar no fim do período / reativar | `POST /api/billing/subscription` → `cancel_at_period_end` na Stripe → relê e aplica | owner/admin |
| Últimas faturas | lista no servidor (`invoices.list` do cliente do workspace) com link hospedado | owner/admin |

IDs da Stripe vêm de `billing_manage_context` (migration 23), que confere owner/admin no banco.
Política de troca (configurada pelo `scripts/stripe-portal-setup.mjs`, **sujeita a aprovação**): subir cobra a diferença
proporcional na hora; descer ou encurtar a periodicidade fica para o fim do período; cancelamento no fim do período.
Depois de qualquer troca, o webhook relê a assinatura e aplica plano e versão; acima do novo limite nada é apagado
(`over_limit` na tela, com atalhos para Contas e Equipe).

### Evidências
- `billing-stripe.test.ts`: 33/33 (inclui portal, cancelar/reativar, permissões, Stripe fora, upgrade+downgrade
  pelo portal com contas acima do limite, faturas isoladas por workspace).
- Ponta a ponta local (`apps/web/test-homolog/billing`): 20/20 — escolha de plano, voltar do checkout, compra,
  "Confirmando pagamento…" até o webhook assinado chegar, plano ativo com renovação e limites, fatura, portal no
  fluxo de troca, cancelar e reativar, axe 0 violações (claro e escuro), 390 e 320 px sem rolagem lateral.
- **Não testado:** portal e checkout reais da Stripe (sem chave de teste neste ambiente); `stripe-portal-setup.mjs`
  não foi executado.


## Provedores (24/12/2026)
Mercado brasileiro: **Asaas** (Pix, boleto, cartão) — ver `ASAAS.md`. Stripe: mantida para assinantes existentes e para a
expansão internacional futura; **desligada para novas contratações brasileiras** (mig 55). O formulário Stripe só aparece
quando o mercado do catálogo usa Stripe.
