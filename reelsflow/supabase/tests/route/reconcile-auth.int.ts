// Conciliação automática: o agendador da Vercel (GET + CRON_SECRET) e a execução manual (POST + BILLING_RECONCILE_TOKEN)
// passam pela mesma autenticação; nada é executado sem um dos segredos (≥ 32 caracteres).
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const MANUAL = "m".repeat(40);
const CRON = "c".repeat(48);
let ok: (r: Request) => boolean;
let GET: (r: Request) => Promise<Response>;
const req = (auth?: string) => new Request("http://127.0.0.1/api/billing/reconcile", { headers: auth ? { authorization: auth } : {} });
beforeAll(async () => {
  process.env.BILLING_RECONCILE_TOKEN = MANUAL;
  process.env.CRON_SECRET = CRON;
  ok = (await import("@/lib/billing/server")).reconcileTokenOk;
  GET = (await import("@/app/api/billing/reconcile/route")).GET as never;
});
afterAll(() => {
  delete process.env.BILLING_RECONCILE_TOKEN;
  delete process.env.CRON_SECRET;
});

describe("autenticação da conciliação", () => {
  it("aceita o token manual e o segredo do agendador; recusa ausente, errado, prefixo e tamanho diferente", () => {
    expect(ok(req(`Bearer ${MANUAL}`))).toBe(true);
    expect(ok(req(`Bearer ${CRON}`))).toBe(true);
    for (const bad of [undefined, "Bearer ", `Bearer ${"x".repeat(40)}`, `Bearer ${MANUAL.slice(0, 39)}`, `Bearer ${CRON}x`]) expect(ok(req(bad))).toBe(false);
  });
  it("segredo curto (< 32) não vale, mesmo se igual", () => {
    process.env.CRON_SECRET = "curto";
    expect(ok(req("Bearer curto"))).toBe(false);
    process.env.CRON_SECRET = CRON;
  });
  it("GET do agendador sem segredo → 401; com segredo e sem cobrança configurada → 503 (não executa nada)", async () => {
    expect((await GET(req())).status).toBe(401);
    delete process.env.ASAAS_API_KEY;
    delete process.env.STRIPE_SECRET_KEY;
    expect((await GET(req(`Bearer ${CRON}`))).status).toBe(503);
  });
});
