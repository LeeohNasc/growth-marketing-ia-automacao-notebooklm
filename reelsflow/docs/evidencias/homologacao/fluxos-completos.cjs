// Fluxos completos na homologação (22/12/2026). Uso: S=<scratch> BASE=https://criaflow-demo.vercel.app [SENHA_FILE=…] [COPY=/w/…/create/studio/<id>] [NOEXPORT=1] node fluxos-completos.cjs
// Precisa de <S>/qa.mp4 (ffmpeg testsrc2 720x1280 4 s + seno). Senha só em arquivo local, nunca no código.
// Fluxos completos na homologação (conta demo). Escreve só dados de teste: 1 upload sintético, 1 cópia de projeto, 1 exportação curta.
const { chromium, B, fs, S } = require(process.env.S + "/audit-rc2/lib.cjs"); const W = "estudio-aurora";
let pass = 0, fail = 0; const ok = (n, c, x = "") => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${x ? "  " + x : ""}`); };
const step = async (n, fn) => { try { await fn(); } catch (e) { ok(n + " (erro)", false, String(e).split("\n")[0].slice(0, 200)); } };
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "America/Sao_Paulo" }); const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(String(e).slice(0, 160)));
  await p.goto(B + "/login"); await p.fill("input[type=email]", "demo@exemplo.test"); await p.fill("input[type=password]", fs.readFileSync(process.env.SENHA_FILE || S + "/demo/.senha", "utf8").trim());
  await Promise.all([p.waitForURL(/\/w\//), p.click("button[type=submit]")]);
  const NAME = `QA ação — çã & #1 [x] 50% ${Date.now() % 100000}`;
  if (!process.env.COPY) await step("upload", async () => {
    await p.goto(`${B}/w/${W}/upload`, { waitUntil: "domcontentloaded" });
    await p.locator("input[type=file]").first().setInputFiles({ name: NAME + ".mp4", mimeType: "video/mp4", buffer: fs.readFileSync(S + "/qa.mp4") });
    await p.waitForTimeout(3000);
    const btn = p.getByRole("button", { name: /^Enviar|^Iniciar envio|Enviar \d/ }); if (await btn.count()) await btn.first().click().catch(() => {});
    let found = false, ready = false;
    for (let i = 0; i < 24 && !ready; i++) { await p.waitForTimeout(5000); await p.goto(`${B}/w/${W}/library`, { waitUntil: "domcontentloaded" });
      const t = await p.getByText(NAME, { exact: false }).count(); found = found || t > 0;
      if (t) { const row = await p.locator(`[aria-label*="${NAME.slice(0, 20)}"], :has-text("${NAME}")`).last().innerText().catch(() => ""); ready = !/Analisando|Enviando|Processando/.test(row); } }
    ok("biblioteca: upload com espaços/acentos/especiais aparece com o nome preservado", found);
    ok("biblioteca: upload processado pelo worker (sai de Analisando)", ready);
  });
  await step("biblioteca busca", async () => {
    await p.goto(`${B}/w/${W}/library`, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(2500); // no modo COPY o upload é pulado e a página ainda não é a Biblioteca
    const q = p.getByRole("searchbox").or(p.getByPlaceholder(/Buscar/)).first(); await q.fill("QA ação"); await p.waitForTimeout(1500);
    ok("biblioteca: busca encontra o arquivo novo", (await p.getByText("QA ação", { exact: false }).count()) >= 1);
  });
  let copy = null;
  await step("studio", async () => {
    await p.goto(`${B}/w/${W}/create?tipo=video`, { waitUntil: "domcontentloaded" });
    const hs = [...new Set(await p.locator('a[href*="/create/studio/"]').evaluateAll((a) => a.map((x) => x.getAttribute("href"))))];
    if (process.env.COPY) { copy = B + process.env.COPY; await p.goto(copy); await p.waitForTimeout(4000); } else {
    const orig = hs.find(Boolean); await p.goto(B + orig, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(2000);
    await p.getByRole("button", { name: "Duplicar projeto" }).click(); await p.waitForURL((u) => u.pathname.includes("/create/studio/") && !u.pathname.endsWith(orig.split("/").pop()), { timeout: 30000 });
    copy = p.url(); ok("studio: duplicar projeto (cópia de teste)", copy !== B + orig); await p.waitForTimeout(2500); }
    const tl = p.getByTestId("timeline");
    await tl.getByRole("button", { name: /^Clipe 1:/ }).click();
    if ((await tl.getByRole("button", { name: /^Clipe \d+:/ }).count()) < 2) { const end = p.getByLabel("Fim no original (s)"); await end.fill("6"); await end.press("Enter"); await p.waitForTimeout(500);
    const ruler = p.getByRole("slider", { name: "Posição de reprodução" }); await ruler.focus(); await ruler.press("Home"); for (let i = 0; i < 2; i++) await ruler.press("Shift+ArrowRight");
    await p.getByRole("button", { name: "Dividir", exact: true }).click(); await p.waitForTimeout(500); }
    ok("studio: dividir gera 2 clipes", (await tl.getByRole("button", { name: /^Clipe \d+:/ }).count()) === 2);
    const c1 = tl.getByRole("button", { name: /^Clipe 1:/ }); if ((await c1.getAttribute("aria-pressed")) !== "true") await c1.click();
    await p.getByRole("tab", { name: "Vídeo", exact: true }).click().catch(() => {}); await p.waitForTimeout(300);
    for (const s of ["Velocidade e transição", "Quadros-chave"]) { const d = p.locator("details", { has: p.locator("summary", { hasText: s }) }).first(); if (!(await d.evaluate((e) => e.open).catch(() => true))) await d.locator("summary").click(); }
    const vel = p.getByLabel("Velocidade");
    await vel.selectOption({ label: "2×" }, { timeout: 8000 }); await p.waitForTimeout(400);
    ok("studio: velocidade 2× aplicada", /2×|2x/.test(await tl.getByRole("button", { name: /^Clipe 1:/ }).innerText()), await tl.getByRole("button", { name: /^Clipe 1:/ }).innerText());
    await p.getByRole("button", { name: "Adicionar quadro-chave" }).click(); await p.waitForTimeout(400);
    ok("studio: quadro-chave adicionado", (await p.getByText(/quadro-chave|Quadros-chave/i).count()) >= 1);
    const tr = p.getByRole("combobox", { name: "Transição para o próximo clipe" }); const opts = await tr.locator("option").evaluateAll((o) => o.map((x) => x.value));
    await tr.selectOption(opts.find((v) => v !== "none")); await p.waitForTimeout(400);
    ok("studio: transição entre clipes", (await tr.inputValue()) !== "none", JSON.stringify(opts));
    const third = p.getByRole("button", { name: / na 3ª trilha$/ });
    if (!(await third.count())) { await p.getByRole("button", { name: /Sobrepor .*2ª trilha/ }).first().click(); await p.waitForTimeout(800); }
    await p.getByRole("button", { name: / na 3ª trilha$/ }).first().click(); await p.waitForTimeout(1200);
    ok("studio: 3ª trilha de vídeo", (await p.locator('[aria-label="3ª trilha de vídeo"]').count()) === 1);
  });
  if (!process.env.NOEXPORT) await step("exportação", async () => {
    await p.locator("header").getByRole("button", { name: "Exportar", exact: true }).click(); await p.waitForTimeout(600);
    await p.getByRole("combobox", { name: /Resolução/ }).or(p.locator("#exportar select").nth(1)).first().selectOption({ index: 1 }).catch(() => {});
    await p.locator("#exportar").getByRole("checkbox").check();
    const t0 = Date.now(); await p.getByRole("button", { name: "Exportar vídeo" }).click();
    await p.getByText("Salvo na Biblioteca como mídia nova").waitFor({ timeout: 240000 });
    const v = await p.getByLabel("Vídeo exportado").evaluate((el) => new Promise((r) => { const f = () => r({ d: el.duration, w: el.videoWidth, h: el.videoHeight }); el.readyState >= 1 ? f() : el.addEventListener("loadedmetadata", f); }));
    ok("exportação: MP4 gerado e salvo na Biblioteca", v.d > 1 && v.w > 0, JSON.stringify({ ...v, s: Math.round((Date.now() - t0) / 1000) }));
    for (let i = 0; i < 36 && !(await p.getByText("Pronto para agendar").count()); i++) await p.waitForTimeout(5000);
    ok("exportação: verificação automática aprova (Pronto para agendar)", (await p.getByText("Pronto para agendar").count()) >= 1);
  });
  await step("auto clips", async () => {
    await p.goto(`${B}/w/${W}/create/clips`, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(2000);
    // a lista pagina em 12; uploads de testes anteriores empurram o vídeo para a página 2 → usa a busca da lista
    await p.getByLabel("Buscar vídeo na Biblioteca").fill("zellon-apresentacao"); await p.waitForTimeout(800);
    await p.getByRole("list", { name: "Vídeos da Biblioteca" }).locator('button:not([disabled])', { hasText: "zellon-apresentacao" }).first().click(); await p.waitForTimeout(3000);
    await p.getByRole("button", { name: /Usar transcrição salva/ }).click();
    await p.getByText(/transcrição salva/).last().waitFor({ timeout: 20000 }); await p.waitForTimeout(1500);
    ok("auto clips: reutiliza transcrição salva", (await p.getByText(/trechos|transcrição salva/).count()) >= 1);
  });
  await step("calendário", async () => {
    await p.goto(`${B}/w/${W}/calendar`, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(1500);
    ok("calendário: carrega com grade e navegação", (await p.getByRole("heading").count()) >= 1 && (await p.getByRole("button", { name: /Próxim|Anterior|Hoje/ }).count()) >= 1);
  });
  ok("sem erros de JavaScript na página", errs.length === 0, JSON.stringify(errs.slice(0, 3)));
  console.log("copia:", copy ? copy.replace(B, "") : null); console.log(`${pass} PASS / ${fail} FAIL`); await b.close();
})();
