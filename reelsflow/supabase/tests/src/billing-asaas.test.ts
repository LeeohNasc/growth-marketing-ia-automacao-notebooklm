import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addCycle,
  asaasWebhookTokenOk,
  cancelAsaas,
  deriveAsaasState,
  handleAsaasEvent,
  reconcileAsaas,
  startAsaasCheckout,
  validCpfCnpj,
  type AsaasGateway,
  type AsaasPayment,
  type AsaasSubscription,
  type Rpc,
} from "../../../apps/web/lib/billing/asaas";
import { DENIED, addMember, asUser, createUser, createWorkspaceAs, expectPgError, pool, uniqueEmail } from "./helpers";

/** Asaas: SQL real (mig 55) + núcleo do app com um Asaas FALSO em memória. O Sandbox real é testado à parte. */
afterAll(async () => {
  await pool.end();
});

const rpc: Rpc = async (fn, args) => {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role service_role");
    const keys = Object.keys(args);
    const { rows } = await client.query(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as r`, keys.map((k) => args[k]));
    await client.query("commit");
    return rows[0]?.r ?? null;
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
};

let seq = 0;
class FakeAsaas implements AsaasGateway {
  customers: { id: string; cpfCnpj: string; ref: string }[] = [];
  subs = new Map<string, AsaasSubscription>();
  pays = new Map<string, AsaasPayment[]>();
  deleted: string[] = [];
  async createCustomer(a: { name: string; cpfCnpj: string; externalReference: string }) {
    const id = `cus_${++seq}`;
    this.customers.push({ id, cpfCnpj: a.cpfCnpj, ref: a.externalReference });
    return id;
  }
  async createSubscription(a: { customer: string; billingType: string; valueCents: number; nextDueDate: string; cycle: string; externalReference: string }) {
    const id = `sub_${++seq}`;
    this.subs.set(id, { id, customer: a.customer, status: "ACTIVE", value: a.valueCents / 100, cycle: a.cycle, billingType: a.billingType, nextDueDate: a.nextDueDate, externalReference: a.externalReference });
    this.pays.set(id, [{ id: `pay_${++seq}`, status: "PENDING", billingType: a.billingType, value: a.valueCents / 100, dueDate: a.nextDueDate, invoiceUrl: `https://sandbox.asaas.com/i/${seq}`, subscription: id, customer: a.customer }]);
    return id;
  }
  async getSubscription(id: string) {
    const s = this.subs.get(id);
    if (!s) throw new Error("not found");
    return structuredClone(s);
  }
  async listSubscriptionPayments(id: string) {
    return structuredClone(this.pays.get(id) ?? []);
  }
  async deleteSubscription(id: string) {
    this.deleted.push(id);
    const s = this.subs.get(id);
    if (s) s.deleted = true;
    this.pays.set(id, (this.pays.get(id) ?? []).map((p) => (["PENDING", "OVERDUE"].includes(p.status) ? { ...p, deleted: true } : p)));
  }
  // utilidades do teste
  first(sub: string) {
    return this.pays.get(sub)![0]!;
  }
  setPay(sub: string, payId: string, patch: Partial<AsaasPayment>) {
    this.pays.set(sub, this.pays.get(sub)!.map((p) => (p.id === payId ? { ...p, ...patch } : p)));
  }
  addPay(sub: string, p: Partial<AsaasPayment> & { dueDate: string; status: string }) {
    const s = this.subs.get(sub)!;
    const pay = { id: `pay_${++seq}`, billingType: s.billingType, value: s.value, invoiceUrl: `https://sandbox.asaas.com/i/${seq}`, subscription: sub, customer: s.customer, ...p };
    this.pays.get(sub)!.push(pay as AsaasPayment);
    return pay.id;
  }
}

const CPF = "529.982.247-25"; // CPF fictício válido (dígitos verificadores corretos)
let evt = 0;
const event = (sub: string, customer: string, type = "PAYMENT_RECEIVED") => ({ id: `evt_${++evt}_${Date.now()}`, event: type, dateCreated: "2027-01-10 10:00:00", payment: { id: "pay_x", subscription: sub, customer } });
const at = (iso: string) => () => new Date(iso);

