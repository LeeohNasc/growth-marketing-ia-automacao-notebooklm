// Zernio FALSA (local). Nenhuma chamada à Zernio real.
const http = require("http");
const profiles = new Map(), accounts = new Map(), callbacks = new Map();
let n = 100, failConnect = false;
const hex = (i) => i.toString(16).padStart(24, "0");
const send = (res, code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  let raw = ""; req.on("data", (c) => (raw += c)); req.on("end", () => {
    if (u.pathname === "/test/state") return send(res, 200, { profiles: [...profiles.values()], accounts: Object.fromEntries(accounts), callbacks: Object.fromEntries([...callbacks].map(([k, v]) => [k, v])) });
    if (u.pathname === "/test/fail") { failConnect = u.searchParams.get("on") === "1"; return send(res, 200, { failConnect }); }
    if (u.pathname === "/test/authorize") {
      // Simula o usuário autorizando na rede: cria a conta no perfil e devolve a URL de retorno com accountId.
      const p = u.searchParams.get("p"), id = u.searchParams.get("account"), ident = u.searchParams.get("identity"), user = u.searchParams.get("username");
      const prof = profiles.get(p); if (!prof) return send(res, 404, { error: "no profile" });
      accounts.set(p, [{ _id: id, profileId: p, platform: prof.platform, isActive: true, platformUserId: ident, metadata: { instagramScopedId: ident }, username: user, displayName: user }]);
      const back = new URL(callbacks.get(p)); back.searchParams.set("connected", prof.platform); back.searchParams.set("profileId", p); back.searchParams.set("accountId", id); back.searchParams.set("username", user);
      return send(res, 200, { redirect: back.toString() });
    }
    if (u.pathname === "/test/deny") { const back = new URL(callbacks.get(u.searchParams.get("p"))); back.searchParams.set("error", "access_denied"); return send(res, 200, { redirect: back.toString() }); }
    if (req.headers.authorization !== "Bearer chave-falsa-local") return send(res, 401, { error: "unauthorized" });
    if (u.pathname === "/api/v1/profiles" && req.method === "GET") return send(res, 200, { profiles: [...profiles.values()].filter((p) => p.externalId === u.searchParams.get("externalId")) });
    if (u.pathname === "/api/v1/profiles" && req.method === "POST") { const i = JSON.parse(raw); const p = { _id: hex(n++), name: i.name, externalId: i.externalId }; profiles.set(p._id, p); return send(res, 200, { profile: p }); }
    const del = u.pathname.match(/^\/api\/v1\/profiles\/([0-9a-f]{24})$/);
    if (del && req.method === "DELETE") { if ((accounts.get(del[1]) ?? []).length) return send(res, 400, { error: "active" }); profiles.delete(del[1]); return send(res, 200, { ok: true }); }
    const con = u.pathname.match(/^\/api\/v1\/connect\/([a-z]+)$/);
    if (con) {
      if (failConnect) return send(res, 500, { error: "boom" });
      const p = u.searchParams.get("profileId"); profiles.get(p).platform = con[1];
      callbacks.set(p, u.searchParams.get("redirect_url"));
      return send(res, 200, { authUrl: `https://zernio-oauth.test/authorize?p=${p}` });
    }
    if (u.pathname === "/api/v1/accounts") return send(res, 200, { accounts: accounts.get(u.searchParams.get("profileId")) ?? [] });
    send(res, 404, { error: "not found" });
  });
}).listen(57032, "127.0.0.1", () => console.log("fake zernio 57032"));
