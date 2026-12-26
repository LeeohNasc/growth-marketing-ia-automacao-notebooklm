# Stripe (modo de teste) na homologação — configuração e validação

Atualizado em 23/12/2026. **Modo de teste apenas**: o app recusa chave `sk_live_` sem `BILLING_ALLOW_LIVE=true`, que não está definida.
Conta Stripe: BR, moeda padrão BRL, `livemode=false`. Capacidades `card_payments`, `boleto_payments` e `pix_payments` aparecem
como `inactive` (conta não ativada). O efeito em modo de teste será verificado no checkout.

## Feito (sem cobrança, sem segredo exposto)
| Item | Valor |
|---|---|
| Produto de teste | `prod_VrLm5z4tjTSTut` "Zellon Pro (homologação)" |
| BR mensal R$ 99,90 | `price_1Upd4gIfTef5AYG79oUzcvsV` (brl 9990, mercado `br`) |
| BR anual R$ 899,10 | `price_1Upd4gIfTef5AYG7Oneb4XlF` (brl 89910, `br`) |
| INTL mensal US$ 20 | `price_1Upd4hIfTef5AYG7Jvz7HqYe` (usd 2000, `intl`, mercado `planned`) |
| INTL anual US$ 180 | `price_1Upd4hIfTef5AYG7I2sRFcFy` (usd 18000, `intl`) |
| `billing_prices` (homologação) | 4 linhas `livemode=false` no `pro` v3 (**rascunho**: ainda não vendável) |
| Webhook | `we_1Upd4uIfTef5AYG77UEu1Rkm` → `https://criaflow-demo.vercel.app/api/billing/webhook`, 14 eventos |
| `STRIPE_WEBHOOK_SECRET` | gravado **criptografado** no Vercel `criaflow-demo` (produção da homologação) direto da API da Stripe, sem exibição |

Um webhook antigo de outro projeto (`reelsflow-homolog`) existe na conta. Não foi alterado.

## Falta (intervenção do proprietário)
- `STRIPE_SECRET_KEY` (a mesma chave **de teste**) no Vercel `criaflow-demo`, ambiente Production. A sessão não consegue
  ler a chave guardada no cofre (só o proxy a usa), por isso não pode copiá-la.
- Teste manual (1 pessoa, ~3 min): checkout com cartão 4242 4242 4242 4242 na homologação, confirmando o webhook real.
- Depois: ativar o `pro` v3 na homologação. Isso aposenta o `pro` v1 de forma irreversível, mas os assinantes atuais
  continuam presos à versão deles. Em seguida, redeploy e roteiro E2E.

## Validação em 23/12 — app local + Stripe real (modo de teste)
**Escopo honesto:** o app local (banco local com migrations 1–53 e `pro` v3 ativo só ali) chama a Stripe real em modo de
teste. A chave é injetada pelo proxy da sessão, sem exposição. A Stripe não alcança localhost, então os eventos **reais**
foram buscados na API e reenviados ao webhook local, assinados com um segredo local. **O pagamento pela página hospedada
não foi concluído**: as assinaturas foram criadas pela API no cliente que o app criou. Isso valida webhook, ativação e ciclo
de vida, mas **não** o clique final na página da Stripe.

| Caso | Como | Resultado |
|---|---|---|
| Abrir checkout mensal | botão da tela de cobrança do app | página da Stripe com R$ 99,90/mês, BRL, só cartão, sem conversão de moeda ✅ |
| Abrir checkout anual | botão do app | R$ 899,10/ano ("R$ 74,93/mês cobrado anualmente") ✅ |
| Pagar na página hospedada | navegador automatizado | ❌ não concluído: "Ocorreu um erro" antes de criar o pagamento. Provável proteção antirrobô da Stripe, **não contornada**. Precisa de teste manual |
| Ativação | assinatura criada pela API (cartão de teste) + eventos reais → webhook | `active`, `pro3`, mensal, `br` ✅ |
| Eventos duplicados | 10 reenvios | 0 eventos novos, assinatura inalterada ✅ |
| Cancelar ao fim do período / reativar | tela do app | Stripe e banco sincronizados ✅ |
| Portal do assinante | tela do app | sessão aberta em billing.stripe.com ✅ (nome exibido ainda "ReelsFlow") |
| Renovação | test clock +32 dias | fatura paga; período 23/01 → 23/02/2027 ✅ |
| Inadimplência | test clock + cartão que falha | `past_due` com limites mantidos; fatura paga → `active` ✅ |
| Cancelamento imediato | API | evento `deleted` → Starter, nada apagado ✅ |
| Boleto | API (CPF de teste) | voucher gerado; pendente não libera; liquidação simulada → `active` ✅ |
| Boleto no checkout do app | — | ⚠️ desligado nos métodos de pagamento da conta (decisão sua) |
| USD US$ 20 / US$ 180 | sessão direta pela API | usd 2000 / 18000 ✅; catálogo separa BRL/USD ✅; mercado `intl` segue `planned` |
| Cotas mensais | regra existente | zeram no dia 1 do mês (fuso do workspace), não no aniversário da assinatura |

## Roteiro original
Cartão `4242…` (mensal e anual), `4000 0000 0000 0341` (falha na renovação → inadimplência), test clock para renovação,
portal (cancelar ao fim do período e reativar), reenvio do mesmo evento (idempotência), boleto se a conta permitir, USD
via sessão de checkout direta (mercado `intl` continua `planned`).