beforeAll(async () => {
  await pool.query("insert into public.billing_plans (code, name, tier, purchasable) values ('tasaas', 'Teste Asaas', 41, true) on conflict do nothing");
  const v = (await pool.query("insert into public.billing_plan_versions (plan, version, limits) values ('tasaas', 1, '{\"seats\": 7, \"storage_bytes\": 53687091200}') on conflict (plan, version) do update set note = null returning id")).rows[0].id;
  await pool.query("select public.billing_activate_plan_version($1)", [v]);
  await pool.query(
    "insert into public.billing_prices (plan_version_id, billing_interval, currency, unit_amount, provider, livemode, market) values ($1, 'month', 'brl', 9990, 'asaas', false, 'br'), ($1, 'year', 'brl', 89910, 'asaas', false, 'br') on conflict do nothing",
    [v],
  );
});

async function setup(name: string) {
  const owner = await createUser({ email: uniqueEmail(name) });
  const ws = await createWorkspaceAs(owner, `Asaas ${name}`);
  return { owner, ws: ws.id };
}
const sub = async (ws: string) => (await pool.query("select plan, status, provider, provider_status, cancel_at_period_end, current_period_end, asaas_subscription_id, limits from public.subscriptions where workspace_id = $1", [ws])).rows[0];
const planLimits = async (ws: string) => (await pool.query("select app.workspace_limits($1) l", [ws])).rows[0].l;

describe("Asaas — funções puras", () => {
  it("CPF/CNPJ, ciclo e token do webhook", () => {
    expect(validCpfCnpj(CPF)).toBe(true);
    expect(validCpfCnpj("111.111.111-11")).toBe(false);
    expect(validCpfCnpj("529.982.247-26")).toBe(false);
    expect(validCpfCnpj("11.222.333/0001-81")).toBe(true);
    expect(addCycle("2027-01-31", "MONTHLY")).toBe("2027-02-28");
    expect(addCycle("2027-03-15", "YEARLY")).toBe("2028-03-15");
    const secret = "s".repeat(40);
    expect(asaasWebhookTokenOk(secret, secret)).toBe(true);
    expect(asaasWebhookTokenOk("errado", secret)).toBe(false);
    expect(asaasWebhookTokenOk(null, secret)).toBe(false);
    expect(asaasWebhookTokenOk("curto", "curto")).toBe(false); // segredo < 32 nunca vale
  });
  it("estado: pendente, ativo, atraso na carência, inadimplente, estorno, cancelado", () => {
    const s: AsaasSubscription = { id: "sub_a", customer: "cus_a", status: "ACTIVE", value: 99.9, cycle: "MONTHLY", billingType: "PIX" };
    const p = (status: string, dueDate: string): AsaasPayment => ({ id: `pay_${status}_${dueDate}`, status, billingType: "PIX", value: 99.9, dueDate });
    expect(deriveAsaasState(s, [p("PENDING", "2027-01-10")], new Date("2027-01-10T12:00:00Z")).state).toBe("incomplete");
    const paid = [p("RECEIVED", "2027-01-10")];
    expect(deriveAsaasState(s, paid, new Date("2027-01-20T12:00:00Z"))).toMatchObject({ state: "active", periodEnd: "2027-02-11T02:59:59.999Z" });
    expect(deriveAsaasState(s, [...paid, p("OVERDUE", "2027-02-10")], new Date("2027-02-13T12:00:00Z")).state).toBe("past_due");
    expect(deriveAsaasState(s, [...paid, p("OVERDUE", "2027-02-10")], new Date("2027-02-20T12:00:00Z")).state).toBe("unpaid");
    expect(deriveAsaasState(s, [p("REFUNDED", "2027-01-10")], new Date("2027-01-12T12:00:00Z")).state).toBe("unpaid");
    expect(deriveAsaasState({ ...s, deleted: true }, paid, new Date("2027-01-20T12:00:00Z"))).toMatchObject({ state: "active", cancelAtPeriodEnd: true });
    expect(deriveAsaasState({ ...s, deleted: true }, paid, new Date("2027-02-12T12:00:00Z")).state).toBe("canceled");
  });
});

