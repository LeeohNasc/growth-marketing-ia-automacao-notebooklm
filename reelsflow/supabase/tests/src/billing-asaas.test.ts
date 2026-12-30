import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addCycle,
  asaasWebhookTokenOk,
  cancelAsaas,
  deriveAsaasState,
  handleAsaasEvent,
  reconcileAsaas,
  startAsaasCheckout,
  abandonAsaasCheckouts,
  abandonDeadline,
  abandonDecision,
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

describe("Asaas — checkouts abandonados (D1)", () => {
  const S: AsaasSubscription = { id: "sub_d", customer: "cus_d", status: "ACTIVE", value: 99.9, cycle: "MONTHLY", billingType: "PIX" };
  const P = (status: string, dueDate: string, billingType = "PIX"): AsaasPayment => ({ id: `pay_${status}_${dueDate}`, status, billingType, value: 99.9, dueDate });

  it("prazo por forma de pagamento: PIX/cartão vencimento + 1 dia; boleto + 3 dias úteis + 1 dia", () => {
    // 2027-01-10 é domingo, fim do dia em Brasília = 2027-01-11T02:59:59.999Z
    expect(abandonDeadline("PIX", "2027-01-10").toISOString()).toBe("2027-01-12T02:59:59.999Z");
    expect(abandonDeadline("CREDIT_CARD", "2027-01-10").toISOString()).toBe("2027-01-12T02:59:59.999Z");
    // boleto vencendo na sexta 2027-01-15: seg 18, ter 19, qua 20 → +1 dia
    expect(abandonDeadline("BOLETO", "2027-01-15").toISOString()).toBe("2027-01-22T02:59:59.999Z");
  });

  it("decisão: só abandona assinatura ativa, nunca paga, com todas as cobranças em aberto e prazo vencido", () => {
    const due = "2027-01-10";
    expect(abandonDecision(S, [P("PENDING", due)], new Date("2027-01-11T12:00:00Z"))).toMatchObject({ action: "keep", reason: "within_window" });
    expect(abandonDecision(S, [P("PENDING", due)], new Date("2027-01-13T12:00:00Z"))).toMatchObject({ action: "abandon", firstDue: due });
    expect(abandonDecision(S, [P("OVERDUE", due), P("PENDING", "2027-02-10")], new Date("2027-02-01T12:00:00Z"))).toMatchObject({ action: "abandon", open: 2 });
    for (const st of ["RECEIVED", "CONFIRMED", "AWAITING_RISK_ANALYSIS", "REFUNDED", "CHARGEBACK_REQUESTED"])
      expect(abandonDecision(S, [P(st, due), P("PENDING", "2027-02-10")], new Date("2027-03-01T12:00:00Z"))).toMatchObject({ action: "keep", reason: "payment_activity" });
    expect(abandonDecision(S, [P("PENDING", "2027-01-15", "BOLETO")], new Date("2027-01-20T12:00:00Z"))).toMatchObject({ action: "keep", reason: "within_window" });
    expect(abandonDecision({ ...S, deleted: true }, [P("PENDING", due)], new Date("2027-03-01T12:00:00Z"))).toEqual({ action: "ended" });
    expect(abandonDecision({ ...S, status: "INACTIVE" }, [], new Date("2027-03-01T12:00:00Z"))).toEqual({ action: "ended" });
    expect(abandonDecision(S, [], new Date("2027-03-01T12:00:00Z"))).toMatchObject({ action: "keep", reason: "no_payments" });
  });

  const LATER = at("2027-01-20T12:00:00Z");
  async function abandoned(name: string, billingType: "PIX" | "BOLETO" | "CREDIT_CARD" = "PIX", fake = new FakeAsaas()) {
    const { owner, ws } = await setup(name);
    const deps = { asaas: fake, rpc, livemode: false, now: at("2027-01-10T13:00:00Z") };
    await startAsaasCheckout(deps, { userId: owner, workspaceId: ws, plan: "tasaas", interval: "month", billingType, name: "Cliente", cpfCnpj: CPF });
    const s = [...fake.subs.values()].at(-1)!;
    await handleAsaasEvent(deps, event(s.id, s.customer, "PAYMENT_CREATED")); // workspace passa a "incomplete"
    // checkout criado há 3 dias (o banco usa o relógio real para a idade mínima de 24 h)
    await pool.query("update public.billing_checkout_sessions set created_at = now() - interval '3 days' where provider_ref = $1", [s.id]);
    return { owner, ws, fake, s, deps };
  }
  const checkout = async (subId: string) => (await pool.query("select status, abandoned_at, abandon_claimed_at from public.billing_checkout_sessions where provider_ref = $1", [subId])).rows[0];
  const audits = async (ws: string) => (await pool.query("select action, entity_id, diff from public.audit_logs where workspace_id = $1 and action like 'billing.checkout_abandon%' order by created_at", [ws])).rows;

  it("abandono: remove no Asaas, expira o checkout, audita e permite contratar de novo sem duplicar", async () => {
    const { owner, ws, fake, s, deps } = await abandoned("abandono");
    const r = await abandonAsaasCheckouts({ ...deps, now: LATER }, { mode: "cancel" });
    expect(r).toMatchObject({ abandoned: 1, failed: 0, conflicts: 0 });
    expect(fake.deleted).toEqual([s.id]);
    expect(fake.pays.get(s.id)!.every((p) => p.deleted)).toBe(true); // cobranças futuras canceladas
    expect(await checkout(s.id)).toMatchObject({ status: "expired", abandon_claimed_at: null });
    expect((await checkout(s.id)).abandoned_at).not.toBeNull();
    expect(await sub(ws)).toMatchObject({ provider_status: "canceled", plan: expect.not.stringMatching(/^tasaas$/) });
    const a = await audits(ws);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ action: "billing.checkout_abandoned", entity_id: s.id, diff: expect.objectContaining({ result: "abandoned", billing_type: "PIX", first_due: "2027-01-10" }) });
    // segunda execução: nada a fazer (idempotente)
    expect(await abandonAsaasCheckouts({ ...deps, now: LATER }, { mode: "cancel" })).toMatchObject({ abandoned: 0 });
    expect(fake.deleted).toHaveLength(1);
    // nova contratação: mesmo cliente Asaas, uma única assinatura nova, pagamento libera o plano
    await startAsaasCheckout({ ...deps, now: LATER }, { userId: owner, workspaceId: ws, plan: "tasaas", interval: "month", billingType: "PIX", name: "", cpfCnpj: "" });
    expect(fake.customers).toHaveLength(1);
    const s2 = [...fake.subs.values()].at(-1)!;
    expect(s2.id).not.toBe(s.id);
    expect((await pool.query("select count(*)::int n from public.billing_checkout_sessions where workspace_id = $1 and status in ('creating','open')", [ws])).rows[0].n).toBe(1);
    fake.setPay(s2.id, fake.first(s2.id).id, { status: "RECEIVED", paymentDate: "2027-01-20" });
    await handleAsaasEvent({ ...deps, now: LATER }, event(s2.id, s2.customer));
    expect(await sub(ws)).toMatchObject({ plan: "tasaas", provider_status: "active", asaas_subscription_id: s2.id });
    // a assinatura antiga, abandonada, não é mais candidata e um evento tardio dela não derruba a nova
    await handleAsaasEvent({ ...deps, now: LATER }, event(s.id, s.customer, "SUBSCRIPTION_DELETED"));
    expect(await sub(ws)).toMatchObject({ plan: "tasaas", provider_status: "active", asaas_subscription_id: s2.id });
  });

  it("dentro do prazo (boleto em compensação) e simulação: nada é removido", async () => {
    const { fake, s, deps } = await abandoned("prazo", "BOLETO");
    // vencimento 2027-01-10 (domingo): seg 11, ter 12, qua 13 → prazo até o fim de 14/01
    expect(await abandonAsaasCheckouts({ ...deps, now: at("2027-01-14T12:00:00Z") }, { mode: "cancel" })).toMatchObject({ kept: 1, abandoned: 0 });
    expect(fake.deleted).toEqual([]);
    expect(await checkout(s.id)).toMatchObject({ status: "open", abandoned_at: null, abandon_claimed_at: null });
    expect(await abandonAsaasCheckouts({ ...deps, now: LATER }, { mode: "dry_run" })).toMatchObject({ wouldAbandon: 1, abandoned: 0 });
    expect(fake.deleted).toEqual([]);
    expect(await checkout(s.id)).toMatchObject({ status: "open", abandoned_at: null });
  });

  it("pagamento tardio antes da conciliação: preserva; com webhook já processado nem vira candidato", async () => {
    const { ws, fake, s, deps } = await abandoned("tardio");
    // pago no Asaas, webhook ainda não chegou: a releitura enxerga o pagamento e preserva
    fake.setPay(s.id, fake.first(s.id).id, { status: "RECEIVED", paymentDate: "2027-01-19" });
    expect(await abandonAsaasCheckouts({ ...deps, now: LATER }, { mode: "cancel" })).toMatchObject({ kept: 1, abandoned: 0 });
    expect(fake.deleted).toEqual([]);
    await handleAsaasEvent({ ...deps, now: LATER }, event(s.id, s.customer));
    expect(await sub(ws)).toMatchObject({ plan: "tasaas", provider_status: "active" });
    const cands = (await rpc("billing_asaas_abandon_candidates", { p_min_age: "24 hours", p_limit: 500 })) as { subscription_id: string }[];
    expect(cands.map((c) => c.subscription_id)).not.toContain(s.id);
    // renovação seguinte vencida (em atraso, na carência): continua intocada
    fake.addPay(s.id, { dueDate: "2027-02-10", status: "OVERDUE" });
    expect(await abandonAsaasCheckouts({ ...deps, now: at("2027-02-13T12:00:00Z") }, { mode: "cancel" })).toMatchObject({ abandoned: 0 });
    expect(fake.deleted).toEqual([]);
  });

  it("pagamento confirmado durante a remoção: registra conflito e mantém o período pago", async () => {
    class RacyAsaas extends FakeAsaas {
      override async deleteSubscription(id: string) {
        this.setPay(id, this.first(id).id, { status: "CONFIRMED", paymentDate: "2027-01-20" }); // pagou no mesmo instante
        await super.deleteSubscription(id);
      }
    }
    const { ws, s, deps } = await abandoned("conflito", "CREDIT_CARD", new RacyAsaas());
    const r = await abandonAsaasCheckouts({ ...deps, now: LATER }, { mode: "cancel" });
    expect(r).toMatchObject({ conflicts: 1, abandoned: 0 });
    expect(await sub(ws)).toMatchObject({ plan: "tasaas", provider_status: "active", cancel_at_period_end: true });
    expect(await audits(ws)).toEqual([expect.objectContaining({ action: "billing.checkout_abandon_conflict_paid", diff: expect.objectContaining({ payment_status: "CONFIRMED" }) })]);
    expect((await checkout(s.id)).abandoned_at).toBeNull();
  });

  it("concorrência: duas conciliações simultâneas removem uma vez só; já removida no Asaas = already_ended", async () => {
    const { fake, s, deps } = await abandoned("concorrencia");
    const [a, b] = await Promise.all([
      abandonAsaasCheckouts({ ...deps, now: LATER }, { mode: "cancel" }),
      abandonAsaasCheckouts({ ...deps, now: LATER }, { mode: "cancel" }),
    ]);
    expect(a.abandoned + b.abandoned).toBe(1);
    expect(fake.deleted).toEqual([s.id]);
    const o = await abandoned("jaremovida");
    o.fake.subs.get(o.s.id)!.deleted = true; // cliente/operador removeu no painel do Asaas
    expect(await abandonAsaasCheckouts({ ...o.deps, now: LATER }, { mode: "cancel" })).toMatchObject({ alreadyEnded: 1 });
    expect(o.fake.deleted).toEqual([]);
    expect(await audits(o.ws)).toEqual([expect.objectContaining({ diff: expect.objectContaining({ result: "already_ended" }) })]);
  });

  it("erro do Asaas libera a reserva para a próxima execução; conciliação integra o modo", async () => {
    class DownAsaas extends FakeAsaas {
      down = false;
      override async getSubscription(id: string) {
        if (this.down) throw new Error("asaas indisponível");
        return super.getSubscription(id);
      }
    }
    const fake = new DownAsaas();
    const { ws, s, deps } = await abandoned("erro", "PIX", fake);
    fake.down = true;
    // (outros testes deste arquivo deixam checkouts de outro Asaas falso: conta-se só o deste workspace)
    expect((await abandonAsaasCheckouts({ ...deps, now: LATER }, { mode: "cancel" })).failed).toBeGreaterThanOrEqual(1);
    expect(await checkout(s.id)).toMatchObject({ abandon_claimed_at: null, abandoned_at: null });
    expect((await audits(ws)).map((x) => x.action)).toContain("billing.checkout_abandon_error");
    fake.down = false;
    const r = await reconcileAsaas({ ...deps, now: LATER }, 500, { abandon: "cancel" });
    expect(r.abandon!.abandoned).toBeGreaterThanOrEqual(1);
    expect(fake.deleted).toEqual([s.id]);
    // sem o modo, a conciliação continua como antes (só sincroniza)
    expect((await reconcileAsaas({ ...deps, now: LATER }, 5)).abandon).toBeUndefined();
  });

  it("funções novas não são executáveis pelo navegador", async () => {
    const u = await createUser({ email: uniqueEmail("abn") });
    for (const q of ["select public.billing_asaas_abandon_candidates()", "select public.billing_asaas_abandon_claim(gen_random_uuid())", "select public.billing_asaas_abandon_finish(gen_random_uuid(), 'kept')"])
      await expectPgError(asUser(u, (db) => db.query(q)), DENIED);
  });
});

