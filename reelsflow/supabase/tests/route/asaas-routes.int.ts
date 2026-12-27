// Asaas — integração das ROTAS reais do app (checkout, webhook, cancelamento, conciliação) com o banco local real e o
// cliente HTTP real do Asaas (asaasHttpGateway) falando com um Asaas SIMULADO (servidor HTTP local que imita a API v3).
// Não substitui o teste no Sandbox: prova o contrato HTTP, a autenticação e os códigos de resposta do app.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asUser, createUser, createWorkspaceAs, pool, uniqueEmail } from "../src/helpers";

const API_KEY = "$aact_hmlg_chave_ficticia_de_teste";
const WEBHOOK = "w".repeat(40);
const CRON = "c".repeat(48);
let currentUser: string | null = null;
let now = new Date("2027-01-10T13:00:00Z");

// ---------------------------------------------------------------- Asaas simulado (HTTP)
type Pay = { id: string; status: string; billingType: string; value: number; dueDate: string; invoiceUrl: string; subscription: string; customer: string; deleted?: boolean };
type Sub = { id: string; customer: string; status: string; value: number; cycle: string; billingType: string; nextDueDate: string; externalReference: string; deleted?: boolean };
let seq = 0;
const RUN = `rt${Date.now().toString(36)}`; // ids únicos por execução, como no Asaas real
const st = { customers: [] as Record<string, unknown>[], subs: new Map<string, Sub>(), pays: new Map<string, Pay[]>(), deleted: [] as string[], requests: [] as string[], rejectKey: false };
const fake = http.createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  const send = (code: number, obj: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  st.requests.push(`${req.method} ${req.url!.split("?")[0]}`);
  if (st.rejectKey || req.headers.access_token !== API_KEY) return send(401, { errors: [{ code: "invalid_access_token" }] });
  const u = new URL(req.url!, "http://x");
  const m = u.pathname.match(/^\/v3\/subscriptions\/([^/]+)(\/payments)?$/);
  if (req.method === "POST" && u.pathname === "/v3/customers") {
    const b = JSON.parse(body); const id = `cus_${RUN}x${++seq}`; st.customers.push({ id, ...b }); return send(200, { id });
  }
  if (req.method === "POST" && u.pathname === "/v3/subscriptions") {
    const b = JSON.parse(body); const id = `sub_${RUN}x${++seq}`;
    st.subs.set(id, { id, customer: b.customer, status: "ACTIVE", value: b.value, cycle: b.cycle, billingType: b.billingType, nextDueDate: b.nextDueDate, externalReference: b.externalReference });
    st.pays.set(id, [{ id: `pay_${++seq}`, status: "PENDING", billingType: b.billingType, value: b.value, dueDate: b.nextDueDate, invoiceUrl: `https://sandbox.asaas.com/i/${seq}`, subscription: id, customer: b.customer }]);
    return send(200, { id });
  }
  if (m && req.method === "GET" && !m[2]) return st.subs.has(m[1]!) ? send(200, st.subs.get(m[1]!)) : send(404, { errors: [{ code: "not_found" }] });
  if (m && req.method === "GET" && m[2]) return send(200, { data: st.pays.get(m[1]!) ?? [], hasMore: false });
  if (m && req.method === "DELETE") {
    st.deleted.push(m[1]!); const s = st.subs.get(m[1]!); if (s) s.deleted = true;
    st.pays.set(m[1]!, (st.pays.get(m[1]!) ?? []).map((p) => (["PENDING", "OVERDUE"].includes(p.status) ? { ...p, deleted: true } : p)));
    return send(200, { deleted: true, id: m[1] });
  }
  send(404, { errors: [{ code: "not_found" }] });
});
let base = "";

