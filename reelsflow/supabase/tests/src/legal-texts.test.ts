import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** Textos jurídicos coerentes com o produto (revisão de 26/12/2026). Dados empresariais seguem como marcadores. */
const read = (p: string) => readFileSync(resolve(__dirname, "../../../apps/web/app", p, "page.tsx"), "utf8").replace(/\s+/g, " ");
const terms = read("terms");
const privacy = read("privacy");

describe("textos jurídicos", () => {
  it("privacidade informa o envio do áudio à Groq na transcrição e não nega envio de vídeo de forma absoluta", () => {
    expect(privacy).toMatch(/áudio do vídeo .* é enviado à Groq para transcrever/);
    expect(privacy).not.toMatch(/nem arquivos de vídeo; a pessoa/);
    expect(privacy).toMatch(/para traduzi-lo/);
    expect(terms).toMatch(/traduzido por IA, mantendo os tempos/);
    expect(terms).not.toMatch(/não fazem tradução/);
  });
  it("privacidade informa os dados enviados à Asaas e a lista de operadores", () => {
    expect(privacy).toMatch(/nome, CPF ou CNPJ e e-mail são enviados à Asaas/);
    for (const op of ["Supabase", "Vercel", "Groq", "Asaas", "Meta", "Zernio", "Resend", "Cloudflare"]) expect(privacy).toContain(op);
    expect(privacy).not.toContain("monitoramento de erros");
  });
  it("termos descrevem cobrança mensal, renovação, inadimplência, cancelamento e arrependimento; sem oferta anual", () => {
    expect(terms).not.toContain("Nenhuma cobrança é realizada");
    for (const s of ["R$ 99,90 por mês", "renovada automaticamente", "mantido por 7 dias", "período já pago", "art. 49"]) expect(terms).toContain(s);
    expect(terms).not.toMatch(/anual|899/);
  });
  it("ambos seguem marcados como preliminares e sem dados empresariais inventados", () => {
    for (const t of [terms, privacy]) {
      expect(t).toContain("sujeita à revisão jurídica");
      expect(t).toMatch(/\[razão social, CNPJ e endereço a definir\]/);
      expect(t).not.toMatch(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/); // nenhum CNPJ
    }
  });
});