describe("Asaas — checkout, webhook, renovação, inadimplência, cancelamento", () => {
  it("Stripe fica desligada para novas contratações no mercado br; catálogo mostra os preços do Asaas", async () => {
    const { owner, ws } = await setup("stripeoff");
    await expectPgError(rpc("billing_begin_checkout", { p_workspace: ws, p_user: owner, p_plan: "tasaas", p_interval: "month", p_livemode: false }), ["22023"]);
    const cat = (await pool.query("select public.billing_catalog(false, 'br') c")).rows[0].c as { plan: string; provider: string; prices: Record<string, { amount: number; currency: string }> }[];
    const t = cat.find((p) => p.plan === "tasaas")!;
    expect(t.provider).toBe("asaas");
    expect(t.prices).toEqual({ month: { amount: 9990, currency: "brl" }, year: { amount: 89910, currency: "brl" } });
  });

  it("checkout: valida documento, cria cliente e assinatura, reaproveita e troca a forma sem duplicar; só owner/admin", async () => {
    const { owner, ws } = await setup("checkout");
    const fake = new FakeAsaas();
    const deps = { asaas: fake, rpc, livemode: false, now: at("2027-01-10T13:00:00Z") };
    const base = { userId: owner, workspaceId: ws, plan: "tasaas", interval: "month" as const, name: "Cliente Teste" };
    await expect(startAsaasCheckout(deps, { ...base, billingType: "PIX", cpfCnpj: "123" })).rejects.toMatchObject({ code: "invalid_document" });
    expect(fake.customers).toHaveLength(0);
    const r1 = await startAsaasCheckout(deps, { ...base, billingType: "PIX", cpfCnpj: CPF });
    expect(r1).toMatchObject({ kind: "redirect" });
    expect(fake.customers).toEqual([expect.objectContaining({ cpfCnpj: "52998224725", ref: ws })]);
    const s1 = [...fake.subs.values()][0]!;
    expect(s1).toMatchObject({ value: 99.9, cycle: "MONTHLY", billingType: "PIX", nextDueDate: "2027-01-10" });
    const r2 = await startAsaasCheckout(deps, { ...base, billingType: "PIX", cpfCnpj: "" });
    expect(r2).toEqual(r1); // mesmo link, sem nova assinatura
    expect(fake.subs.size).toBe(1);
    const r3 = await startAsaasCheckout(deps, { ...base, interval: "year", billingType: "BOLETO", cpfCnpj: "" });
    expect(fake.deleted).toEqual([s1.id]); // a aberta não paga foi removida
    expect(fake.customers).toHaveLength(1); // cliente reaproveitado
    expect([...fake.subs.values()].at(-1)).toMatchObject({ value: 899.1, cycle: "YEARLY", billingType: "BOLETO" });
    expect(r3).not.toEqual(r1);
    const viewer = await createUser({ email: uniqueEmail("asv") });
    await addMember(ws, viewer, "viewer");
    await expectPgError(startAsaasCheckout(deps, { ...base, userId: viewer, billingType: "PIX", cpfCnpj: CPF }), DENIED);
    expect((await sub(ws)).plan).not.toBe("tasaas"); // nada liberado sem pagamento
  });

  it("ativação só após pagamento relido; evento repetido não duplica; valor adulterado não libera; histórico com RLS", async () => {
    const { owner, ws } = await setup("ativa");
    const fake = new FakeAsaas();
    const deps = { asaas: fake, rpc, livemode: false, now: at("2027-01-10T13:00:00Z") };
    await startAsaasCheckout(deps, { userId: owner, workspaceId: ws, plan: "tasaas", interval: "month", billingType: "PIX", name: "Cliente", cpfCnpj: CPF });
    const s = [...fake.subs.values()][0]!;
    // webhook chega antes do pagamento (PAYMENT_CREATED): continua sem plano
    expect(await handleAsaasEvent(deps, event(s.id, s.customer, "PAYMENT_CREATED"))).toBe("processed");
    expect((await sub(ws)).provider_status).toBe("incomplete");
    fake.setPay(s.id, fake.first(s.id).id, { status: "RECEIVED", paymentDate: "2027-01-10" });
    const e = event(s.id, s.customer);
    expect(await handleAsaasEvent(deps, e)).toBe("processed");
    expect(await sub(ws)).toMatchObject({ plan: "tasaas", provider: "asaas", provider_status: "active", status: "active" });
    expect(await planLimits(ws)).toMatchObject({ seats: 7 });
    expect(await handleAsaasEvent(deps, e)).toBe("duplicate");
    expect((await pool.query("select count(*)::int n from public.billing_events where event_id = $1", [`asaas:${e.id}`])).rows[0].n).toBe(1);
    // histórico: dono vê, membro viewer não, outro workspace não
    const own = await asUser(owner, (db) => db.query("select status, value_cents::int as value_cents from public.billing_payments where workspace_id = $1", [ws]));
    expect(own.rows).toEqual([{ status: "RECEIVED", value_cents: 9990 }]);
    const viewer = await createUser({ email: uniqueEmail("ashv") });
    await addMember(ws, viewer, "viewer");
    expect((await asUser(viewer, (db) => db.query("select 1 from public.billing_payments where workspace_id = $1", [ws]))).rowCount).toBe(0);
    // assinatura com valor alterado fora do app: não concede
    const o2 = await setup("adulterado");
    await startAsaasCheckout({ ...deps }, { userId: o2.owner, workspaceId: o2.ws, plan: "tasaas", interval: "month", billingType: "PIX", name: "C", cpfCnpj: CPF });
    const s2 = [...fake.subs.values()].at(-1)!;
    fake.subs.set(s2.id, { ...s2, value: 1 });
    fake.setPay(s2.id, fake.first(s2.id).id, { status: "RECEIVED", value: 1 });
    await handleAsaasEvent(deps, event(s2.id, s2.customer));
    expect((await sub(o2.ws)).plan).not.toBe("tasaas");
    expect((await pool.query("select note from public.billing_events where workspace_id = $1 order by received_at desc limit 1", [o2.ws])).rows[0].note).toBe("value_mismatch");
    // evento de assinatura desconhecida: ignorado, nada muda
    expect(await handleAsaasEvent(deps, event("sub_desconhecida", "cus_x"))).toBe("ignored");
  });

  it("renovação, atraso com carência, inadimplência e volta ao Starter; pagamento regulariza", async () => {
    const { owner, ws } = await setup("renova");
    const fake = new FakeAsaas();
    const d0 = { asaas: fake, rpc, livemode: false, now: at("2027-01-10T13:00:00Z") };
    await startAsaasCheckout(d0, { userId: owner, workspaceId: ws, plan: "tasaas", interval: "month", billingType: "CREDIT_CARD", name: "C", cpfCnpj: CPF });
    const s = [...fake.subs.values()][0]!;
    fake.setPay(s.id, fake.first(s.id).id, { status: "CONFIRMED" });
    await handleAsaasEvent(d0, event(s.id, s.customer, "PAYMENT_CONFIRMED"));
    const p2 = fake.addPay(s.id, { dueDate: "2027-02-10", status: "OVERDUE" });
    await handleAsaasEvent({ ...d0, now: at("2027-02-13T12:00:00Z") }, event(s.id, s.customer, "PAYMENT_OVERDUE"));
    expect(await sub(ws)).toMatchObject({ plan: "tasaas", provider_status: "past_due", status: "past_due" }); // mantém o plano na carência
    await handleAsaasEvent({ ...d0, now: at("2027-02-19T12:00:00Z") }, event(s.id, s.customer, "PAYMENT_OVERDUE"));
    const after = await sub(ws);
    expect(after).toMatchObject({ provider_status: "unpaid" });
    expect(after.plan).not.toBe("tasaas"); // Starter; nada apagado
    fake.setPay(s.id, p2, { status: "RECEIVED" });
    await handleAsaasEvent({ ...d0, now: at("2027-02-20T12:00:00Z") }, event(s.id, s.customer));
    const back = await sub(ws);
    expect(back).toMatchObject({ plan: "tasaas", provider_status: "active" });
    expect(new Date(back.current_period_end).toISOString()).toBe("2027-03-11T02:59:59.999Z"); // renovado: 10/03 fim do dia (BRT)
  });

  it("cancelamento: sem novas cobranças, acesso até o fim do período, reconciliação rebaixa; estorno rebaixa na hora", async () => {
    const { owner, ws } = await setup("cancela");
    const fake = new FakeAsaas();
    const d0 = { asaas: fake, rpc, livemode: false, now: at("2027-01-10T13:00:00Z") };
    await startAsaasCheckout(d0, { userId: owner, workspaceId: ws, plan: "tasaas", interval: "month", billingType: "PIX", name: "C", cpfCnpj: CPF });
    const s = [...fake.subs.values()][0]!;
    fake.setPay(s.id, fake.first(s.id).id, { status: "RECEIVED" });
    await handleAsaasEvent(d0, event(s.id, s.customer));
    expect(await cancelAsaas({ ...d0, now: at("2027-01-15T12:00:00Z") }, { workspaceId: ws, userId: owner })).toBe("canceled");
    expect(fake.deleted).toContain(s.id);
    expect(await sub(ws)).toMatchObject({ plan: "tasaas", provider_status: "active", cancel_at_period_end: true });
    // reativação agendada: nova assinatura começa no fim do período; enquanto não paga, nada muda
    await startAsaasCheckout({ ...d0, now: at("2027-01-20T12:00:00Z") }, { userId: owner, workspaceId: ws, plan: "tasaas", interval: "month", billingType: "PIX", name: "", cpfCnpj: "" });
    const s2 = [...fake.subs.values()].at(-1)!;
    expect(s2.nextDueDate).toBe("2027-02-10");
    await handleAsaasEvent({ ...d0, now: at("2027-01-21T12:00:00Z") }, event(s2.id, s2.customer, "PAYMENT_CREATED"));
    expect(await sub(ws)).toMatchObject({ asaas_subscription_id: s.id, provider_status: "active" });
    // fim do período sem pagar a nova: reconciliação rebaixa a antiga
    await pool.query("update public.subscriptions set provider_synced_at = now() - interval '2 days' where workspace_id = $1", [ws]);
    const rec = await reconcileAsaas({ ...d0, now: at("2027-02-12T12:00:00Z") });
    expect(rec.failed).toBe(0);
    const ended = await sub(ws);
    expect(ended.provider_status).toBe("canceled");
    expect(ended.plan).not.toBe("tasaas");
    // paga a nova: volta ao plano com a nova assinatura
    fake.setPay(s2.id, fake.first(s2.id).id, { status: "RECEIVED" });
    await handleAsaasEvent({ ...d0, now: at("2027-02-12T13:00:00Z") }, event(s2.id, s2.customer));
    expect(await sub(ws)).toMatchObject({ plan: "tasaas", provider_status: "active", asaas_subscription_id: s2.id });
    // estorno da cobrança vigente: rebaixa na hora
    fake.setPay(s2.id, fake.first(s2.id).id, { status: "REFUNDED" });
    await handleAsaasEvent({ ...d0, now: at("2027-02-13T12:00:00Z") }, event(s2.id, s2.customer, "PAYMENT_REFUNDED"));
    expect(await sub(ws)).toMatchObject({ provider_status: "unpaid" });
  });

  it("assinante Stripe vigente não contrata Asaas em paralelo; evento Stripe tardio não derruba Asaas ativo", async () => {
    const { owner, ws } = await setup("stripevigente");
    await pool.query("update public.subscriptions set provider = 'stripe', stripe_customer_id = $2, stripe_subscription_id = $3, provider_status = 'active' where workspace_id = $1", [ws, `cus_s${Date.now()}`, `sub_s${Date.now()}`]);
    const r = await startAsaasCheckout({ asaas: new FakeAsaas(), rpc, livemode: false }, { userId: owner, workspaceId: ws, plan: "tasaas", interval: "month", billingType: "PIX", name: "C", cpfCnpj: CPF });
    expect(r).toEqual({ kind: "manage", provider: "stripe" });
    // Asaas ativo + atualização tardia da Stripe tentando trocar o provedor: bloqueada pelo gatilho
    await pool.query("update public.subscriptions set provider = 'asaas', provider_status = 'active', plan = 'tasaas' where workspace_id = $1", [ws]);
    await pool.query("update public.subscriptions set provider = 'stripe', provider_status = 'canceled', plan = 'starter' where workspace_id = $1", [ws]);
    expect(await sub(ws)).toMatchObject({ provider: "asaas", provider_status: "active", plan: "tasaas" });
  });

  it("funções de cobrança não são executáveis pelo navegador", async () => {
    const { owner, ws } = await setup("grants");
    await expectPgError(asUser(owner, (db) => db.query("select public.billing_asaas_apply($1, 'cus_x', 'sub_x', 'active', 9990, 'MONTHLY', 'PIX', now(), false, now())", [ws])), DENIED);
    await expectPgError(asUser(owner, (db) => db.query("select public.billing_payment_upsert('pay_x', $1, 'sub_x', 'PIX', 'RECEIVED', 1, 1, current_date, current_date, null, false, now())", [ws])), DENIED);
  });
});