describe("Asaas — histórico de cobranças excluídas (D3)", () => {
  /** Como o Asaas real: a listagem da assinatura não devolve cobranças excluídas. */
  class RealisticAsaas extends FakeAsaas {
    override async listSubscriptionPayments(id: string) {
      return (await super.listSubscriptionPayments(id)).filter((p) => !p.deleted);
    }
  }
  const hist = async (ws: string) =>
    Object.fromEntries((await pool.query("select id, status from public.billing_payments where workspace_id = $1", [ws])).rows.map((r) => [r.id, r.status]));

  it("cancelar remove a cobrança futura também no histórico; paga e estornada ficam intactas", async () => {
    const { owner, ws } = await setup("d3");
    const fake = new RealisticAsaas();
    const deps = { asaas: fake, rpc, livemode: false, now: at("2027-01-10T13:00:00Z") };
    await startAsaasCheckout(deps, { userId: owner, workspaceId: ws, plan: "tasaas", interval: "month", billingType: "CREDIT_CARD", name: "C", cpfCnpj: CPF });
    const s = [...fake.subs.values()].at(-1)!;
    const first = fake.first(s.id).id;
    fake.setPay(s.id, first, { status: "CONFIRMED", paymentDate: "2027-01-10" });
    const next = fake.addPay(s.id, { dueDate: "2027-02-10", status: "PENDING" });
    await handleAsaasEvent(deps, event(s.id, s.customer, "PAYMENT_CONFIRMED"));
    expect(await hist(ws)).toEqual({ [first]: "CONFIRMED", [next]: "PENDING" });
    await cancelAsaas({ ...deps, now: at("2027-01-11T13:00:00Z") }, { workspaceId: ws, userId: owner });
    expect(await hist(ws)).toEqual({ [first]: "CONFIRMED", [next]: "DELETED" });
    expect(await sub(ws)).toMatchObject({ plan: "tasaas", cancel_at_period_end: true });
    // estorno depois: a paga vira REFUNDED, a excluída continua excluída
    fake.setPay(s.id, first, { status: "REFUNDED" });
    await handleAsaasEvent({ ...deps, now: at("2027-01-12T13:00:00Z") }, event(s.id, s.customer, "PAYMENT_REFUNDED"));
    expect(await hist(ws)).toEqual({ [first]: "REFUNDED", [next]: "DELETED" });
    // leitura antiga fora de ordem não reabre nada
    expect(await rpc("billing_payments_mark_missing", { p_subscription: s.id, p_present: [], p_observed_at: "2027-01-01T00:00:00Z" })).toBe(0);
  });

  it("função não executável pelo navegador", async () => {
    const u = await createUser({ email: uniqueEmail("d3n") });
    await expectPgError(asUser(u, (db) => db.query("select public.billing_payments_mark_missing('sub_x', '{}', now())")), DENIED);
  });
});

