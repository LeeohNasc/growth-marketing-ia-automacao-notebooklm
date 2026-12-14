// R7: a flag Secure do cookie de sessão não pode depender só de NEXT_PUBLIC_SITE_URL.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Extrai a função pura do arquivo TypeScript (sem dependências de execução) e a avalia.
const src = readFileSync(fileURLToPath(new URL("../apps/web/lib/supabase/cookie-options.ts", import.meta.url)), "utf8");
const body = src.slice(src.indexOf("export function secureCookie"), src.indexOf("export function authCookieOptions"));
const js = body
  .replace("export function secureCookie(input: { siteUrl: string; vercelEnv?: string; pageProtocol?: string }): boolean", "function secureCookie(input)");
const secureCookie = new Function(`${js}; return secureCookie;`)();

test("https na SITE_URL liga Secure", () => {
  assert.equal(secureCookie({ siteUrl: "https://criaflow-demo.vercel.app" }), true);
});
test("SITE_URL errada em produção/preview da Vercel ainda liga Secure", () => {
  assert.equal(secureCookie({ siteUrl: "http://zellon.ai", vercelEnv: "production" }), true);
  assert.equal(secureCookie({ siteUrl: "", vercelEnv: "preview" }), true);
});
test("no navegador, página https liga Secure mesmo com SITE_URL vazia", () => {
  assert.equal(secureCookie({ siteUrl: "", pageProtocol: "https:" }), true);
});
test("desenvolvimento local em http fica sem Secure (senão o login quebra)", () => {
  assert.equal(secureCookie({ siteUrl: "http://127.0.0.1:3100" }), false);
  assert.equal(secureCookie({ siteUrl: "http://localhost:3000", vercelEnv: "development", pageProtocol: "http:" }), false);
});
