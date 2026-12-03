// Stripe SIMULADA (HTTP local) para a homologação de cobrança. Implementa só o que o app usa; nada sai da máquina.
// Eventos de webhook são assinados com o segredo de TESTE local configurado no app (WHSEC). Nenhuma chave real.
const http = require("http");
const Stripe = require("stripe");
const PORT = Number(process.env.FAKE_PORT || 12111);
const APP = process.env.APP_URL || "http://127.0.0.1:3100";
const WHSEC = process.env.WHSEC;
const signer = new Stripe("sk_test_local_only");
const prices = JSON.parse(process.env.PRICES_JSON); // {price_id: {amount, interval}}
let seq = 0;
const id = (p) => `${p}_${Date.now().toString(36)}${++seq}`;
const db = { customers: {}, sessions: {}, subs: {}, invoices: [] };
const now = () => Math.floor(Date.now() / 1000);
const priceObj = (pid) => ({ id: pid, object: "price", active: true, currency: "brl", unit_amount: prices[pid].amount, type: "recurring", livemode: false, recurring: { interval: prices[pid].interval, interval_count: 1 } });
const subObj = (s) => ({ id: s.id, object: "subscription", status: s.status, customer: s.customer, metadata: s.metadata, cancel_at_period_end: s.cancel_at_period_end, trial_end: null, livemode: false,
  items: { object: "list", data: [{ id: s.id + "_it", current_period_end: s.period_end, price: priceObj(s.price) }] } });
function parse(body) { const o = {}; for (const [k, v] of new URLSearchParams(body)) o[k] = v; return o; }
async function send(type, object) {
  const payload = JSON.stringify({ id: id("evt"), object: "event", type, created: now(), livemode: false, data: { object } });
  const header = signer.webhooks.generateTestHeaderString({ payload, secret: WHSEC });
  const r = await fetch(APP + "/api/billing/webhook", { method: "POST", body: payload, headers: { "content-type": "application/json", "stripe-signature": header } });
  console.log("[fake] webhook", type, r.status);
}
const json = (res, code, o) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
http.createServer(async (req, res) => {
  let body = ""; for await (const c of req) body += c;
  const u = new URL(req.url, "http://x"); const p = u.pathname; const f = parse(body);
  console.log("[fake]", req.method, p);
  if (req.method === "GET" && p.startsWith("/v1/prices/")) { const pid = p.split("/")[3]; return prices[pid] ? json(res, 200, priceObj(pid)) : json(res, 404, { error: { message: "No such price", type: "invalid_request_error" } }); }
  if (req.method === "POST" && p === "/v1/customers") { const c = id("cus"); db.customers[c] = f; return json(res, 200, { id: c, object: "customer" }); }
  if (req.method === "POST" && p === "/v1/checkout/sessions") {
    const s = id("cs_test"); db.sessions[s] = { id: s, customer: f.customer, price: f["line_items[0][price]"], success: f.success_url, cancel: f.cancel_url, ws: f["metadata[workspace_id]"] };
    return json(res, 200, { id: s, object: "checkout.session", url: `http://127.0.0.1:${PORT}/pay/${s}`, expires_at: Number(f.expires_at) });
  }
  if (req.method === "POST" && /^\/v1\/checkout\/sessions\/[^/]+\/expire$/.test(p)) return json(res, 200, { id: p.split("/")[4], status: "expired" });
  if (req.method === "GET" && p.startsWith("/v1/subscriptions/")) { const s = db.subs[p.split("/")[3]]; return s ? json(res, 200, subObj(s)) : json(res, 404, { error: { message: "No such subscription", type: "invalid_request_error" } }); }
  if (req.method === "POST" && p.startsWith("/v1/subscriptions/")) {
    const s = db.subs[p.split("/")[3]]; if (!s) return json(res, 404, { error: { message: "no", type: "invalid_request_error" } });
    if ("cancel_at_period_end" in f) s.cancel_at_period_end = f.cancel_at_period_end === "true";
    json(res, 200, subObj(s)); return send("customer.subscription.updated", subObj(s));
  }
  if (req.method === "POST" && p === "/v1/billing_portal/sessions") return json(res, 200, { id: id("bps"), url: `http://127.0.0.1:${PORT}/portal?customer=${f.customer}&flow=${f["flow_data[type]"] || ""}&return=${encodeURIComponent(f.return_url)}` });
  if (req.method === "GET" && p === "/v1/invoices") return json(res, 200, { object: "list", has_more: false, data: db.invoices.filter((i) => i.customer === u.searchParams.get("customer")) });
  // Página hospedada simulada
  if (req.method === "GET" && p.startsWith("/pay/")) { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(`<!doctype html><html lang="pt-BR"><title>Checkout simulado</title><body><h1>Checkout simulado</h1><form method="post"><button name="r" value="pay">Pagar (teste)</button><button name="r" value="cancel">Voltar</button></form></body></html>`); }
  if (req.method === "POST" && p.startsWith("/pay/")) {
    const s = db.sessions[p.split("/")[2]];
    if (f.r === "cancel") { res.writeHead(303, { location: s.cancel }); res.end(); return send("checkout.session.expired", { id: s.id, object: "checkout.session" }); }
    const sid = id("sub"); db.subs[sid] = { id: sid, status: "active", customer: s.customer, metadata: { workspace_id: s.ws }, cancel_at_period_end: false, price: s.price, period_end: now() + 30 * 86400 };
    db.invoices.unshift({ id: id("in"), object: "invoice", customer: s.customer, number: "TESTE-" + seq, created: now(), status: "paid", total: prices[s.price].amount, currency: "brl", hosted_invoice_url: `http://127.0.0.1:${PORT}/invoice` });
    res.writeHead(303, { location: s.success }); res.end();
    setTimeout(() => send("checkout.session.completed", { id: s.id, object: "checkout.session", subscription: sid, customer: s.customer, payment_status: "paid" }), 1500);
    return;
  }
  json(res, 404, { error: { message: "not implemented: " + p, type: "invalid_request_error" } });
}).listen(PORT, "127.0.0.1", () => console.log("[fake] stripe on", PORT));
