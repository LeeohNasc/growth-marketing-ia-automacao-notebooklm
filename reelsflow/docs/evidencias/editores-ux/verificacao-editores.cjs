// v4 (22/12/2026): 66 = v3 + aba Legendas da Tela Dividida (só abre a aba, não liga nada).
// v3 (22/12/2026): 65 = v2 + 2 do botão "Usar transcrição salva" (disponibilidade antes do clique; reuso sem chamar a API).
// v2 (22/12/2026): 63 verificações = as 61 de 2be6414 (uma atualizada para a 5.4 P3) + 2 novas (ordem do Início e
// Zonas seguras na linha dos controles da prévia 9:16). Credencial FORA do código: DEMO_EMAIL e SENHA_FILE (arquivo local,
// nunca versionado); BASE escolhe o ambiente (padrão no lib). Uso: S=<scratch> [BASE=…] [DEMO_EMAIL=…] [SENHA_FILE=…] node verificacao-editores.cjs
// Verificações dos editores refatorados na homologação. Só leitura: navega, clica em controles de navegação
// (abas, Exportar que só rola/foca, alças por teclado) e não salva nada (o título não é alterado).
const { chromium, B, fs, S } = require(process.env.S + "/audit-rc2/lib.cjs");
const W = process.env.WS || "estudio-aurora";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { cond ? pass++ : fail++; console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`); };
async function login(browser, viewport) {
  const ctx = await browser.newContext({ viewport, timezoneId: "America/Sao_Paulo" });
  const p = await ctx.newPage();
  await p.goto(B + "/login"); await p.fill("input[type=email]", process.env.DEMO_EMAIL || "demo@exemplo.test");
  await p.fill("input[type=password]", fs.readFileSync(process.env.SENHA_FILE || S + "/demo/.senha", "utf8").trim());
  await Promise.all([p.waitForURL(/\/w\//), p.click("button[type=submit]")]);
  return { p, ctx };
}
const focusedInfo = (p) => p.evaluate(() => { const a = document.activeElement; return a ? { id: a.id, tag: a.tagName, closestId: a.closest("[id]")?.id ?? "", text: (a.textContent || "").slice(0, 40) } : null; });
(async () => {
  const browser = await chromium.launch();
  const { p, ctx } = await login(browser, { width: 1440, height: 900 });
  const errors = []; p.on("pageerror", (e) => errors.push(String(e).slice(0, 160)));
  // Início: métricas antes de "Precisa da sua ação" e de "Próximos 7 dias" (ordem de 21/12/2026)
  {
    await p.goto(`${B}/w/${W}/overview`, { waitUntil: "networkidle" }); await p.waitForTimeout(1500);
    const tops = await p.evaluate(() => { const y = (s) => { const e = document.querySelector(s); return e ? e.getBoundingClientRect().top + scrollY : null; };
      return { kpi: y("section[aria-label=Indicadores]"), perf: [...document.querySelectorAll("h2")].map((h) => h.textContent.trim() === "Desempenho" ? h.getBoundingClientRect().top + scrollY : null).find((v) => v != null) ?? null, att: y("#att-title"), week: y("#week-title") }; });
    const after = [tops.att, tops.week].filter((v) => v != null);
    ok("início: métricas e Desempenho antes dos alertas e dos próximos 7 dias", tops.kpi != null && tops.perf != null && after.every((v) => v > tops.perf && v > tops.kpi), JSON.stringify(tops));
  }
  const hrefs = {};
  for (const [k, q, re] of [["studio", "video", "/create/studio/"], ["split", "split", "/create/split/"], ["card", "card", "/create/editorial/"]]) {
    await p.goto(`${B}/w/${W}/create?tipo=${q}`, { waitUntil: "networkidle" });
    hrefs[k] = await p.locator(`a[href*="${re}"]`).first().getAttribute("href").catch(() => null);
  }
  hrefs.clips = `/w/${W}/create/clips`;

  for (const [k, href] of Object.entries(hrefs)) {
    if (!href) { ok(`${k}: projeto de exemplo encontrado`, false); continue; }
    await p.goto(B + href, { waitUntil: "networkidle" }); await p.waitForTimeout(2000);
    const sb = await p.locator("aside[data-collapsed]").first().getAttribute("data-collapsed").catch(() => null);
    ok(`${k}: menu principal recolhido ao entrar`, sb === "true", `data-collapsed=${sb}`);
    const m = await p.evaluate(() => ({ docScroll: document.documentElement.scrollHeight - innerHeight, hx: document.documentElement.scrollWidth - innerWidth }));
    ok(`${k}: sem rolagem da página em 1440×900`, m.docScroll <= 0 && m.hx <= 0, JSON.stringify(m));
    ok(`${k}: botão voltar no cabeçalho`, (await p.locator("header a[aria-label]").first().count()) === 1);
    ok(`${k}: título h1 do editor`, (await p.locator("h1").count()) >= 1);
  }

  // Editor de vídeo
  if (hrefs.studio) {
    await p.goto(B + hrefs.studio, { waitUntil: "networkidle" }); await p.waitForTimeout(1500);
    ok("studio: campo Nome do projeto no cabeçalho", await p.locator("header").getByRole("textbox", { name: "Nome do projeto" }).isVisible());
    ok("studio: estado de salvamento visível", await p.locator("header [role=status]").isVisible());
    ok("studio: desfazer/refazer no cabeçalho", (await p.locator("header").getByRole("button", { name: /Desfazer|Refazer/ }).count()) === 2);
    ok("studio: 4 ferramentas (Mídia/Áudio/Texto/Legendas)", (await p.getByRole("tablist", { name: "Ferramentas" }).getByRole("tab").count()) === 4);
    const seps = await p.getByRole("separator").evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => e.getAttribute("aria-label")));
    ok("studio: alças de redimensionar (ferramentas, propriedades, linha do tempo)", seps.length >= 3, JSON.stringify(seps));
    // recolhe Propriedades e usa Exportar: deve reabrir e focar a exportação
    const toggle = p.getByRole("button", { name: /Recolher Propriedades/ });
    if (await toggle.count()) await toggle.click();
    ok("studio: Propriedades recolhe", !(await p.locator("#exportar").isVisible()));
    await p.locator("header").getByRole("button", { name: "Exportar", exact: true }).click(); await p.waitForTimeout(800);
    const f = await focusedInfo(p);
    ok("studio: Exportar reabre o painel e foca a exportação", (await p.locator("#exportar").isVisible()) && f?.id === "exportar", JSON.stringify(f));
    const tl = p.getByRole("separator", { name: "Ajustar altura da linha do tempo" });
    const v0 = Number(await tl.getAttribute("aria-valuenow")); await tl.focus(); await p.keyboard.press("ArrowUp"); await p.waitForTimeout(200);
    const v1 = Number(await tl.getAttribute("aria-valuenow"));
    ok("studio: linha do tempo redimensiona pelo teclado", v1 !== v0, `${v0}→${v1}`);
    await p.keyboard.press("ArrowDown");
    const cv = await p.getByTestId("studio-preview").boundingBox();
    ok("studio: prévia ampla (altura ≥ 50% da janela)", cv && cv.height >= 450, JSON.stringify(cv && { w: Math.round(cv.width), h: Math.round(cv.height) }));
    // 9:16: "Zonas seguras" fica na linha dos controles (play/Dividir), não numa linha própria que encolhe a prévia.
    const sz = await p.getByTestId("studio-safe-zones-toggle").boundingBox().catch(() => null);
    const dv = await p.getByRole("button", { name: "Dividir", exact: true }).first().boundingBox().catch(() => null);
    ok("studio: Zonas seguras na linha dos controles da prévia", Boolean(sz && dv && Math.abs((sz.y + sz.height / 2) - (dv.y + dv.height / 2)) <= 24 && sz.y >= cv.y + cv.height), JSON.stringify({ sz: sz && Math.round(sz.y), dividir: dv && Math.round(dv.y) }));
  }

  // Tela dividida
  if (hrefs.split) {
    await p.goto(B + hrefs.split, { waitUntil: "networkidle" }); await p.waitForTimeout(2000);
    const tabs = await p.getByRole("tablist").first().getByRole("tab").allTextContents();
    ok("split: abas Fontes/Enquadramento/Trechos/Áudio", ["Fontes", "Enquadramento", "Trechos", "Áudio"].every((t) => tabs.some((x) => x.includes(t))), JSON.stringify(tabs));
    // Miniaturas só existem quando há vídeo escolhido: procura um projeto de exemplo com as duas fontes definidas.
    let thumbs = 0, decoded = 0;
    const all = await (async () => { await p.goto(`${B}/w/${W}/create?tipo=split`, { waitUntil: "networkidle" }); return [...new Set(await p.locator('a[href*="/create/split/"]').evaluateAll((a) => a.map((x) => x.getAttribute("href"))))]; })();
    for (const h of all.slice(0, 6)) {
      await p.goto(B + h, { waitUntil: "networkidle" }); await p.waitForTimeout(5000);
      thumbs = await p.locator("[data-testid^=split-source-] video").count();
      if (thumbs) { decoded = await p.locator("[data-testid^=split-source-] video").evaluateAll((vs) => vs.filter((v) => v.readyState >= 2 && v.videoWidth > 0).length); hrefs.split = h; break; }
    }
    ok("split: miniaturas reais dos vídeos selecionados", thumbs === 2 && decoded === 2, `miniaturas=${thumbs} decodificadas=${decoded}`);
    await p.getByRole("tab", { name: "Legendas" }).click().catch(() => {}); await p.waitForTimeout(500);
    ok("split: aba Legendas com opção de legendas automáticas", await p.getByTestId("split-captions-on").isVisible().catch(() => false));
    await p.getByRole("tab", { name: "Fontes" }).click().catch(() => {});
    ok("split: Trocar posição disponível", (await p.getByRole("button", { name: /Trocar posição/ }).count()) >= 1);
    ok("split: Gerar vídeo final sempre visível", await p.getByRole("heading", { name: "Gerar vídeo final" }).isVisible());
    await p.locator("header").getByRole("button", { name: "Exportar", exact: true }).click(); await p.waitForTimeout(600);
    const f = await focusedInfo(p);
    ok("split: Exportar leva o foco à geração", f?.closestId === "gerar", JSON.stringify(f));
    const cv = await p.locator("canvas").first().boundingBox();
    ok("split: prévia vertical ampla (altura ≥ 50% da janela)", cv && cv.height >= 450, JSON.stringify(cv && { w: Math.round(cv.width), h: Math.round(cv.height) }));
    ok("split: play/tempo abaixo da prévia", (await p.getByRole("button", { name: /Reproduzir|Pausar/ }).count()) >= 1);
  }

  // Auto Clips
  {
    await p.goto(`${B}/w/${W}/create/clips`, { waitUntil: "networkidle" }); await p.waitForTimeout(1500);
    const steps = p.getByRole("navigation", { name: "Etapas do Auto Clips" });
    ok("clips: 4 etapas", (await steps.locator("li").count()) === 4);
    const locked = await steps.getByText("(bloqueada)").count();
    ok("clips: etapas sem vídeo aparecem bloqueadas", locked >= 2, `bloqueadas=${locked}`);
    // 5.4 P3: nenhum vídeo vem escolhido ao abrir (antes o 1º era pré-selecionado); a escolha é sempre explícita.
    ok("clips: nenhum vídeo pré-selecionado ao abrir", (await p.getByTestId("clips-selected").count()) === 0, `selecionados=${await p.getByTestId("clips-selected").count()}`);
    ok("clips: YouTube rotulado como referência", (await p.getByText("YouTube (referência)").count()) >= 1);
    ok("clips: Enviar com limite real de 50 MB", (await p.getByText(/até 50 MB/).count()) >= 1);
    // Primeiro vídeo PRONTO (itens ainda em "Analisando…" ficam desabilitados e não são escolhíveis).
    const first = p.getByRole("list", { name: "Vídeos da Biblioteca" }).locator("button:not([disabled])").first();
    if (await first.count()) {
      await first.click(); await p.waitForTimeout(2500);
      const sel = p.getByTestId("clips-selected");
      const selId = await sel.first().getAttribute("data-media-id").catch(() => null);
      ok("clips: só o vídeo escolhido aparece selecionado", (await sel.count()) === 1 && Boolean(selId), `media=${selId ? "sim" : "não"}`);
      const src = await p.locator("video").first().evaluate((v) => Boolean(v.currentSrc || v.getAttribute("src")));
      ok("clips: prévia do vídeo selecionado carregada", src);
      ok("clips: Transcrever áudio disponível", await p.getByRole("button", { name: /^Transcrever (áudio|de novo)$/ }).isEnabled());
      // Disponibilidade da transcrição salva aparece ANTES do clique e é coerente com o botão.
      const info = p.getByTestId("clips-saved-info");
      await p.waitForFunction(() => !/Procurando/.test(document.querySelector("[data-testid=clips-saved-info]")?.textContent || "x"), null, { timeout: 15000 }).catch(() => {});
      const infoTxt = (await info.textContent().catch(() => "")) || ""; const savedOn = await p.getByTestId("clips-use-saved").isEnabled().catch(() => false);
      ok("clips: disponibilidade da transcrição salva indicada antes do clique", savedOn ? /trechos/.test(infoTxt) : /ainda não tem transcrição salva/.test(infoTxt), `${savedOn ? "com" : "sem"}: ${infoTxt.slice(0, 60)}`);
      // Reuso: num vídeo COM transcrição salva, "Usar transcrição salva" carrega sem chamar a API de transcrição (sem custo de IA).
      let reused = null; const calls = []; p.on("request", (r) => { if (r.url().includes("/api/studio/transcribe")) calls.push(r.url()); });
      const vids = p.getByRole("list", { name: "Vídeos da Biblioteca" }).locator("button:not([disabled])");
      for (let i = 0, n = Math.min(await vids.count(), 12); i < n && reused === null; i++) {
        await vids.nth(i).click(); await p.waitForTimeout(1500);
        await p.waitForFunction(() => !/Procurando/.test(document.querySelector("[data-testid=clips-saved-info]")?.textContent || "x"), null, { timeout: 15000 }).catch(() => {});
        if (await p.getByTestId("clips-use-saved").isEnabled().catch(() => false)) { await p.getByTestId("clips-use-saved").click(); await p.waitForTimeout(1500); reused = (await p.getByText(/transcrição salva/).count()) >= 1; }
      }
      ok("clips: transcrição salva reutilizada sem chamar a API", reused === true && calls.length === 0, `reuso=${reused} chamadas=${calls.length}`);
      ok("clips: Importar SRT/VTT disponível", (await p.getByText("Importar SRT/VTT").count()) >= 1);
      ok("clips: etapa Gerar cortes bloqueada sem momentos", await p.getByTestId("clips-step-generate").evaluate((f) => f.disabled === true));
    } else ok("clips: Biblioteca de exemplo tem vídeo", false);
  }

  // Card Editorial: barra superior
  if (hrefs.card) {
    await p.goto(B + hrefs.card, { waitUntil: "networkidle" }); await p.waitForTimeout(1500);
    ok("card: título interno no cabeçalho", await p.locator("header").getByRole("textbox", { name: "Título interno" }).isVisible());
    const btns = await p.locator("header").getByRole("button").allTextContents();
    ok("card: salvar e renderizar na barra superior", btns.some((t) => /Salvar/.test(t)) && btns.some((t) => /Renderizar|Gerar/.test(t)), JSON.stringify(btns.map((t) => t.trim()).filter(Boolean)));
  }

  // Teclado: "Pular para o conteúdo" leva ao editor; os 3 primeiros controles do editor têm foco visível
  // (estilo com foco ≠ estilo sem foco: anel/contorno realmente desenhado, não só uma sombra transparente).
  for (const [k, href] of Object.entries(hrefs)) {
    if (!href) continue;
    await p.goto(B + href, { waitUntil: "networkidle" }); await p.waitForTimeout(800);
    await p.keyboard.press("Tab"); await p.keyboard.press("Enter"); await p.waitForTimeout(200);
    const seen = [];
    for (let i = 0; i < 3; i++) {
      await p.keyboard.press("Tab");
      seen.push(await p.evaluate(() => {
        const a = document.activeElement; if (!a || a === document.body) return null;
        const st = () => { const s = getComputedStyle(a); return `${s.boxShadow}|${s.outlineStyle}|${s.outlineWidth}|${s.outlineColor}`; };
        const on = st(), fv = a.matches(":focus-visible"); a.blur(); const off = st(); a.focus();
        return { label: (a.getAttribute("aria-label") || a.textContent || "").trim().slice(0, 24), inMain: !!a.closest("main"), fv, ring: on !== off };
      }));
    }
    ok(`${k}: Pular para o conteúdo leva ao editor e o foco é visível`, seen.every((x) => x && x.inMain && x.fv && x.ring), JSON.stringify(seen.map((x) => x && `${x.label}:${x.inMain ? "main" : "fora"}:${x.ring ? "anel" : "sem anel"}`)));
  }
  // Botão flutuante do assistente não cobre nenhum controle dos editores (desktop)
  for (const [w, h] of [[1366, 768], [1440, 900], [1920, 1080]]) {
    await p.setViewportSize({ width: w, height: h });
    for (const [k, href] of Object.entries(hrefs)) {
      if (!href) continue;
      await p.goto(B + href, { waitUntil: "networkidle" }); await p.waitForTimeout(2500);
      const hit = await p.evaluate(() => {
        const b = document.querySelector("[data-testid=assistant-launcher]"); if (!b) return "sem botão";
        const r = b.getBoundingClientRect();
        const cs = [...document.querySelectorAll("button, a[href], input, select, textarea, [role=button], [role=separator]")].filter((c) => c !== b);
        const over = cs.filter((c) => { const q = c.getBoundingClientRect(); return q.width && q.height && getComputedStyle(c).visibility !== "hidden" && q.left < r.right && q.right > r.left && q.top < r.bottom && q.bottom > r.top; });
        return over.map((c) => (c.getAttribute("aria-label") || c.textContent || c.tagName).trim().slice(0, 30));
      });
      ok(`assistente não cobre controles: ${k} ${w}×${h}`, Array.isArray(hit) && hit.length === 0, JSON.stringify(hit));
    }
  }
  await p.setViewportSize({ width: 1440, height: 900 });
  ok("sem erros de página (JS)", errors.length === 0, errors.slice(0, 3).join(" | "));
  console.log(`\n${pass} PASS / ${fail} FAIL`);
  await ctx.close(); await browser.close();
})();
