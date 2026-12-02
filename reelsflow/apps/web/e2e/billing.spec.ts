import { expect, test } from "@playwright/test";

/**
 * Rotas de cobrança no app compilado, sem backend nem Stripe configurados (como o E2E atual).
 * A lógica de checkout/webhook com banco real e Stripe falsa está em supabase/tests/src/billing-stripe.test.ts.
 */
test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "sem dependência de viewport"));

test("checkout: POST de outra origem é recusado (CSRF)", async ({ request }) => {
  const res = await request.post("/api/billing/checkout", {
    headers: { origin: "https://evil.example" },
    form: { workspace: "00000000-0000-0000-0000-000000000000", plan: "business", interval: "month" },
    maxRedirects: 0,
  });
  expect(res.status()).toBe(403);
});

test("checkout deslogado redireciona ao login", async ({ request, baseURL }) => {
  const res = await request.post("/api/billing/checkout", {
    headers: { origin: baseURL! },
    form: { workspace: "00000000-0000-0000-0000-000000000000", plan: "premium", interval: "month" },
    maxRedirects: 0,
  });
  expect(res.status()).toBe(303);
  expect(res.headers()["location"]).toMatch(/\/login$/);
});

test("webhook sem configuração responde 503; status exige login; reconciliação exige token", async ({ request }) => {
  const wh = await request.post("/api/billing/webhook", { data: "{}", headers: { "stripe-signature": "t=1,v1=x" } });
  expect(wh.status()).toBe(503);
  const st = await request.get("/api/billing/status?workspace=00000000-0000-0000-0000-000000000000");
  expect(st.status()).toBe(401);
  const bad = await request.get("/api/billing/status?workspace=nao-uuid");
  expect(bad.status()).toBe(404);
  const rc = await request.post("/api/billing/reconcile");
  expect(rc.status()).toBe(401);
  const rc2 = await request.post("/api/billing/reconcile", { headers: { authorization: "Bearer curto" } });
  expect(rc2.status()).toBe(401);
});

test("portal e cancelamento: outra origem recusada; ação inválida 400; deslogado vai ao login", async ({ request, baseURL }) => {
  for (const path of ["/api/billing/portal", "/api/billing/subscription"]) {
    const evil = await request.post(path, { headers: { origin: "https://evil.example" }, form: { workspace: "x", action: "cancel" }, maxRedirects: 0 });
    expect(evil.status()).toBe(403);
  }
  const bad = await request.post("/api/billing/subscription", { headers: { origin: baseURL! }, form: { workspace: "x", action: "apagar" }, maxRedirects: 0 });
  expect(bad.status()).toBe(400);
  const anon = await request.post("/api/billing/subscription", {
    headers: { origin: baseURL! },
    form: { workspace: "00000000-0000-0000-0000-000000000000", action: "cancel" },
    maxRedirects: 0,
  });
  expect(anon.status()).toBe(303);
  expect(anon.headers()["location"]).toMatch(/\/login$/);
});
