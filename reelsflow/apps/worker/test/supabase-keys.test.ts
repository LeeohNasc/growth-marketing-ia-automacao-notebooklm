import { describe, expect, it } from "vitest";
import { chooseServiceKey, isJwtKey, probeStorageKey, resolveKey } from "../../../supabase/functions/_shared/keys";

/** Resolução das chaves do Supabase nas Edge Functions (migração legadas → novas). Valores fictícios. */
const SECRET = "sb_secret_fakeDefaultKey0000000000";
const SECRET2 = "sb_secret_fakeWorkerKey00000000000";
const PUB = "sb_publishable_fakePublicKey00000000";
const LEGACY_SERVICE = "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.assinatura";
const LEGACY_ANON = "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.assinatura";
const env = (vars: Record<string, string>) => (n: string) => vars[n];

describe("resolveKey", () => {
  it("prefere a chave nova 'default' do JSON", () => {
    const r = resolveKey(env({ SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET }), SUPABASE_SERVICE_ROLE_KEY: LEGACY_SERVICE }), "secret");
    expect(r).toEqual({ key: SECRET, source: "secret_keys", name: "default" });
  });
  it("aceita chave nomeada (opção ou variável SUPABASE_SECRET_KEY_NAME)", () => {
    const vars = { SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET, worker: SECRET2 }) };
    expect(resolveKey(env(vars), "secret", { name: "worker" }).key).toBe(SECRET2);
    expect(resolveKey(env({ ...vars, SUPABASE_SECRET_KEY_NAME: "worker" }), "secret").key).toBe(SECRET2);
  });
  it("publicável: lê SUPABASE_PUBLISHABLE_KEYS e cai para SUPABASE_ANON_KEY", () => {
    expect(resolveKey(env({ SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: PUB }) }), "publishable")).toMatchObject({ key: PUB, source: "publishable_keys" });
    expect(resolveKey(env({ SUPABASE_ANON_KEY: LEGACY_ANON }), "publishable")).toMatchObject({ key: LEGACY_ANON, source: "legacy" });
  });
  it("sem a chave nova: usa a legada (transição sem queda)", () => {
    expect(resolveKey(env({ SUPABASE_SERVICE_ROLE_KEY: LEGACY_SERVICE }), "secret")).toMatchObject({ key: LEGACY_SERVICE, source: "legacy" });
  });
  it("JSON inválido, nome ausente, tipo errado ou prefixo errado → fallback para a legada", () => {
    for (const raw of ["{", "[]", "null", JSON.stringify({ outro: SECRET }), JSON.stringify({ default: 123 }), JSON.stringify({ default: PUB }), JSON.stringify({ default: "sb_secret_" })]) {
      expect(resolveKey(env({ SUPABASE_SECRET_KEYS: raw, SUPABASE_SERVICE_ROLE_KEY: LEGACY_SERVICE }), "secret").source).toBe("legacy");
    }
  });
  it("sem nenhuma chave: erro com nomes de variáveis, nunca valores", () => {
    expect(() => resolveKey(env({ SUPABASE_SECRET_KEYS: JSON.stringify({ outro: SECRET }) }), "secret")).toThrow(/SUPABASE_SECRET_KEYS\["default"\] or SUPABASE_SERVICE_ROLE_KEY/);
    try {
      resolveKey(env({ SUPABASE_SECRET_KEYS: JSON.stringify({ outro: SECRET }) }), "secret");
    } catch (e) {
      expect(String(e)).not.toContain(SECRET);
    }
  });
  it("fase final (allowLegacy: false): a legada deixa de ser aceita", () => {
    expect(() => resolveKey(env({ SUPABASE_SERVICE_ROLE_KEY: LEGACY_SERVICE }), "secret", { allowLegacy: false })).toThrow(/missing Supabase secret key/);
  });
  it("isJwtKey distingue legadas (JWT) de novas", () => {
    expect(isJwtKey(LEGACY_SERVICE)).toBe(true);
    expect(isJwtKey(SECRET)).toBe(false);
    expect(isJwtKey(PUB)).toBe(false);
  });
});

