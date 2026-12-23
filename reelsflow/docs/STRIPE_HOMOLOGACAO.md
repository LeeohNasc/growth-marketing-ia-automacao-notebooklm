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
- Depois: ativar o `pro` v3 na homologação. Isso aposenta o `pro` v1 de forma irreversível, mas os assinantes atuais
  continuam presos à versão deles. Em seguida, redeploy e roteiro E2E.

## Roteiro E2E (a executar)
Cartão `4242…` (mensal e anual), `4000 0000 0000 0341` (falha na renovação → inadimplência), test clock para renovação,
portal (cancelar ao fim do período e reativar), reenvio do mesmo evento (idempotência), boleto se a conta permitir, USD
via sessão de checkout direta (mercado `intl` continua `planned`).
