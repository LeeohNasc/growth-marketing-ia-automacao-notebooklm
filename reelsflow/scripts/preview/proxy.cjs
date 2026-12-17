// Proxy PÚBLICO do sandbox (porta 3000). /auth/v1, /rest/v1 e /storage/v1 → Supabase local; o resto → app Next.
// Recusa qualquer chave de servidor (service_role / sb_secret_) e as rotas administrativas do Auth.
const http = require("node:http");
const SUPA = { host: "127.0.0.1", port: 57621 }, APP = { host: "127.0.0.1", port: 3200 };
const role = (tok) => {
  if (!tok) return null;
  if (/^sb_secret_/.test(tok)) return "service_role";
  const p = tok.split(".")[1];
  if (!p) return null;
  try { return JSON.parse(Buffer.from(p, "base64url").toString()).role || null; } catch { return "invalida"; }
};
http.createServer((req, res) => {
  const path = req.url || "/";
  const supa = /^\/(auth|rest|storage)\/v1\//.test(path);
  if (supa) {
    const toks = [req.headers.apikey, (req.headers.authorization || "").replace(/^Bearer\s+/i, "")];
    const bad = toks.some((t) => ["service_role", "supabase_admin", "invalida"].includes(role(t)));
    if (bad || /^\/auth\/v1\/admin/.test(path)) { res.writeHead(403, { "content-type": "text/plain" }); return res.end("bloqueado no sandbox"); }
  } else if (/^\/(pg|graphql|realtime|functions|analytics)\//.test(path)) { res.writeHead(404); return res.end(); }
  const t = supa ? SUPA : APP;
  const up = http.request({ ...t, method: req.method, path, headers: { ...req.headers, host: `${t.host}:${t.port}`, "x-forwarded-host": req.headers.host, "x-forwarded-proto": "https" } }, (r) => {
    res.writeHead(r.statusCode || 502, r.headers); r.pipe(res);
  });
  up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end("indisponível"); });
  req.pipe(up);
}).listen(3000, "0.0.0.0", () => console.log("proxy :3000"));