describe("Asaas — recontratação sem cobrança em dobro (D4)", () => {
  const activeSubs = (fake: FakeAsaas, customer: string) => [...fake.subs.values()].filter((s) => s.customer === customer && !s.deleted && s.status === "ACTIVE");
  async function paid(name: string) {
    const { owner, ws } = await setup(name);
    const fake = new FakeAsaas();
    const deps = { asaas: fake, rpc, livemode: false, now: at("2027-01-10T13:00:00Z") };
    const base = { userId: owner, workspaceId: ws, plan: "tasaas", interval: "month" as const, billingType: "CREDIT_CARD" as const, name: "C", cpfCnpj: CPF };
    await startAsaasCheckout(deps, base);
    const s = [...fake.subs.values()].at(-1)!;
    fake.setPay(s.id, fake.first(s.id).id, { status: "CONFIRMED", paymentDate: "2027-01-10" });
    await handleAsaasEvent(deps, event(s.id, s.customer, "PAYMENT_CONFIRMED"));
    expect(await sub(ws)).toMatchObject({ plan: "tasaas", provider_status: "active" });
    return { owner, ws, fake, s, deps, base };
  }

  it("estorno sem cancelar: a assinatura antiga é encerrada no Asaas antes da nova; pagamento libera o plano", async () => {
    const { ws, fake, s, deps, base } = await paid("d4estorno");
    fake.setPay(s.id, fake.first(s.id).id, { status: "REFUNDED" });
    await handleAsaasEvent({ ...deps, now: at("2027-01-11T13:00:00Z") }, event(s.id, s.customer, "PAYMENT_REFUNDED"));
    expect(await sub(ws)).toMatchObject({ plan: expect.not.stringMatching(/^tasaas$/), provider_status: "unpaid" });
    expect(activeSubs(fake, s.customer)).toHaveLength(1); // a antiga ainda ativa no Asaas (cobraria em fevereiro)
    await startAsaasCheckout({ ...deps, now: at("2027-01-12T13:00:00Z") }, base);
    expect(fake.deleted).toEqual([s.id]);
    const live = activeSubs(fake, s.customer);
    expect(live).toHaveLength(1);
    expect(live[0]!.id).not.toBe(s.id);
    expect(fake.customers).toHaveLength(1);
    fake.setPay(live[0]!.id, fake.first(live[0]!.id).id, { status: "CONFIRMED", paymentDate: "2027-01-12" });
    await handleAsaasEvent({ ...deps, now: at("2027-01-12T14:00:00Z") }, event(live[0]!.id, s.customer, "PAYMENT_CONFIRMED"));
    expect(await sub(ws)).toMatchObject({ plan: "tasaas", provider_status: "active", asaas_subscription_id: live[0]!.id });
  });

  it("inadimplente além da carência: recontratar remove a assinatura com a renovação vencida", async () => {
    const { ws, fake, s, deps, base } = await paid("d4inad");
    fake.addPay(s.id, { dueDate: "2027-02-10", status: "OVERDUE" });
    await handleAsaasEvent({ ...deps, now: at("2027-02-25T12:00:00Z") }, event(s.id, s.customer, "PAYMENT_OVERDUE"));
    expect(await sub(ws)).toMatchObject({ provider_status: "unpaid" });
    await startAsaasCheckout({ ...deps, now: at("2027-02-25T13:00:00Z") }, base);
    expect(fake.deleted).toEqual([s.id]);
    expect(activeSubs(fake, s.customer)).toHaveLength(1);
  });

  it("assinatura anterior já encerrada: não tenta remover de novo; assinatura paga e vigente não recontrata", async () => {
    const { owner, ws, fake, s, deps, base } = await paid("d4encerrada");
    await expect(startAsaasCheckout(deps, base)).resolves.toEqual({ kind: "manage", provider: "asaas" });
    await cancelAsaas(deps, { workspaceId: ws, userId: owner });
    expect(fake.deleted).toEqual([s.id]);
    await handleAsaasEvent({ ...deps, now: at("2027-02-15T12:00:00Z") }, event(s.id, s.customer, "SUBSCRIPTION_DELETED")); // período acabou → canceled
    expect(await sub(ws)).toMatchObject({ provider_status: "canceled" });
    await startAsaasCheckout({ ...deps, now: at("2027-02-15T13:00:00Z") }, base);
    expect(fake.deleted).toEqual([s.id]); // nenhuma remoção extra
    expect(activeSubs(fake, s.customer)).toHaveLength(1);
  });
});
