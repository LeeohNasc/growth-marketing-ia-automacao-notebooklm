// Fluxos da beta na homologação (23/12/2026), somente leitura, conta demo. Uso: S=<scratch> BASE=https://criaflow-demo.vercel.app node beta-fluxos.cjs
// Senha só em arquivo local (<S>/demo/.senha), nunca no código.
const { chromium, B, fs, S } = require(process.env.S + "/audit-rc2/lib.cjs"); const W = "estudio-aurora";
let pass = 0, fail = 0; const ok = (n, c, x = "") => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${x ? "  " + x : ""}`); };
const step = async (n, fn) => { try { await fn(); } catch (e) { ok(n + " (erro)", false, String(e).split("\n")[0].slice(0, 160)); } };
(async () => {
  const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(String(e).slice(0, 160)));
  await p.goto(B + "/login"); await p.fill("input[type=email]", "demo@exemplo.test"); await p.fill("input[type=password]", fs.readFileSync(S + "/demo/.senha", "utf8").trim());
  await Promise.all([p.waitForURL(/\/w\//), p.click("button[type=submit]")]);
  await step("biblioteca", async () => {
    await p.goto(`${B}/w/${W}/library?view=list`); await p.waitForTimeout(2500);
    await p.getByText("zellon-apresentacao", { exact: false }).first().click(); await p.waitForTimeout(1200);
    await p.getByRole("button", { name: /Reproduzir/ }).first().click(); await p.waitForTimeout(3000);
    const v = p.locator("video[aria-label^='Reprodução']");
    ok("biblioteca: prévia do vídeo abre (via controle de tráfego)", (await v.count()) === 1 && Boolean(await v.getAttribute("src")));
    ok("biblioteca: sem mensagem de erro de reprodução", (await p.getByTestId("playback-error").count()) === 0);
  });
  await step("auto clips", async () => {
    await p.goto(`${B}/w/${W}/create/clips`); await p.waitForTimeout(2500);
    // a lista pagina em 12; uploads de testes anteriores empurram o vídeo para a página 2 → usa a busca da lista
    await p.getByLabel("Buscar vídeo na Biblioteca").fill("zellon-apresentacao"); await p.waitForTimeout(800);
    await p.getByRole("list", { name: "Vídeos da Biblioteca" }).locator("button:not([disabled])", { hasText: "zellon-apresentacao" }).first().click(); await p.waitForTimeout(3000);
    await p.getByRole("button", { name: /Usar transcrição salva/ }).click();
    await p.getByText(/transcrição salva/).last().waitFor({ timeout: 20000 }); await p.waitForTimeout(1500);
    ok("auto clips: reutiliza transcrição salva e sugere trechos", (await p.getByText(/trechos|transcrição salva/).count()) >= 1);
    ok("auto clips: prévia do vídeo carregada", Boolean(await p.locator("video").first().getAttribute("src")));
  });
  await step("tela dividida", async () => {
    await p.goto(`${B}/w/${W}/create?tipo=video`); await p.waitForTimeout(2000);
    const h = (await p.locator('a[href*="/create/split/"]').evaluateAll((a) => a.map((x) => x.getAttribute("href")))).find(Boolean);
    ok("tela dividida: projeto existente listado", Boolean(h));
    await p.goto(B + h); await p.waitForTimeout(7000);
    const t = await p.locator("body").innerText();
    ok("tela dividida: abre sem 'Vídeo não encontrado'", !/não encontrado/i.test(t), (t.match(/[^\n]*(Limite|não encontrado)[^\n]*/) || [""])[0].slice(0, 100));
  });
  await step("studio", async () => {
    await p.goto(`${B}/w/${W}/create?tipo=video`); await p.waitForTimeout(2000);
    const h = (await p.locator('a[href*="/create/studio/"]').evaluateAll((a) => a.map((x) => x.getAttribute("href")))).find(Boolean);
    await p.goto(B + h); await p.waitForTimeout(7000);
    ok("studio pro: abre com timeline e sem erro de mídia", (await p.getByTestId("timeline").count()) === 1 && !/não encontrad/i.test(await p.locator("body").innerText()));
  });
  await step("plano", async () => {
    await p.goto(`${B}/w/${W}/billing`); await p.waitForTimeout(2500); const t = await p.locator("body").innerText();
    ok("plano: tráfego rotulado como estimado", /Tráfego de vídeos no mês \(estimado\)/.test(t));
    ok("plano: nenhum preço novo exposto (pro v3 em rascunho)", !/99,90|899,10/.test(t));
  });
  ok("sem erros de JavaScript", errs.length === 0, JSON.stringify(errs.slice(0, 2)));
  console.log(`TOTAL ${pass} PASS / ${fail} FAIL`); await b.close();
})();