// ---------------------------------------------------------------- dependências do app
async function rpcAs(role: "service_role" | "authenticated", name: string, args: Record<string, unknown>) {
  const keys = Object.keys(args);
  const c = await pool.connect();
  try {
    await c.query("begin");
    if (role === "authenticated") await c.query("select set_config('request.jwt.claim.sub', $1, true)", [currentUser]);
    await c.query(`set local role ${role}`);
    const r = (await c.query(`select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as r`, keys.map((k) => args[k]))).rows[0]?.r ?? null;
    await c.query("commit");
    return r;
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}
vi.mock("@/lib/billing/asaas-server", async () => {
  const { asaasHttpGateway } = await import("@/lib/billing/asaas");
  return { asaasDeps: () => ({ asaas: asaasHttpGateway({ baseUrl: `${base}/v3`, apiKey: process.env.ASAAS_API_KEY!, fetchImpl: fetch }), rpc: (f: string, a: Record<string, unknown>) => rpcAs("service_role", f, a), livemode: false, now: () => now }) };
});
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: currentUser ? { id: currentUser, email: "cliente@exemplo.test" } : null } }) },
    from: (table: string) => {
      const f: [string, unknown][] = [];
      const b = {
        select: () => b,
        eq: (c: string, v: unknown) => (f.push([c, v]), b),
        maybeSingle: async () => {
          const rows = await asUser(currentUser, async (db) => (await db.query(`select id, slug from public.${table} where ${f.map(([c], i) => `${c} = $${i + 1}`).join(" and ")} limit 1`, f.map(([, v]) => v))).rows);
          return { data: rows[0] ?? null, error: null };
        },
      };
      return b;
    },
  }),
}));

let checkout: (r: Request) => Promise<Response>;
let webhook: (r: Request) => Promise<Response>;
let subscription: (r: Request) => Promise<Response>;
let reconcile: (r: Request) => Promise<Response>;
const ORIGIN = "https://criaflow-demo.vercel.app";
const form = (url: string, data: Record<string, string>) =>
  new Request(`${ORIGIN}${url}`, { method: "POST", headers: { origin: ORIGIN }, body: new URLSearchParams(data) }) as never;
const hook = (payload: unknown, token: string | null = WEBHOOK) =>
  new Request(`${ORIGIN}/api/billing/asaas/webhook`, { method: "POST", headers: token ? { "asaas-access-token": token } : {}, body: JSON.stringify(payload) }) as never;
let evt = 0;
const event = (s: Sub, type = "PAYMENT_RECEIVED") => ({ id: `evt_rt_${++evt}_${Date.now()}`, event: type, dateCreated: "2027-01-10 10:00:00", payment: { id: st.pays.get(s.id)![0]!.id, subscription: s.id, customer: s.customer } });
const row = async (ws: string) => (await pool.query("select plan, status, provider_status, cancel_at_period_end, current_period_end, asaas_subscription_id from public.subscriptions where workspace_id = $1", [ws])).rows[0];
const CPF = "529.982.247-25";
let monthPrice = "", yearPrice = "";

