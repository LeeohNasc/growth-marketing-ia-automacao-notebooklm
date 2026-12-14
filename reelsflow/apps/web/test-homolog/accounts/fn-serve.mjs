// deno-lint-ignore-file
/* global Deno */
// Serve a Edge Function zernio-connect do repositório, localmente, com a Zernio FALSA.
import postgres from "npm:postgres@3.4.9";
import { ZernioClient } from "../../../../supabase/functions/zernio-connect/connect.bundle.js";
import { handle } from "../../../../supabase/functions/zernio-connect/index.ts";
let keyOn = true;
const env = (n) => n === "ZERNIO_API_KEY" ? (keyOn ? "chave-falsa-local" : undefined)
  : ({ ZERNIO_SELF_CONNECT: "true", APP_URL: "http://127.0.0.1:3100" } )[n];
async function authUser(token) {
  const r = await fetch("http://127.0.0.1:57021/auth/v1/user", { headers: { apikey: Deno.env.get("PUBKEY"), authorization: `Bearer ${token}` } });
  if (!r.ok) return null; const u = await r.json(); return typeof u.id === "string" ? u.id : null;
}
Deno.serve({ hostname: "127.0.0.1", port: 57031 }, (req) => {
  const u = new URL(req.url);
  if (u.pathname === "/__ctl") { keyOn = u.searchParams.get("key") !== "off"; return Response.json({ keyOn }); }
  return handle(req, { env, sql: () => postgres("postgresql://postgres:postgres@127.0.0.1:57022/postgres", { prepare: false, max: 1 }), getUserId: authUser,
    zernio: () => new ZernioClient({ apiKey: env("ZERNIO_API_KEY"), baseUrl: "http://127.0.0.1:57032/api/v1" }) });
});
