#!/usr/bin/env node
// Cria a configuração do Portal do Cliente da Stripe (MODO DE TESTE) para a Zellon AI.
// Uso: STRIPE_SECRET_KEY=sk_test_… node scripts/stripe-portal-setup.mjs prod_A:price_1,price_2 prod_B:price_3 …
//   (um argumento por produto, com os preços que o cliente pode escolher na troca de plano)
// Política: subir de plano cobra a diferença proporcional na hora; descer (valor menor) ou encurtar a
// periodicidade fica agendado para o fim do período; cancelamento no fim do período; cartão e faturas.
// Imprime o id bpc_… para STRIPE_PORTAL_CONFIGURATION. Recusa chave de produção.
import Stripe from "stripe";

const key = process.env.STRIPE_SECRET_KEY ?? "";
if (!/^(sk|rk)_test_/.test(key)) {
  console.error("Use uma chave de TESTE (sk_test_/rk_test_).");
  process.exit(1);
}
const products = process.argv.slice(2).map((a) => {
  const [product, prices] = a.split(":");
  return { product, prices: (prices ?? "").split(",").filter(Boolean) };
});
if (!products.length || products.some((p) => !p.product || !p.prices.length)) {
  console.error("Informe ao menos um prod_…:price_…[,price_…]");
  process.exit(1);
}
const stripe = new Stripe(key, process.env.STRIPE_HTTP_CLIENT === "fetch" ? { httpClient: Stripe.createFetchHttpClient() } : {});
const cfg = await stripe.billingPortal.configurations.create({
  business_profile: { headline: "Zellon AI — gerencie sua assinatura" },
  features: {
    customer_update: { enabled: false },
    invoice_history: { enabled: true },
    payment_method_update: { enabled: true },
    subscription_cancel: {
      enabled: true,
      mode: "at_period_end",
      cancellation_reason: { enabled: true, options: ["too_expensive", "missing_features", "switched_service", "unused", "other"] },
    },
    subscription_update: {
      enabled: true,
      default_allowed_updates: ["price"],
      proration_behavior: "create_prorations",
      products,
      schedule_at_period_end: { conditions: [{ type: "decreasing_item_amount" }, { type: "shortening_interval" }] },
    },
  },
});
console.log(`STRIPE_PORTAL_CONFIGURATION=${cfg.id}`);
