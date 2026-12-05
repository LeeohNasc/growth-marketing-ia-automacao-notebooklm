import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const allowedEvents = new Set([
  "checkout.session.completed",
  "checkout.session.expired",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
]);

export async function verifySandbox({ key, evidence, fetchStripe = fetch }) {
  if (!/^(sk|rk)_test_[A-Za-z0-9_]+$/.test(key ?? "")) throw new Error("Use uma chave Stripe de Sandbox.");
  if (!Array.isArray(evidence?.prices) || !evidence.prices.length ||
      !Array.isArray(evidence?.events) || evidence.prices.length + evidence.events.length > 50) {
    throw new Error("Informe preços e eventos válidos no manifesto (máximo de 50 registros).");
  }

  async function get(resource, id, pattern) {
    if (typeof id !== "string" || !pattern.test(id)) throw new Error("Identificador inválido no manifesto.");
    const response = await fetchStripe(`https://api.stripe.com/v1/${resource}/${id}`, {
      headers: { Authorization: `Bearer ${key}` },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`Stripe GET ${resource}: HTTP ${response.status}.`);
    const data = await response.json();
    if (data.id !== id || data.livemode !== false) throw new Error("Resposta fora do Sandbox ou objeto inesperado.");
    return data;
  }

  for (const [index, row] of evidence.prices.entries()) {
    if (!row || !Number.isSafeInteger(row.amount) || row.amount <= 0 || !["month", "year"].includes(row.interval)) {
      throw new Error(`Preço ${index + 1}: valor em centavos ou periodicidade inválidos.`);
    }
    const item = await get("prices", row.id, /^price_[A-Za-z0-9]+$/);
    if (!item.active || item.type !== "recurring" || item.currency !== "brl" ||
        item.unit_amount !== row.amount || item.recurring?.interval !== row.interval || item.recurring?.interval_count !== 1) {
      throw new Error(`Preço ${index + 1}: catálogo divergente.`);
    }
  }

  const seen = new Set();
  const confirmed = new Set();
  for (const row of evidence.events) {
    if (!row || !allowedEvents.has(row.type) || seen.has(row.id)) throw new Error("Evento não suportado ou repetido no manifesto.");
    const event = await get("events", row.id, /^evt_[A-Za-z0-9_]+$/);
    if (event.type !== row.type || typeof row.objectId !== "string" || event.data?.object?.id !== row.objectId) {
      throw new Error("Evento diverge do tipo ou objeto esperado.");
    }
    seen.add(row.id);
    confirmed.add(row.type);
  }
  return {
    mode: "sandbox",
    prices: evidence.prices.length,
    verifiedEvents: evidence.events.length,
    missingEventTypes: [...allowedEvents].filter(type => !confirmed.has(type)),
    webhookDeliveryVerified: false,
    appEntitlementsVerified: false,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error("Uso: node stripe-sandbox-evidence.mjs manifesto.json");
    const evidence = await readFile(process.argv[2], "utf8").then(JSON.parse).catch(() => {
      throw new Error("Manifesto ausente ou JSON inválido.");
    });
    const result = await verifySandbox({ key: process.env.STRIPE_SECRET_KEY, evidence });
    console.log(JSON.stringify(result));
  } catch (error) {
    // Não registre a resposta Stripe, a chave ou os identificadores recebidos.
    if (error instanceof TypeError || error instanceof SyntaxError || error.name === "TimeoutError") {
      console.error("Falha ao consultar a Stripe; confira conectividade e permissões.");
    } else {
      console.error(error.message);
    }
    process.exitCode = 1;
  }
}