beforeAll(async () => {
  Object.assign(process.env, { ASAAS_API_KEY: API_KEY, ASAAS_WEBHOOK_TOKEN: WEBHOOK, CRON_SECRET: CRON, NEXT_PUBLIC_SITE_URL: ORIGIN, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x" });
  delete process.env.STRIPE_SECRET_KEY;
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  await pool.query("insert into public.billing_plans (code, name, tier, purchasable) values ('trasaas', 'Teste rotas Asaas', 42, true) on conflict do nothing");
  const v = (await pool.query("insert into public.billing_plan_versions (plan, version, limits) values ('trasaas', 1, '{\"seats\": 3}') on conflict (plan, version) do update set note = null returning id")).rows[0].id;
  await pool.query("select public.billing_activate_plan_version($1)", [v]);
  await pool.query("insert into public.billing_prices (plan_version_id, billing_interval, currency, unit_amount, provider, livemode, market) values ($1, 'month', 'brl', 9990, 'asaas', false, 'br'), ($1, 'year', 'brl', 89910, 'asaas', false, 'br') on conflict do nothing", [v]);
  const ids = (await pool.query("select id, billing_interval from public.billing_prices where plan_version_id = $1 and provider = 'asaas'", [v])).rows;
  monthPrice = ids.find((r) => r.billing_interval === "month").id; yearPrice = ids.find((r) => r.billing_interval === "year").id;
  checkout = (await import("@/app/api/billing/asaas/checkout/route")).POST as never;
  webhook = (await import("@/app/api/billing/asaas/webhook/route")).POST as never;
  subscription = (await import("@/app/api/billing/subscription/route")).POST as never;
  reconcile = (await import("@/app/api/billing/reconcile/route")).GET as never;
});
afterAll(async () => {
  await pool.query("update public.billing_prices set active = true where id = $1", [yearPrice]);
  fake.close();
  await pool.end();
});
beforeEach(() => { now = new Date("2027-01-10T13:00:00Z"); st.rejectKey = false; });

async function newClient(name: string) {
  const owner = await createUser({ email: uniqueEmail(name) });
  const ws = await createWorkspaceAs(owner, `Rotas ${name}`);
  currentUser = owner;
  return { owner, ws: ws.id, slug: ws.slug as string };
}
async function subscribe(ws: string, interval: "month" | "year", type: string) {
  const before = new Set(st.subs.keys());
  const r = await checkout(form("/api/billing/asaas/checkout", { workspace: ws, plan: "trasaas", interval, billing_type: type, name: "Cliente Teste", cpf_cnpj: CPF }));
  const s = [...st.subs.values()].find((x) => !before.has(x.id));
  return { r, s };
}

describe("rotas Asaas (HTTP real do app, Asaas simulado)", () => {
  it("mensal Pix: checkout redireciona ao link de pagamento; webhook autenticado ativa; repetição não duplica; sem token 401", async () => {
    const c = await newClient("pix");
    const { r, s } = await subscribe(c.ws, "month", "PIX");
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toMatch(/^https:\/\/sandbox\.asaas\.com\/i\//);
    expect(st.customers.at(-1)).toMatchObject({ cpfCnpj: "52998224725", externalReference: c.ws, email: "cliente@exemplo.test" });
    expect(s).toMatchObject({ value: 99.9, cycle: "MONTHLY", billingType: "PIX" });
    expect((await row(c.ws)).plan).not.toBe("trasaas"); // nada liberado antes do pagamento
    st.pays.get(s!.id)![0]!.status = "RECEIVED";
    const e = event(s!);
    expect((await webhook(hook(e, null))).status).toBe(401);
    expect((await webhook(hook(e, "x".repeat(40)))).status).toBe(401);
    const ok = await webhook(hook(e));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ outcome: "processed" });
    expect(await row(c.ws)).toMatchObject({ plan: "trasaas", provider_status: "active", asaas_subscription_id: s!.id });
    expect(await (await webhook(hook(e))).json()).toMatchObject({ outcome: "duplicate" });
    expect((await webhook(hook("não é json"))).status).toBe(200); // inválido: aceito e ignorado (não trava a fila do Asaas)
  });

  it("anual cartão R$ 899,10: ciclo anual e período de 1 ano; com o anual suspenso o checkout recusa sem chamar o Asaas", async () => {
    const c = await newClient("anual");
    const { r, s } = await subscribe(c.ws, "year", "CREDIT_CARD");
    expect(r.status).toBe(303);
    expect(s).toMatchObject({ value: 899.1, cycle: "YEARLY", billingType: "CREDIT_CARD" });
    st.pays.get(s!.id)![0]!.status = "CONFIRMED";
    await webhook(hook(event(s!, "PAYMENT_CONFIRMED")));
    const sub = await row(c.ws);
    expect(sub).toMatchObject({ plan: "trasaas", provider_status: "active" });
    expect(new Date(sub.current_period_end).getUTCFullYear()).toBe(2028);
    await pool.query("update public.billing_prices set active = false where id = $1", [yearPrice]);
    const c2 = await newClient("anual-off");
    const n = st.requests.length;
    const off = await subscribe(c2.ws, "year", "PIX");
    expect(off.r.headers.get("location")).toContain("billing_error=plan_unavailable");
    expect(off.s).toBeUndefined();
    expect(st.requests.slice(n).filter((x) => x.startsWith("POST"))).toEqual([]);
    expect((await subscribe(c2.ws, "month", "PIX")).s).toMatchObject({ value: 99.9 }); // mensal segue à venda
    await pool.query("update public.billing_prices set active = true where id = $1", [yearPrice]);
  });

  it("boleto: atraso mantém o plano na carência, após 7 dias volta ao Starter, pagamento regulariza (via webhook)", async () => {
    const c = await newClient("boleto");
    const { s } = await subscribe(c.ws, "month", "BOLETO");
    st.pays.get(s!.id)![0]!.status = "RECEIVED";
    await webhook(hook(event(s!)));
    st.pays.get(s!.id)!.push({ id: `pay_${++seq}`, status: "OVERDUE", billingType: "BOLETO", value: 99.9, dueDate: "2027-02-10", invoiceUrl: "https://sandbox.asaas.com/i/x", subscription: s!.id, customer: s!.customer });
    now = new Date("2027-02-13T12:00:00Z");
    await webhook(hook(event(s!, "PAYMENT_OVERDUE")));
    expect(await row(c.ws)).toMatchObject({ plan: "trasaas", provider_status: "past_due" });
    now = new Date("2027-02-19T12:00:00Z");
    await webhook(hook(event(s!, "PAYMENT_OVERDUE")));
    const down = await row(c.ws);
    expect(down.provider_status).toBe("unpaid");
    expect(down.plan).not.toBe("trasaas");
    st.pays.get(s!.id)!.at(-1)!.status = "RECEIVED";
    now = new Date("2027-02-20T12:00:00Z");
    await webhook(hook(event(s!)));
    expect(await row(c.ws)).toMatchObject({ plan: "trasaas", provider_status: "active" });
  });

  it("estorno rebaixa na hora; cancelamento pela rota apaga a assinatura no Asaas e mantém o acesso até o fim do período", async () => {
    const a = await newClient("estorno");
    const { s } = await subscribe(a.ws, "month", "PIX");
    st.pays.get(s!.id)![0]!.status = "RECEIVED";
    await webhook(hook(event(s!)));
    st.pays.get(s!.id)![0]!.status = "REFUNDED";
    await webhook(hook(event(s!, "PAYMENT_REFUNDED")));
    expect((await row(a.ws)).plan).not.toBe("trasaas");

    const c = await newClient("cancela");
    const x = (await subscribe(c.ws, "month", "CREDIT_CARD")).s!;
    st.pays.get(x.id)![0]!.status = "CONFIRMED";
    await webhook(hook(event(x, "PAYMENT_CONFIRMED")));
    now = new Date("2027-01-15T12:00:00Z");
    const r = await subscription(form("/api/billing/subscription", { workspace: c.ws, action: "cancel" }));
    expect(r.headers.get("location")).toContain("billing_notice=canceled");
    expect(st.deleted).toContain(x.id);
    expect(await row(c.ws)).toMatchObject({ plan: "trasaas", provider_status: "active", cancel_at_period_end: true });
  });

  it("falhas: CPF inválido, chave recusada pelo Asaas e outro workspace → mensagens claras, nada criado", async () => {
    const c = await newClient("falhas");
    const bad = await checkout(form("/api/billing/asaas/checkout", { workspace: c.ws, plan: "trasaas", interval: "month", billing_type: "PIX", name: "X", cpf_cnpj: "111.111.111-11" }));
    expect(bad.headers.get("location")).toContain("billing_error=invalid_document");
    st.rejectKey = true;
    const down = await subscribe(c.ws, "month", "PIX");
    expect(down.r.headers.get("location")).toContain("billing_error=unavailable");
    st.rejectKey = false;
    const other = await newClient("intruso");
    currentUser = other.owner;
    expect((await checkout(form("/api/billing/asaas/checkout", { workspace: c.ws, plan: "trasaas", interval: "month", billing_type: "PIX", name: "X", cpf_cnpj: CPF }))).status).toBe(404);
  });

  it("conciliação agendada (GET + CRON_SECRET) relê assinaturas antigas no Asaas e aplica o estado", async () => {
    const c = await newClient("concilia");
    const { s } = await subscribe(c.ws, "month", "PIX");
    st.pays.get(s!.id)![0]!.status = "RECEIVED";
    await webhook(hook(event(s!)));
    st.pays.get(s!.id)![0]!.status = "REFUNDED"; // mudou no Asaas e o webhook se perdeu
    await pool.query("update public.subscriptions set provider_synced_at = now() - interval '2 days' where workspace_id = $1", [c.ws]);
    const n = st.requests.length;
    const r = await reconcile(new Request(`${ORIGIN}/api/billing/reconcile`, { headers: { authorization: `Bearer ${CRON}` } }));
    expect([200, 207]).toContain(r.status);
    expect((await r.json()).asaas.checked).toBeGreaterThanOrEqual(1);
    expect(st.requests.slice(n)).toContain(`GET /v3/subscriptions/${s!.id}`);
    expect((await row(c.ws)).plan).not.toBe("trasaas");
  });
});
