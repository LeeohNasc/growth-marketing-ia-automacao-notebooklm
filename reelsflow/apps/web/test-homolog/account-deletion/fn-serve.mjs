// Serve a Edge Function delete-account REAL (handle) localmente, com as chaves do stack LOCAL vindas do ambiente.
// Rodar com Deno: deno run --node-modules-dir=none --allow-net --allow-env --allow-read fn-serve.mjs
import { handle } from "../../../../supabase/functions/delete-account/index.ts";
Deno.serve({ port: 57033, hostname: "127.0.0.1" }, (req) => handle(req, { env: (n) => Deno.env.get(n) }));
