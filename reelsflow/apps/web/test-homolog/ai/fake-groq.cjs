// SIMULADO: servidor local compatível com a API OpenAI (/openai/v1/chat/completions e /models) para testes de falha,
// tempo limite, concorrência, UI e do encanamento de ferramentas do assistente (streaming + tool calls ROTEIRIZADOS
// por palavra-chave). NÃO é o modelo real e não decide nada sozinho. Escuta só em 127.0.0.1.
const http = require("http");
let mode = "ok"; const log = []; let calls = 0;
// Cabeçalhos de limite no formato do provedor real (valores fictícios) e 429 com Retry-After configurável:
// "429" sem Retry-After; "429ra1" recusa só a PRÓXIMA chamada pedindo 1 s; "429ra30" recusa sempre pedindo 30 s.
const RL = { "x-ratelimit-limit-requests": "1000", "x-ratelimit-remaining-requests": "990", "x-ratelimit-limit-tokens": "8000", "x-ratelimit-remaining-tokens": "7000", "x-ratelimit-reset-tokens": "7.5s" };
function reject429(res) {
  if (mode === "429ra1") { mode = "ok"; res.writeHead(429, { "content-type": "application/json", "retry-after": "1", ...RL, "x-ratelimit-remaining-tokens": "0" }); }
  else if (mode === "429ra30") res.writeHead(429, { "content-type": "application/json", "retry-after": "30", ...RL, "x-ratelimit-remaining-tokens": "0" });
  else if (mode === "429") res.writeHead(429, { "content-type": "application/json" });
  else return false;
  res.end(JSON.stringify({ error: { message: "rate limit (simulado)", type: "rate_limit" } })); return true;
}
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
  if (u.pathname === "/calls") { res.end(String(calls)); return; }
  if (u.pathname === "/reset") { log.length = 0; calls = 0; res.end("ok"); return; }
  if (u.pathname.endsWith("/models")) {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ object: "list", data: ["openai/gpt-oss-20b", "openai/gpt-oss-120b"].map((id) => ({ id, object: "model", active: true })) }));
    return;
  }
  let body = ""; req.on("data", (c) => (body += c)); req.on("end", async () => {
    const j = JSON.parse(body || "{}");
    calls++;
    if (j.stream) return streamReply(j, req, res);
    log.push({ path: u.pathname, auth: (req.headers.authorization || "").slice(0, 20), model: j.model, max: j.max_completion_tokens ?? j.max_tokens, temp: j.temperature, effort: j.reasoning_effort, user: j.user, fmt: j.response_format?.type, msgs: j.messages, mode });
    if (reject429(res)) return;
    if (mode === "500") { res.writeHead(500, { "content-type": "application/json" }); res.end(JSON.stringify({ error: { message: "erro (simulado)" } })); return; }
    if (mode === "slow") await new Promise((r) => setTimeout(r, 40000));
    if (mode === "delay") await new Promise((r) => setTimeout(r, 1500));
    const content = mode === "invalid" ? "isto não é JSON" : JSON.stringify(sample(j.response_format?.json_schema?.schema, "root"));
    res.writeHead(200, { "content-type": "application/json", ...RL });
    res.end(JSON.stringify({ id: "sim-1", object: "chat.completion", created: Math.floor(Date.now() / 1000), model: j.model,
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
      usage: { prompt_tokens: 420, completion_tokens: 180, total_tokens: 600 } }));
  });
}).listen(57100, "127.0.0.1", () => console.log("fake-groq 57100"));

// ---- Assistente (streaming). Roteiro: "TOOL:<nome> ARGS:<json>" força a chamada; senão palavra-chave → ferramenta.
function pickTool(text, names) {
  const forced = /TOOL:(\w+)(?:\s+ARGS:(\{.*\}))?/s.exec(text);
  if (forced) return { name: forced[1], args: forced[2] || "{}" };
  const t = text.toLowerCase();
  const rules = [
    [/conectad|conex|minhas contas/, "get_connections", {}],
    [/fila|falhand|erro/, "get_queue", { filter: "problems", limit: 10 }],
    [/conflit|calend|agendad/, "get_calendar", { days: 7 }],
    [/resultado|métric|metric/, "get_metrics", { days: 30 }],
    [/campanha/, "get_campaigns", { limit: 5 }],
    [/biblioteca/, "get_library", { limit: 10 }],
    [/como funciona|como (eu )?publico/, "get_help", { topic: "publicar" }],
  ];
  for (const [re, name, args] of rules) if (re.test(t)) return { name, args: JSON.stringify(args) };
  return null;
}
async function streamReply(j, req, res) {
  const names = (j.tools || []).map((x) => x.function?.name).filter(Boolean);
  const msgs = j.messages || [];
  const last = msgs[msgs.length - 1] || {};
  log.push({ path: "stream", model: j.model, max: j.max_completion_tokens ?? j.max_tokens, effort: j.reasoning_effort, user: j.user, tools: names, msgs, mode, lastRole: last.role,
    size: { body: JSON.stringify(j).length, tools: JSON.stringify(j.tools || []).length, system: String((msgs.find((m) => m.role === "system") || {}).content || "").length } });
  if (reject429(res)) return;
  if (mode === "500") { res.writeHead(500, { "content-type": "application/json" }); res.end(JSON.stringify({ error: { message: "erro (simulado)" } })); return; }
  if (mode === "delay") await new Promise((r) => setTimeout(r, 2500));
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", ...RL });
  const send = (o) => res.write(`data: ${JSON.stringify({ id: "sim-s", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: j.model, ...o })}\n\n`);
  const end = (reason) => { send({ choices: [{ index: 0, delta: {}, finish_reason: reason }], x_groq: { usage: { prompt_tokens: 900, completion_tokens: 120, total_tokens: 1020 } } }); res.write("data: [DONE]\n\n"); res.end(); };
  const text = async (s) => { for (const piece of s.match(/.{1,24}/gs) || []) { send({ choices: [{ index: 0, delta: { content: piece }, finish_reason: null }] }); await new Promise((r) => setTimeout(r, mode === "slowstream" ? 3000 : 5)); } end("stop"); };
  if (mode === "slow") { setTimeout(() => text("tarde demais"), 60000); return; }
  if (last.role === "tool") {
    const content = String(last.content || "").slice(0, 400);
    return text(`[SIMULADO] Dados da ferramenta: ${content}`);
  }
  const userText = typeof last.content === "string" ? last.content : JSON.stringify(last.content);
  const pick = pickTool(userText, names);
  if (!pick) return text("[SIMULADO] Resposta de texto: legenda sugerida — Experimente nosso bolo de pote! #confeitaria");
  if (!names.includes(pick.name)) return text(`[SIMULADO] Ferramenta indisponível para este papel: ${pick.name}`);
  send({ choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: "call_" + Date.now(), type: "function", function: { name: pick.name, arguments: pick.args } }] }, finish_reason: null }] });
  end("tool_calls");
}
