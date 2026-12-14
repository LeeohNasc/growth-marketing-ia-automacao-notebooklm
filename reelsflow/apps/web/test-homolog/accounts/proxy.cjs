// "Supabase" local: /functions/v1/* vai para a função servida localmente; o resto para o Kong do stack.
const http = require("http");
let fnDown = false;
http.createServer((req, res) => {
  if (req.url === "/__fn?down=1") { fnDown = true; return res.end("down"); }
  if (req.url === "/__fn?down=0") { fnDown = false; return res.end("up"); }
  const fn = req.url.startsWith("/functions/v1/zernio-connect");
  if (fn && fnDown) { req.socket.destroy(); return; }
  const target = fn ? { port: 57031, path: "/" } : { port: 57021, path: req.url };
  const p = http.request({ host: "127.0.0.1", port: target.port, path: target.path, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${target.port}` } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  p.on("error", () => { res.writeHead(502); res.end(); });
  req.pipe(p);
}).listen(57030, "127.0.0.1", () => console.log("proxy 57030"));
