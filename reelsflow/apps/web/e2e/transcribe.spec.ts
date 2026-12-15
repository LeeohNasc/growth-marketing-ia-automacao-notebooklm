import { expect, test } from "@playwright/test";

// M5: a rota de transcrição existe, mas fica DESLIGADA sem TRANSCRIBE_ENABLED=1 — responde 503 antes de ler o corpo,
// sem sessão, sem banco e sem chamar o provedor.
test("transcrição desligada por padrão no ambiente", async ({ request, baseURL }) => {
  const res = await request.post("/api/studio/transcribe", {
    headers: { origin: baseURL! },
    multipart: { workspace: "00000000-0000-4000-8000-000000000000", media: "00000000-0000-4000-8000-000000000000", language: "pt" },
  });
  expect(res.status()).toBe(503);
  expect(await res.json()).toMatchObject({ ok: false, code: "disabled" });
});
