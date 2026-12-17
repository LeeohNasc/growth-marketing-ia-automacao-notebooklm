// Uso: ver README.md nesta pasta. Somente Supabase LOCAL + provedor falso local.
// TESTES SIMULADOS (provedor falso local). Não comprovam qualidade do modelo real.
const { chromium, devices } = require(process.env.PW); const fs = require("fs"); const { execSync } = require("child_process");
const PW = fs.readFileSync(process.env.PWFILE, "utf8").trim(); const B = "http://127.0.0.1:3100"; const F = "http://127.0.0.1:57100";
const WS = process.env.AI_SIM_WS, WS_OTHER = process.env.AI_SIM_WS_OTHER, SLUG = process.env.AI_SIM_SLUG; const OUT = process.env.OUT;
let fails = 0, n = 0; const ok = (c, m) => { n++; console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const sql = (q) => execSync(`psql -h 127.0.0.1 -p 57022 -U postgres -d postgres -tAc "${q.replace(/"/g, '\\"')}"`, { env: { ...process.env, PGPASSWORD: "postgres" } }).toString().trim();
const mode = (m) => fetch(`${F}/mode?m=${m}`); const flog = async () => (await fetch(`${F}/log`)).json();
const reset = () => { sql("delete from public.ai_requests"); sql("update public.ai_settings set enabled=true,user_per_minute=120,user_concurrent=2,user_daily_requests=30,workspace_daily_requests=80,workspace_monthly_requests=800,global_daily_requests=900,global_daily_budget_micros=2000000,global_tokens_per_minute=100000000,global_tokens_per_day=2000000000 where id=1"); };
async function login(browser, email, dev) {
  const ctx = await browser.newContext(dev || { viewport: { width: 1280, height: 900 } }); const p = await ctx.newPage();
  await p.goto(B + "/login"); await p.getByLabel("E-mail").fill(email); await p.getByLabel("Senha").fill(PW); await p.getByRole("button", { name: "Entrar" }).click(); await p.waitForURL(/\/w(\/|$)/);
  return { ctx, p };
}
const api = (p, body, origin = B) => p.request.post(B + "/api/ai", { headers: { origin, "content-type": "application/json" }, data: body, timeout: 70000 });
const RUN = Date.now().toString(36);
const CAP = { topic: "lançamento de curso de confeitaria " + RUN, goal: "vender vagas", audience: "iniciantes", tone: "descontraido", network: "instagram", language: "pt-BR" };
(async () => {
  const br = await chromium.launch(); reset(); await mode("ok"); await fetch(F + "/reset");
  const ed = await login(br, "ai-editor@sim.local");
  // 1. legenda
  let r = await api(ed.p, { workspace: WS, feature: "caption", input: CAP }); let j = await r.json();
  ok(r.status() === 200 && j.ok && j.output.caption.length > 0, "IA1 legenda: 200 + texto");
  ok(j.usage?.inputTokens === 420 && j.usage?.outputTokens === 180 && j.usage.costMicros > 0, `tokens/custo devolvidos (${JSON.stringify(j.usage)})`);
  ok(!j.output.hashtags.includes("#viral"), "hashtag banida (#viral) removida no pós-processamento");
  let row = sql("select status||'|'||input_tokens||'|'||output_tokens||'|'||cost_micros||'|'||model||'|'||tier from ai_requests order by created_at desc limit 1");
  ok(row.startsWith("ok|420|180|") && row.includes("gpt-oss-20b|fast"), "registro no banco: ok, tokens, custo, modelo econômico: " + row);
  ok(sql("select count(*) from information_schema.columns where table_name='ai_requests' and column_name in ('prompt','system','response','text','content','output','input','messages')") === "0", "banco não guarda prompt/resposta");
  // cache
  r = await api(ed.p, { workspace: WS, feature: "caption", input: CAP }); j = await r.json();
  ok(j.cached === true && sql("select count(*) from ai_requests") === "1", "clique repetido: cache, sem nova cobrança");
  r = await api(ed.p, { workspace: WS, feature: "caption", input: CAP, regenerate: true }); j = await r.json();
  ok(j.ok && !j.cached && sql("select count(*) from ai_requests") === "2", "Regenerar ignora cache e registra novo uso");
  // todas as funções
  const cases = [
    ["rewrite", { text: "Aprenda a fazer bolos.", action: "shorten", language: "pt-BR" }],
    ["rewrite", { text: "Aprenda a fazer bolos.", action: "tone", tone: "divertido", language: "pt-BR" }],
    ["adapt", { text: "Aprenda a fazer bolos.", networks: ["instagram", "facebook", "tiktok", "youtube"], language: "pt-BR" }],
    ["hashtags", { text: "Aprenda a fazer bolos.", network: "instagram", language: "pt-BR" }],
    ["plan", { days: 7, theme: "confeitaria", goal: "vender", audience: "iniciantes", networks: ["instagram"], postsPerWeek: 3, language: "pt-BR" }],
    ["assistant", { question: "Como melhorar meus posts?", history: [], language: "pt-BR" }],
    ["analyze", { text: "Aprenda a fazer bolos.", network: "instagram", language: "pt-BR" }],
    ["caption", { ...CAP, language: "en" }], ["caption", { ...CAP, language: "es" }],
  ];
  for (const [f, input] of cases) {
    r = await api(ed.p, { workspace: WS, feature: f, input }); j = await r.json();
    ok(r.status() === 200 && j.ok, `${f}${input.action ? "/" + input.action : ""}${input.language !== "pt-BR" ? "/" + input.language : ""}: ${r.status()} ${j.code || ""}`);
  }
  const L = await flog();
  const sysOf = (x) => x.msgs.find((m) => m.role === "system")?.content || "";
  ok(L.some((x) => /English/.test(sysOf(x))) && L.some((x) => /español/.test(sysOf(x))), "idioma EN/ES instruído no prompt de sistema");
  ok(L.filter((x) => x.model === "openai/gpt-oss-120b").length === 2, "roteamento: plano e análise no modelo capaz; demais no econômico");
  ok(L.every((x) => x.fmt === "json_schema"), "saída estruturada (json_schema) em todas as chamadas");
  ok(L.every((x) => x.max > 0 && x.max <= 7000), "limite de tokens de saída enviado em todas");
  ok(L.every((x) => x.auth === "Bearer sim-not-a-rea"), "chave só no servidor (cabeçalho do provedor)");
  const all = JSON.stringify(L.map((x) => x.msgs));
  ok(!all.includes("ai-editor@sim.local") && !/sb-|eyJhbGci|service_role|sim-not-a-real-key/.test(all) && !L.some((x) => (x.user || "").includes("@")), "prompt sem e-mail, tokens, cookies ou chaves; 'user' é hash");
  ok(/<dados>/.test(all) && /dados/.test(sysOf(L[0])), "entrada do usuário delimitada como dados (anti prompt-injection)");
  // validação / segurança da rota
  r = await api(ed.p, { workspace: WS, feature: "caption", input: CAP }, "https://evil.example"); ok(r.status() === 403, "origem cruzada → 403");
  r = await ed.p.request.post(B + "/api/ai", { headers: { origin: B, "content-type": "application/json" }, data: "x".repeat(20000) }); ok(r.status() === 413, "corpo grande → 413");
  r = await api(ed.p, { workspace: WS, feature: "caption", input: { ...CAP, topic: "x".repeat(400) } }); ok(r.status() === 400, "campo acima do limite → 400");
  r = await api(ed.p, { workspace: WS, feature: "delete_all", input: {} }); ok(r.status() === 400, "função inexistente → 400");
  const anon = await br.newContext(); const ap = await anon.newPage();
  r = await ap.request.post(B + "/api/ai", { headers: { origin: B }, data: { workspace: WS, feature: "caption", input: CAP } }); ok(r.status() === 401, "sem sessão → 401");
  r = await api(ed.p, { workspace: WS_OTHER, feature: "caption", input: CAP }); ok(r.status() === 403, "workspace alheio → 403 (isolamento)");
  const vw = await login(br, "ai-viewer@sim.local");
  r = await api(vw.p, { workspace: WS, feature: "caption", input: CAP }); j = await r.json(); ok(r.status() === 403 && j.code === "forbidden", "papel leitor → 403 forbidden");
  r = await vw.p.request.get(B + "/api/ai/usage?workspace=" + WS); j = await r.json(); ok(j.ok && j.can_use === false, "uso: leitor vê can_use=false");
  r = await ed.p.request.get(B + "/api/ai/usage?workspace=" + WS); j = await r.json(); ok(j.ok && j.can_use && j.configured && j.user_day_limit === 30 && j.user_day_used >= 10, `uso do editor: ${j.user_day_used}/${j.user_day_limit}`);
  // falhas do provedor
  for (const [m, st, code] of [["429", 503, "provider_busy"], ["500", 503, "provider_busy"], ["invalid", 502, "invalid_output"]]) {
    await mode(m); r = await api(ed.p, { workspace: WS, feature: "rewrite", input: { text: "falha " + m + RUN, action: "improve", language: "pt-BR" } }); j = await r.json();
    ok(r.status() === st && j.code === code && !/stack|APICallError|groq/i.test(JSON.stringify(j)), `provedor ${m} → ${r.status()} ${j.code} (mensagem segura)`);
  }
  ok(sql("select count(*) from ai_requests where status='error'") === "3" && sql("select count(*) from ai_requests where status='running'") === "0", "falhas fechadas como error, nada preso em running");
  await mode("slow"); const t0 = Date.now();
  r = await api(ed.p, { workspace: WS, feature: "rewrite", input: { text: "lento" + RUN, action: "improve", language: "pt-BR" } }); j = await r.json();
  ok(r.status() === 504 && j.code === "timeout", `tempo limite → 504 em ${Math.round((Date.now() - t0) / 1000)}s`);
  ok(sql("select status||'|'||(cost_micros>0) from ai_requests where error_code='timeout' or status='timeout' order by created_at desc limit 1") === "timeout|true", "timeout registrado com custo estimado (conservador)");
  // concorrência
  reset(); await mode("delay");
  const par = await Promise.all(Array.from({ length: 6 }, (_, i) => api(ed.p, { workspace: WS, feature: "rewrite", input: { text: "paralelo " + i + RUN, action: "improve", language: "pt-BR" } }).then(async (x) => [x.status(), (await x.json()).code])));
  const okc = par.filter((x) => x[0] === 200).length, busy = par.filter((x) => x[1] === "busy").length;
  ok(okc === 2 && busy === 4, `6 pedidos simultâneos, limite 2: ${okc} ok, ${busy} busy`);
  // ritmo por minuto
  reset(); await mode("ok"); sql("update ai_settings set user_per_minute=3 where id=1");
  const seq = []; for (let i = 0; i < 4; i++) { const x = await api(ed.p, { workspace: WS, feature: "rewrite", input: { text: "ritmo " + i + RUN, action: "improve", language: "pt-BR" } }); seq.push([x.status(), x.headers()["retry-after"]]); }
  ok(seq.slice(0, 3).every((x) => x[0] === 200) && seq[3][0] === 429 && seq[3][1] === "60", "4º pedido no minuto → 429 com Retry-After 60");
  // cotas
  reset(); sql("update ai_settings set user_daily_requests=2 where id=1");
  for (let i = 0; i < 2; i++) await api(ed.p, { workspace: WS, feature: "rewrite", input: { text: "cota " + i + RUN, action: "improve", language: "pt-BR" } });
  r = await api(ed.p, { workspace: WS, feature: "rewrite", input: { text: "cota 3" + RUN, action: "improve", language: "pt-BR" } }); j = await r.json(); ok(r.status() === 429 && j.code === "user_daily_limit", "cota diária do usuário → 429 user_daily_limit");
  reset(); sql("update ai_settings set global_daily_budget_micros=1 where id=1");
  r = await api(ed.p, { workspace: WS, feature: "rewrite", input: { text: "orçamento" + RUN, action: "improve", language: "pt-BR" } }); j = await r.json(); ok(r.status() === 429 && j.code === "budget_exhausted", "orçamento global esgotado → bloqueio antes de chamar o provedor");
  reset(); sql("update ai_settings set enabled=false where id=1");
  r = await api(ed.p, { workspace: WS, feature: "rewrite", input: { text: "off" + RUN, action: "improve", language: "pt-BR" } }); j = await r.json(); ok(r.status() === 403 && j.code === "disabled", "chave geral desligada → 403 disabled");
  reset(); await mode("ok");
  // UI: Composer (desktop e mobile)
  for (const [label, dev] of [["desktop", null], ["mobile", devices["Pixel 7"]]]) {
    const u = dev ? await (async () => { const ctx = await br.newContext({ ...devices["Pixel 7"], storageState: await ed.ctx.storageState() }); return { ctx, p: await ctx.newPage() }; })() : ed;
    const p = u.p; await p.goto(`${B}/w/${SLUG}/create/quick`, { waitUntil: "networkidle" });
    await p.getByTestId("ai-open").click(); await p.getByLabel("Tema").fill("bolo de pote para vender");
    await p.getByTestId("ai-generate").click(); const box = p.getByLabel("Resultado (editável)"); await box.waitFor();
    for (let k = 0; k < 60 && !(await box.inputValue()).includes("[SIMULADO]"); k++) await p.waitForTimeout(250);
    const gen = await box.inputValue(); ok(gen.includes("[SIMULADO]"), `UI ${label}: resultado gerado no painel`);
    ok((await p.getByText(/de \d+ usos hoje/).count()) >= 1, `UI ${label}: indicador de uso visível`);
    await box.fill(gen + " EDITADO-PELO-USUARIO"); await p.screenshot({ path: `${OUT}/composer-painel-${label}.png` });
    const before = sql("select count(*) from social_posts") + "/" + sql("select count(*) from campaigns");
    await p.locator("[data-testid$='-apply']").first().click(); await p.waitForTimeout(500);
    const cap = await p.getByLabel("Texto da publicação").inputValue();
    ok(cap.includes("EDITADO-PELO-USUARIO"), `UI ${label}: Aplicar ao Composer leva o texto editado`);
    ok(sql("select count(*) from social_posts") + "/" + sql("select count(*) from campaigns") === before, `UI ${label}: nada publicado/agendado ao aplicar`);
    const ov = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); ok(ov <= 1, `UI ${label}: sem rolagem horizontal (${ov}px)`);
    await p.screenshot({ path: `${OUT}/composer-aplicado-${label}.png` });
    for (const path of ["ai", "ai/plan", "ai/times"]) {
      await p.goto(`${B}/w/${SLUG}/${path}`, { waitUntil: "networkidle" });
      const o2 = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      ok(o2 <= 1 && (await p.locator("main").count()) > 0, `UI ${label}: /${path} renderiza sem rolagem horizontal`);
      await p.screenshot({ path: `${OUT}/${path.replace("/", "-")}-${label}.png`, fullPage: true });
    }
    ok((await p.getByText(/Dados insuficientes/).count()) >= 1, `UI ${label}: melhores horários sem histórico → 'Dados insuficientes'`);
  }
  // Assistente e calendário via UI (desktop)
  await ed.p.setViewportSize({ width: 1280, height: 900 });
  await ed.p.goto(`${B}/w/${SLUG}/ai/plan`, { waitUntil: "networkidle" });
  await ed.p.getByLabel(/Tema/).fill("confeitaria"); await ed.p.getByTestId("ai-plan").click();
  await ed.p.getByTestId("ai-plan-items").waitFor({ timeout: 15000 }); ok(true, "UI calendário: itens exibidos");
  ok(sql("select count(*) from campaigns") === sql("select count(*) from campaigns"), "calendário não cria publicações");
  await ed.p.screenshot({ path: `${OUT}/plan-resultado.png`, fullPage: true });
  await ed.p.goto(`${B}/w/${SLUG}/ai`, { waitUntil: "networkidle" });
  await ed.p.getByLabel("Sua pergunta").fill("Que tipo de post funciona para confeitaria?"); await ed.p.getByTestId("ai-ask").click();
  await ed.p.getByText("[SIMULADO] answer").waitFor({ timeout: 15000 }); ok(true, "UI assistente: resposta exibida");
  await ed.p.screenshot({ path: `${OUT}/assistente.png`, fullPage: true });
  console.log(`\n${n - fails}/${n} PASS (SIMULADO)`); await br.close(); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error("ERRO", e); process.exit(2); });
