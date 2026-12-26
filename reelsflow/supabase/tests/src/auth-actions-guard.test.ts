// Trava de regressão: TODA ação de autenticação que chama o Supabase Auth passa antes pelo limitador
// (migration 24), com o bucket certo. Lê o código-fonte das server actions (não precisa do app rodando).
// Origem: o reenvio de confirmação (#12) e o limitador (#18) foram feitos em PRs separados; sem esta trava,
// juntar os dois deixaria o reenvio sem limite.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = readFileSync(join(__dirname, "../../../apps/web/app/(auth)/actions.ts"), "utf8");

/** Corpo de cada `export async function X(...)` até a próxima exportação. */
function bodies(code: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /export async function (\w+)\s*\(/g;
  const marks = [...code.matchAll(re)].map((m) => ({ name: m[1]!, at: m.index! }));
  marks.forEach((m, i) => (out[m.name] = code.slice(m.at, marks[i + 1]?.at ?? code.length)));
  return out;
}

const EXPECTED: Record<string, { bucket: string; call: RegExp }> = {
  signInAction: { bucket: "login", call: /supabase\.auth\.signInWithPassword\(/ },
  signUpAction: { bucket: "signup", call: /supabase\.auth\.signUp\(/ },
  forgotPasswordAction: { bucket: "forgot", call: /supabase\.auth\.resetPasswordForEmail\(/ },
  resendConfirmationAction: { bucket: "resend", call: /supabase\.auth\.resend\(/ },
};

describe("ações de autenticação passam pelo limitador antes do Auth", () => {
  const b = bodies(src);
  for (const [name, { bucket, call }] of Object.entries(EXPECTED)) {
    it(`${name} → checkAuthRate("${bucket}") antes de chamar o Auth e devolve a mensagem quando bloqueado`, () => {
      const body = b[name];
      expect(body, `ação ${name} não encontrada`).toBeTruthy();
      const rate = body!.search(new RegExp(`checkAuthRate\\("${bucket}"`));
      const auth = body!.search(call);
      expect(rate, `${name} não chama checkAuthRate("${bucket}")`).toBeGreaterThan(-1);
      expect(auth).toBeGreaterThan(-1);
      expect(rate, `${name}: o limite precisa vir ANTES da chamada ao Auth`).toBeLessThan(auth);
      expect(body).toMatch(/if \(!rate\.allowed\) return \{ message: rateLimitedMessage\(rate\.retryAfter(, t)?\)/);
    });
  }

  it("nenhuma outra chamada ao Supabase Auth com e-mail/senha ficou de fora da lista", () => {
    const calls = [...src.matchAll(/supabase\.auth\.(signInWithPassword|signUp|resetPasswordForEmail|resend|signInWithOtp)\(/g)].map((m) => m[1]);
    expect(calls.sort()).toEqual(["resend", "resetPasswordForEmail", "signInWithPassword", "signUp"]);
  });

  it("cadastro: falha de envio do e-mail (SMTP) mostra 'e-mail indisponível', não o erro genérico", () => {
    const body = bodies(src).signUpAction!;
    expect(body).toMatch(/\/error sending \.\*email\/i\.test\(error\.message\)\) return \{ message: t\.auth\.emailUnavailable/);
    expect(body.indexOf("inviteOnly")).toBeLessThan(body.indexOf("emailUnavailable"));
  });
});
