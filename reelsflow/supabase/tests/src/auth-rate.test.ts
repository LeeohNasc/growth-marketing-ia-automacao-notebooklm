// Limite de tentativas das ações de autenticação (migration 24).
import { createHash } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { DENIED, asUser, expectPgError, pool } from "./helpers";

afterAll(async () => {
  await pool.end();
});

const h = (s: string) => createHash("sha256").update(s + Math.random()).digest("hex");
const check = (bucket: string, keys: string[]) =>
  asUser(null, async (db) => (await db.query("select public.auth_rate_check($1, $2) as r", [bucket, keys])).rows[0].r, { commit: true });

describe("limite de tentativas de autenticação", () => {
  it("login: 8 tentativas por IP+e-mail por janela; a 9ª é recusada com tempo de espera", async () => {
    const ip = `ip:${h("ip")}`, pair = `ipemail:${h("pair")}`;
    for (let i = 0; i < 8; i++) expect(await check("login", [ip, pair])).toMatchObject({ allowed: true });
    const r = await check("login", [ip, pair]);
    expect(r.allowed).toBe(false);
    expect(r.retry_after).toBeGreaterThan(0);
    expect(r.retry_after).toBeLessThanOrEqual(900);
    // outro e-mail do mesmo IP ainda passa (o IP sozinho tem limite maior)
    expect(await check("login", [ip, `ipemail:${h("outro")}`])).toMatchObject({ allowed: true });
  });

  it("login: 30 por IP, mesmo variando o e-mail", async () => {
    const ip = `ip:${h("ip2")}`;
    for (let i = 0; i < 30; i++) expect((await check("login", [ip, `ipemail:${h(String(i))}`])).allowed).toBe(true);
    expect((await check("login", [ip, `ipemail:${h("x")}`])).allowed).toBe(false);
  });

  it("recuperação: 5 por e-mail por hora, de IPs diferentes", async () => {
    const email = `email:${h("e")}`;
    for (let i = 0; i < 5; i++) expect((await check("forgot", [`ip:${h(String(i))}`, email])).allowed).toBe(true);
    expect((await check("forgot", [`ip:${h("novo")}`, email])).allowed).toBe(false);
  });

  it("30 tentativas simultâneas do mesmo par: exatamente 8 liberadas", async () => {
    const ip = `ip:${h("c")}`, pair = `ipemail:${h("c2")}`;
    const rs = await Promise.all(Array.from({ length: 30 }, () => check("login", [ip, pair])));
    expect(rs.filter((r) => r.allowed)).toHaveLength(8);
  });

  it("recusa bucket, tipo de chave e formato desconhecidos; limite e janela não vêm do chamador", async () => {
    await expectPgError(check("admin", [`ip:${h("a")}`]), ["22023"]);
    await expectPgError(check("login", [`email:${h("a")}`]), ["22023"]); // login não aceita só e-mail
    await expectPgError(check("login", ["ip:nao-e-hash"]), ["22023"]);
    await expectPgError(check("login", []), ["22023"]);
    await expectPgError(check("login", [`ip:${h("1")}`, `ip:${h("2")}`, `ip:${h("3")}`, `ip:${h("4")}`]), ["22023"]);
  });

  it("exportação: 5 por hora por usuário; o bucket não aceita chave de IP", async () => {
    const u = `user:${h("u")}`;
    for (let i = 0; i < 5; i++) expect((await check("export", [u])).allowed).toBe(true);
    expect((await check("export", [u])).allowed).toBe(false);
    await expectPgError(check("export", [`ip:${h("x")}`]), ["22023"]);
  });

  it("ninguém lê a tabela; só hashes ficam gravados", async () => {
    await expectPgError(asUser(null, (db) => db.query("select * from public.auth_rate_limits")), DENIED);
    const bad = (await pool.query("select count(*)::int n from public.auth_rate_limits where key_hash !~ '^[0-9a-f]{64}$'")).rows[0].n;
    expect(bad).toBe(0);
  });
});