describe("falha de autorização (chave nova bem formada, recusada)", () => {
  const withNew = { SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET }) };
  it("resolveKey NÃO detecta 401/403: só cobre ausência ou formato inválido", () => {
    expect(resolveKey(env({ ...withNew, SUPABASE_SERVICE_ROLE_KEY: LEGACY_SERVICE }), "secret").source).toBe("secret_keys");
  });
  it("nova aceita → usa a nova", async () => {
    const r = await chooseServiceKey(env({ ...withNew, SUPABASE_SERVICE_ROLE_KEY: LEGACY_SERVICE }), async () => "ok");
    expect(r).toMatchObject({ key: SECRET, source: "secret_keys", status: "ok" });
  });
  it("nova recusada + legada presente → legada, status 'degraded' (alerta)", async () => {
    const r = await chooseServiceKey(env({ ...withNew, SUPABASE_SERVICE_ROLE_KEY: LEGACY_SERVICE }), async () => "unauthorized");
    expect(r).toMatchObject({ key: LEGACY_SERVICE, source: "legacy", status: "degraded" });
  });
  it("nova recusada sem legada → mantém a nova, status 'rejected' (alerta crítico)", async () => {
    expect(await chooseServiceKey(env(withNew), async () => "unauthorized")).toMatchObject({ key: SECRET, status: "rejected" });
  });
  it("erro de rede/5xx no teste → mantém a nova, 'unverified' (não alterna por instabilidade)", async () => {
    expect(await chooseServiceKey(env({ ...withNew, SUPABASE_SERVICE_ROLE_KEY: LEGACY_SERVICE }), async () => "error")).toMatchObject({ key: SECRET, status: "unverified" });
  });
  it("só legada configurada → nem testa ('legacy_only', comportamento atual da produção)", async () => {
    let probed = false;
    const r = await chooseServiceKey(env({ SUPABASE_SERVICE_ROLE_KEY: LEGACY_SERVICE }), async () => ((probed = true), "ok"));
    expect(r.status).toBe("legacy_only");
    expect(probed).toBe(false);
  });
  it("probeStorageKey: 401/403 → unauthorized; 200 → ok; 500/rede → error; cabeçalhos e URL corretos", async () => {
    const seen: Array<{ url: string; apikey: string | null }> = [];
    const f = (status: number | "throw", body: string | null = null) => (async (url: string, init?: RequestInit) => {
      seen.push({ url, apikey: new Headers(init?.headers).get("apikey") });
      if (status === "throw") throw new Error("rede");
      return new Response(body, { status });
    }) as unknown as typeof fetch;
    expect(await probeStorageKey("https://x.supabase.co/", SECRET, f(200))).toBe("ok");
    expect(await probeStorageKey("https://x.supabase.co", SECRET, f(401))).toBe("unauthorized");
    expect(await probeStorageKey("https://x.supabase.co", SECRET, f(403))).toBe("unauthorized");
    expect(await probeStorageKey("https://x.supabase.co", SECRET, f(500))).toBe("error");
    // formato real do Storage para chave recusada: HTTP 400 com statusCode 403 no corpo
    expect(await probeStorageKey("https://x.supabase.co", SECRET, f(400, '{"statusCode":"403","error":"Unauthorized","message":"Invalid Compact JWS"}'))).toBe("unauthorized");
    expect(await probeStorageKey("https://x.supabase.co", SECRET, f(400, '{"statusCode":"400","error":"Bad Request"}'))).toBe("error");
    expect(await probeStorageKey("https://x.supabase.co", SECRET, f("throw"))).toBe("error");
    expect(seen[0]).toEqual({ url: "https://x.supabase.co/storage/v1/bucket/media", apikey: SECRET });
  });
});
