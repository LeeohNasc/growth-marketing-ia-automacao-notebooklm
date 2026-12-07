// Só no sandbox: chamadas do SERVIDOR Next ao Supabase vão direto ao Supabase local, sem passar pelo proxy público
// (que recusa a chave de servidor). O navegador continua usando o endereço público.
const PUB = process.env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, "");
const LOCAL = "http://127.0.0.1:57621";
const orig = globalThis.fetch;
globalThis.fetch = function (input, init) {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (u && u.startsWith(PUB + "/") && /^\/(auth|rest|storage)\/v1\//.test(u.slice(PUB.length))) {
    const nu = LOCAL + u.slice(PUB.length);
    if (typeof input === "string" || input instanceof URL) return orig(nu, init);
    return orig(new Request(nu, input), init);
  }
  return orig(input, init);
};
