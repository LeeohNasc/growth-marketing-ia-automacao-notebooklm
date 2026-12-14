// "Supabase" local: /functions/v1/delete-account vai para a função servida localmente (57033); o resto para o stack (57021).
// /__fn?missing=1 imita o erro original (função não publicada: 404 NOT_FOUND do gateway).
const http = require("http");
let missing = false;
http.createServer((req, res) => {
  if (req.url === "/__fn?missing=1") { missing = true; return res.end("missing"); }
  if (req.url === "/__fn?missing=0") { missing = false; return res.end("present"); }
  const fn = req.url.startsWith("/functions/v1/delete-account");
  if (fn && missing) {
    res.writeHead(404, { "content-type": "application/json" });
    return res.end(JSON.stringify({ code: "NOT_FOUND", message: "Requested function was not found" }));
  }
  const target = fn ? { port: 57033, path: "/" } : { port: 57021, path: req.url };
  const p = http.request({ host: "127.0.0.1", port: target.port, path: target.path, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${target.port}` } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  p.on("error", () => { res.writeHead(502); res.end(); });
  req.pipe(p);
}).listen(57030, "127.0.0.1", () => console.log("proxy 57030"));
