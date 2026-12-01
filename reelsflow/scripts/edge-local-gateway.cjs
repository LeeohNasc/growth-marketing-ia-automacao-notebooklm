// Gateway local: /functions/v1/meta-data-deletion → função no Deno (:8000); o resto → Supabase local (:54321).
const http = require("node:http");
http.createServer((req, res) => {
  const fn = req.url.startsWith("/functions/v1/meta-data-deletion");
  const opts = { host: "127.0.0.1", port: fn ? 8000 : 54321, path: fn ? "/" : req.url, method: req.method, headers: req.headers };
  const u = http.request(opts, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  u.on("error", (e) => { res.writeHead(502); res.end(String(e)); });
  req.pipe(u);
}).listen(54341, "127.0.0.1", () => console.log("gateway :54341"));
