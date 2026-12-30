// Servidor estático mínimo para o harness (sem Next, sem Supabase).
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const roots = { "/fonts/": path.join(here, "../public/fonts"), "/sfx/": path.join(here, "../public/sfx"), "/": path.join(here, "site") };
const types = { ".css": "text/css", ".html": "text/html", ".js": "text/javascript", ".woff2": "font/woff2", ".ttf": "font/ttf", ".png": "image/png", ".jpg": "image/jpeg", ".mp4": "video/mp4", ".mov": "video/quicktime", ".mp3": "audio/mpeg", ".m4a": "audio/mp4" };
createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/health") return res.writeHead(200).end("ok");
  // Homologação: recebe o MP4 renderizado (vídeos longos) e grava em test-results/studio-long.
  if (req.method === "PUT" && /^\/upload\/[\w.-]+\.mp4$/.test(url.pathname)) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const dir = path.join(here, "..", "test-results", "studio-long");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, path.basename(url.pathname)), Buffer.concat(chunks));
    return res.writeHead(204).end();
  }
  if (url.pathname.startsWith("/slow/")) {
    await new Promise((r) => setTimeout(r, 2500));
    url.pathname = url.pathname.slice(5);
    req.url = url.pathname;
  }
  const [prefix, dir] = Object.entries(roots).find(([p]) => url.pathname.startsWith(p));
  // (rota /slow/ já reescrita acima)
  const file = path.join(dir, url.pathname.slice(prefix.length) || "index.html");
  if (!file.startsWith(dir)) return res.writeHead(403).end();
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(Number(process.env.PORT ?? 3210), "127.0.0.1");
