import assert from "node:assert/strict";
import { test } from "node:test";
import { verifySandbox } from "./stripe-sandbox-evidence.mjs";

const evidence = {
  prices: [{ id: "price_test", amount: 1000, interval: "month" }],
  events: [{ id: "evt_test", type: "checkout.session.completed", objectId: "cs_test_sample" }],
};
const price = { id: "price_test", livemode: false, active: true, currency: "brl", type: "recurring",
  unit_amount: 1000, recurring: { interval: "month", interval_count: 1 } };
const event = { id: "evt_test", livemode: false, type: "checkout.session.completed", data: { object: { id: "cs_test_sample" } } };
const response = body => Response.json(body);

test("valida preços e objetos em modo teste sem atestar entrega de webhook", async () => {
  const result = await verifySandbox({ key: "rk_test_fixture", evidence, fetchStripe: async (url, opts) => {
    assert.equal(opts.method, undefined); // GET
    assert.equal(opts.redirect, "error");
    assert.match(url, /^https:\/\/api\.stripe\.com\/v1\//);
    return response(url.includes("/prices/") ? price : event);
  } });
  assert.equal(result.verifiedEvents, 1);
  assert.ok(result.missingEventTypes.includes("invoice.payment_failed"));
  assert.equal(result.webhookDeliveryVerified, false);
  assert.equal(result.appEntitlementsVerified, false);
});

test("recusa chave live antes da rede e rejeita objeto live, valor e vínculo divergentes", async () => {
  const run = (fetchStripe, key = "rk_test_fixture") => verifySandbox({ evidence, fetchStripe, key });
  await assert.rejects(run(() => assert.fail("Nenhuma chamada esperada"), "rk_live_fixture"), /Sandbox/);
  await assert.rejects(run(async () => response({ ...price, livemode: true })), /fora do Sandbox/);
  await assert.rejects(run(async () => response({ ...price, unit_amount: 2000 })), /catálogo divergente/);
  await assert.rejects(run(async url => response(url.includes("/prices/") ? price : {
    ...event, data: { object: { id: "cs_test_other" } },
  })), /objeto esperado/);
});
