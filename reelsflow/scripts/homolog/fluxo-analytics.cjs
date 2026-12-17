// Homologação de Resultados (analytics de conteúdo) no NAVEGADOR (app real + Supabase local). Métricas fictícias.
// Variáveis: APP, SENHA, AXE_FILE, OUT. Sai 1 se algo falhar.
const { chromium } = require("@playwright/test");
const fs = require("fs");
const { APP, SENHA, AXE_FILE, OUT } = process.env;
const AXE = fs.readFileSync(AXE_FILE, "utf8");
let falhas = 0;
const ok = (c, m) => { console.log((c ? "✓ " : "✗ ") + m); if (!c) falhas++; };
async function axe(p, rotulo) {
  await p.addScriptTag({ content: AXE });
  const v = await p.evaluate(async () => (await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] } })).violations.map((x) => `${x.id}(${x.nodes.length})`));
  ok(v.length === 0, `acessibilidade (axe) ${rotulo}: ${v.length ? v.join(",") : "0 violações"}`);
}
async function entrar(b, email) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  await p.goto(`${APP}/login`);
  await p.getByLabel("E-mail").fill(email);
  await p.getByLabel("Senha").fill(SENHA);
  await p.getByRole("button", { name: "Entrar" }).click();
  await p.waitForURL(/\/w(\/|$)/, { timeout: 20000 });
  return p;
}
const semRolagem = (p) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
(async () => {
  const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const p = await entrar(b, "homolog-a@exemplo.test");
  const erros = [];
  p.on("pageerror", (e) => erros.push(String(e)));
  const base = `${APP}/w/homolog-a`;

  // 1. Início: card de desempenho com números reais do período (fictícios aqui)
  await p.goto(`${base}/overview`, { waitUntil: "networkidle" });
  const card = p.locator("[aria-labelledby=perf-card-title]");
  ok(await card.isVisible(), "Início: card Desempenho dos Conteúdos");
  const textoCard = await card.innerText();
  ok(/Visualizações/.test(textoCard) && /\d/.test(textoCard), "Início: ganho de visualizações no período aparece");
  ok(!/999\.999|77\.777/.test(textoCard), "Início: números do outro cliente não aparecem");
  await p.screenshot({ path: `${OUT}/1-inicio.png`, fullPage: true });

  // 2. Resultados: visão geral
  await p.goto(`${base}/analytics`, { waitUntil: "networkidle" });
  ok(await p.getByRole("heading", { level: 1, name: "Resultados" }).isVisible(), "Resultados: título");
  ok((await p.locator('nav [aria-current="page"]', { hasText: "Resultados" }).count()) >= 1, "Resultados: aba ativa no menu");
  ok(await p.getByRole("heading", { name: /Resultado no período/ }).isVisible(), "visão geral: resultado no período");
  ok(await p.getByRole("heading", { name: "Operação das publicações" }).isVisible(), "visão geral: operação das publicações mantida");
  ok(!(await p.content()).includes("999.999"), "visão geral: sem dados do outro cliente");
  await axe(p, "visão geral");
  await p.screenshot({ path: `${OUT}/2-visao-geral.png`, fullPage: true });

  // 3. Ranking
  await p.getByRole("link", { name: "Ranking de vídeos" }).click();
  await p.waitForURL(/tab=ranking/);
  await p.waitForLoadState("networkidle");
  const linksVideo = p.locator('a[href*="/analytics/videos/"]');
  ok((await linksVideo.count()) >= 3, `ranking: lista os 3 vídeos de A (${await linksVideo.count()} links)`);
  await axe(p, "ranking");
  await p.screenshot({ path: `${OUT}/3-ranking.png`, fullPage: true });

  // 4. Análise individual de um vídeo
  const href = await linksVideo.first().getAttribute("href");
  await p.goto(`${APP}${href}`, { waitUntil: "networkidle" });
  ok(await p.getByText("Métricas acumuladas").isVisible(), "vídeo: métricas acumuladas");
  ok(await p.getByText("Histórico diário").isVisible(), "vídeo: histórico diário");
  await axe(p, "análise individual");
  await p.screenshot({ path: `${OUT}/4-video.png`, fullPage: true });
  const videoUrl = p.url();

  // 5. Métrica ausente não vira zero (post HOMOLOGA2 sem comentários)
  await p.goto(`${base}/analytics?tab=ranking&days=30`, { waitUntil: "networkidle" });
  ok((await p.getByText("Indisponível").count()) + (await p.getByText("—").count()) > 0, "métrica ausente aparece como Indisponível/—, não zero");

  // 6. Insights com IA: não finge funcionar
  await p.goto(`${base}/analytics?tab=insights`, { waitUntil: "networkidle" });
  const insights = await p.locator("main").innerText();
  ok(/autoriza|indispon|em breve|não está ativ/i.test(insights), "Insights com IA: aviso honesto, sem conteúdo gerado");

  // 7. Responsividade e tema escuro
  for (const w of [390, 320]) {
    await p.setViewportSize({ width: w, height: 800 });
    for (const [rotulo, url] of [["visão geral", `${base}/analytics`], ["ranking", `${base}/analytics?tab=ranking`], ["vídeo", videoUrl]]) {
      await p.goto(url, { waitUntil: "networkidle" });
      const o = await semRolagem(p);
      ok(o <= 0, `${w}px ${rotulo}: sem rolagem horizontal (${o}px)`);
    }
    await p.screenshot({ path: `${OUT}/5-resultados-${w}.png`, fullPage: true });
  }
  await p.setViewportSize({ width: 1280, height: 900 });
  await p.emulateMedia({ colorScheme: "dark" });
  await p.goto(`${base}/analytics`, { waitUntil: "networkidle" });
  await axe(p, "visão geral, tema escuro");
  await p.screenshot({ path: `${OUT}/6-escuro.png`, fullPage: true });

  // 8. Isolamento: B não abre o vídeo de A
  const pb = await entrar(b, "homolog-b@exemplo.test");
  const r = await pb.goto(videoUrl);
  ok(r.status() === 404 || !/homolog-a/.test(pb.url()), `isolamento: B não abre o vídeo de A (HTTP ${r.status()})`);
  const r2 = await pb.goto(videoUrl.replace("homolog-a", "homolog-b"));
  ok(r2.status() === 404 || (await pb.getByText("Histórico diário").count()) === 0, `isolamento: id do post de A no workspace de B (HTTP ${r2.status()})`);

  ok(erros.length === 0, `sem erros de JavaScript${erros.length ? ": " + erros.join(" | ") : ""}`);
  await b.close();
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error("✗ fluxo interrompido:", e.message); process.exit(1); });
