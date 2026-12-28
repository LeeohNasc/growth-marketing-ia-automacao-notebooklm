import { beforeEach, describe, expect, it } from "vitest";
import { __resetZernioBudgets, ZernioApiError, ZernioClient } from "./client";

/** Limites oficiais (docs.zernio.com/guides/rate-limits): orçamento POR WORKSPACE, janela de 1 min, saldo nos cabeçalhos. */
let clock = 1_000_000_000_000;
const slept: number[] = [];
function client(responses: { status?: number; headers?: Record<string, string>; body?: unknown }[]) {
  let i = 0;
  const sent: string[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    sent.push(`${init?.method ?? "GET"} ${new URL(String(input)).pathname}`);
    const r = responses[Math.min(i++, responses.length - 1)]!;
    return new Response(JSON.stringify(r.body ?? { profiles: [] }), { status: r.status ?? 200, headers: r.headers });
  }) as unknown as typeof fetch;
  const c = new ZernioClient({
    apiKey: "sk_rate_test",
    baseUrl: "https://rate.test/api/v1",
    fetchImpl,
    rateLimit: { now: () => clock, sleep: async (ms) => void slept.push(ms) },
  });
  return { c, sent };
}
const hdr = (limit: number, remaining: number, resetInS: number) => ({
  "X-RateLimit-Limit": String(limit),
  "X-RateLimit-Remaining": String(remaining),
  "X-RateLimit-Reset": String(Math.floor(clock / 1000) + resetInS),
});

beforeEach(() => {
  __resetZernioBudgets();
  slept.length = 0;
  clock = 1_000_000_000_000;
});

describe("Zernio: controle automático do limite de requisições", () => {
  it("lê o saldo dos cabeçalhos (X-RateLimit-* da v1 e RateLimit-* da v2)", async () => {
    const { c } = client([{ headers: hdr(600, 420, 30) }]);
    await c.listProfiles();
    expect(c.rateBudget()).toMatchObject({ limit: 600, remaining: 420 });
    __resetZernioBudgets();
    const v2 = client([{ headers: { "RateLimit-Limit": "1200", "RateLimit-Remaining": "7", "RateLimit-Reset": String(Math.floor(clock / 1000) + 5) } }]);
    await v2.c.listProfiles();
    expect(v2.c.rateBudget()).toMatchObject({ limit: 1200, remaining: 7 });
  });

  it("saldo esgotado e janela longe: recusa a ESCRITA localmente com 429 (sem enviar nada à Zernio)", async () => {
    const { c, sent } = client([{ headers: hdr(60, 6, 40) }]);
    await c.listProfiles(); // saldo 6 ≤ reserva de 10% (6) → escritas param
    const err = await c.createPost({ mediaItems: [], platforms: [] }, "k1").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ZernioApiError);
    expect(err).toMatchObject({ status: 429, code: "rate_limited_local", retryAfterSeconds: 40 });
    expect(sent).toEqual(["GET /api/v1/profiles"]);
  });

  it("leituras usam a reserva: acompanhar posts já enviados continua mesmo com escritas paradas", async () => {
    const { c, sent } = client([{ headers: hdr(60, 6, 40) }, { headers: hdr(60, 5, 40) }]);
    await c.listProfiles();
    await c.listProfiles();
    expect(sent).toHaveLength(2);
  });

  it("janela quase liberando (≤ 3 s): espera em vez de recusar", async () => {
    const { c, sent } = client([{ headers: hdr(60, 0, 2) }]);
    await c.listProfiles();
    await c.listProfiles();
    expect(slept).toEqual([2000]);
    expect(sent).toHaveLength(2);
  });

  it("pedidos simultâneos do mesmo processo descontam o saldo antes da resposta (não estouram)", async () => {
    const { c } = client([{ headers: hdr(600, 62, 50) }, { headers: hdr(600, 61, 50) }, { headers: hdr(600, 60, 50) }]);
    await c.listProfiles(); // saldo 62, reserva 60
    const r = await Promise.allSettled([1, 2, 3, 4].map((i) => c.createPost({ mediaItems: [], platforms: [] }, `k${i}`)));
    const local = r.filter((x) => x.status === "rejected" && (x.reason as ZernioApiError).code === "rate_limited_local");
    expect(local.length).toBe(2); // só 2 cabiam acima da reserva
  });

  it("janela vencida: volta a enviar normalmente", async () => {
    const { c, sent } = client([{ headers: hdr(60, 0, 30) }, { headers: hdr(60, 59, 60) }]);
    await c.listProfiles();
    clock += 31_000;
    await c.createPost({ mediaItems: [], platforms: [] }, "k").catch(() => null);
    expect(sent).toHaveLength(2);
  });

  it("429 da Zernio no formato oficial aninhado: código, detalhes e espera vêm do corpo", async () => {
    const { c } = client([
      { status: 429, body: { error: { code: "rate_limited", type: "rate_limit_error", message: "Limit of 600 requests per minute reached.", details: { scope: "minute", limit: 600, retryAfterSeconds: 12 }, requestId: "req_9" } } },
    ]);
    const err = (await c.listProfiles().catch((e: unknown) => e)) as ZernioApiError;
    expect(err).toMatchObject({ status: 429, code: "rate_limited", type: "rate_limit_error", retryAfterSeconds: 12, requestId: "req_9" });
    expect(err.details).toMatchObject({ scope: "minute" });
  });

  it("sem cabeçalhos de limite: não interfere", async () => {
    const { c, sent } = client([{}, {}]);
    await c.listProfiles();
    await c.createPost({ mediaItems: [], platforms: [] }, "k").catch(() => null);
    expect(sent).toHaveLength(2);
    expect(c.rateBudget()).toBeNull();
  });
});
