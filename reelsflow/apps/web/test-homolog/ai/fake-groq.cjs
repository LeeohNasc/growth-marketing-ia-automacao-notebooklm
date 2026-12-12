// SIMULADO: servidor local compatível com a API OpenAI (/openai/v1/chat/completions) para testes de falha,
// tempo limite, concorrência e UI. NÃO é o modelo real. Escuta só em 127.0.0.1.
const http = require("http");
let mode = "ok"; const log = [];
function sample(schema, key) {
  if (!schema) return null;
  if (schema.enum) return schema.enum[0];
  const t = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  if (t === "object") { const o = {}; for (const [k, v] of Object.entries(schema.properties || {})) o[k] = sample(v, k); return o; }
  if (t === "array") {
    if (key === "hashtags") return ["#marketingdigital", "#conteudo", "#viral", "#dicasdenegocio"];
    if (key === "items") return [1, 2, 3].map((d) => ({ ...sample(schema.items, "item"), day: d }));
    return [sample(schema.items, key), sample(schema.items, key)];
  }
  if (t === "integer" || t === "number") return 1;
  if (t === "boolean") return true;
  return `[SIMULADO] ${key}`;
}
http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/mode") { mode = u.searchParams.get("m"); res.end(mode); return; }
  if (u.pathname === "/log") { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(log)); return; }
  if (u.pathname === "/reset") { log.length = 0; res.end("ok"); return; }
  let body = ""; req.on("data", (c) => (body += c)); req.on("end", async () => {
    const j = JSON.parse(body || "{}");
    log.push({ path: u.pathname, auth: (req.headers.authorization || "").slice(0, 20), model: j.model, max: j.max_completion_tokens ?? j.max_tokens, temp: j.temperature, effort: j.reasoning_effort, user: j.user, fmt: j.response_format?.type, msgs: j.messages, mode });
    if (mode === "429") { res.writeHead(429, { "content-type": "application/json" }); res.end(JSON.stringify({ error: { message: "rate limit (simulado)", type: "rate_limit" } })); return; }
    if (mode === "500") { res.writeHead(500, { "content-type": "application/json" }); res.end(JSON.stringify({ error: { message: "erro (simulado)" } })); return; }
    if (mode === "slow") await new Promise((r) => setTimeout(r, 40000));
    if (mode === "delay") await new Promise((r) => setTimeout(r, 1500));
    const content = mode === "invalid" ? "isto não é JSON" : JSON.stringify(sample(j.response_format?.json_schema?.schema, "root"));
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "sim-1", object: "chat.completion", created: Math.floor(Date.now() / 1000), model: j.model,
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
      usage: { prompt_tokens: 420, completion_tokens: 180, total_tokens: 600 } }));
  });
}).listen(57100, "127.0.0.1", () => console.log("fake-groq 57100"));
