import { test, expect } from "@playwright/test";

test.describe("Studio workspace — timeline avançada", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/studio-workspace.html");
    await expect(page.getByTestId("timeline")).toBeVisible();
  });

  test("miniaturas reais das fontes, busca e faixa de legendas", async ({ page }) => {
    await expect(page.getByTestId("timeline-thumbnail")).toHaveCount(2, { timeout: 20_000 });
    await expect(page.getByTestId("timeline").getByRole("button", { name: /Legenda: Legenda de teste/ })).toBeAttached();
    const search = page.getByRole("textbox", { name: "Buscar vídeos da Biblioteca" });
    await search.fill("video vertical");
    await expect(page.getByRole("list", { name: "Vídeos da Biblioteca" }).getByRole("listitem")).toHaveCount(1);
    await search.fill("não existe");
    await expect(page.getByText("Nenhum vídeo encontrado.")).toBeVisible();
    await page.getByRole("button", { name: "Limpar busca" }).click();
    await expect(page.getByRole("list", { name: "Vídeos da Biblioteca" }).getByRole("listitem")).toHaveCount(2);
    await page.getByRole("button", { name: /Legenda: Legenda de teste/ }).click();
    await expect(page.getByRole("tab", { name: "Legendas" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("slider", { name: "Posição de reprodução" })).toHaveAttribute("aria-valuenow", "1");
  });

  test("formas de onda reais, fonte sem áudio e modo opcional", async ({ page }) => {
    const timeline = page.getByTestId("timeline");
    const toggle = page.getByRole("button", { name: "Ondas de áudio" });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(timeline.getByTestId("audio-waveform")).toHaveCount(0);
    await toggle.click();
    const canvas = timeline.getByTestId("audio-waveform");
    await expect(canvas).toHaveCount(1, { timeout: 30_000 });
    await expect(timeline.getByRole("button", { name: /Clipe 2:/ }).getByText("Sem áudio")).toBeVisible();
    await expect.poll(() => canvas.evaluate((el: HTMLCanvasElement) => {
      const pixels = el.getContext("2d")!.getImageData(0, 0, el.width, el.height).data;
      return pixels.some((value, i) => i % 4 === 3 && value > 0);
    })).toBe(true);
    await toggle.click();
    await expect(canvas).toHaveCount(0);
    await toggle.click();
    await expect(canvas).toHaveCount(1);
    await page.setViewportSize({ width: 390, height: 780 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });

  test("ondas na sobreposição e na música de fundo", async ({ page }) => {
    await page.goto("/studio-workspace.html?audio-layers");
    await page.getByRole("button", { name: "Ondas de áudio" }).click();
    const overlay = page.getByRole("list", { name: "2ª trilha de vídeo" }).getByTestId("audio-waveform");
    const music = page.locator('[aria-label="Faixa da música"]').getByTestId("audio-waveform");
    await expect(overlay).toHaveCount(1, { timeout: 30_000 });
    await expect(music).toHaveCount(1, { timeout: 30_000 });
    await expect(overlay).toHaveAttribute("aria-label", /silenciado/);
    await music.scrollIntoViewIfNeeded();
    await expect.poll(() => music.evaluate((el: HTMLCanvasElement) =>
      el.getContext("2d")!.getImageData(0, 0, el.width, el.height).data.some((v, i) => i % 4 === 3 && v > 0),
    )).toBe(true);
  });

  test("marcador local, encaixe, navegação e teclado", async ({ page }) => {
    const ruler = page.getByRole("slider", { name: "Posição de reprodução" });
    await ruler.focus();
    await ruler.press("Shift+ArrowRight");
    await expect(ruler).toHaveAttribute("aria-valuenow", "1");
    await page.getByRole("button", { name: "Adicionar marcador local" }).click();
    await expect(page.getByRole("button", { name: "Remover marcador local" })).toBeVisible();
    await page.getByRole("button", { name: "Ir ao próximo corte ou marcador" }).click();
    await expect(ruler).toHaveAttribute("aria-valuenow", "4");
    await page.getByRole("button", { name: "Ir ao corte ou marcador anterior" }).click();
    await expect(ruler).toHaveAttribute("aria-valuenow", "1");
    await page.getByRole("button", { name: "Encaixe magnético" }).click();
    await expect(page.getByRole("button", { name: "Encaixe magnético" })).toHaveAttribute("aria-pressed", "false");
    await page.reload();
    await expect(page.getByRole("button", { name: "Encaixe magnético" })).toHaveAttribute("aria-pressed", "false");
    await page.getByRole("button", { name: "Ir ao próximo corte ou marcador" }).click();
    await expect(ruler).toHaveAttribute("aria-valuenow", "1");
    await page.getByRole("button", { name: "Remover marcador local" }).click();
    await expect(page.getByRole("button", { name: "Adicionar marcador local" })).toBeVisible();
  });

  test("corte, seleção exclusiva, propriedades e desfazer", async ({ page }) => {
    const tl = page.getByTestId("timeline");
    await tl.getByRole("button", { name: /Clipe 1:/ }).click();
    await expect(tl.getByRole("button", { name: /Clipe 1:/ })).toHaveAttribute("aria-pressed", "true");
    // Studio 5.0: a barra de ferramentas troca o painel contextual da direita.
    await page.getByRole("tab", { name: "Áudio", exact: true }).click();
    await expect(page.locator("#studio-clip-audio")).toBeVisible();
    await expect(page.locator("#studio-clip-color")).toHaveCount(0);
    await page.getByRole("tab", { name: "Vídeos", exact: true }).click();
    await expect(page.locator("#studio-clip-color")).toBeVisible();
    await expect(page.locator("#studio-clip-audio")).toHaveCount(0);
    const ruler = page.getByRole("slider", { name: "Posição de reprodução" });
    await ruler.focus();
    await ruler.press("Shift+ArrowRight");
    await page.getByRole("button", { name: "Dividir", exact: true }).click();
    await expect(tl.getByRole("button", { name: /^Clipe \d+:/ })).toHaveCount(3);
    await page.getByRole("button", { name: "Desfazer (Ctrl+Z)", exact: true }).click();
    await expect(tl.getByRole("button", { name: /^Clipe \d+:/ })).toHaveCount(2);
    await tl.getByRole("button", { name: "Texto: Texto de teste" }).click();
    await expect(tl.getByRole("button", { name: /Clipe 1:/ })).toHaveAttribute("aria-pressed", "false");
    await page.getByRole("button", { name: "Exportar", exact: true }).click();
    await expect(page.locator("#exportar")).toBeFocused();
  });

  test("encaixe magnético corta o fim exatamente no cursor", async ({ page }) => {
    const tl = page.getByTestId("timeline");
    const ruler = page.getByRole("slider", { name: "Posição de reprodução" });
    await tl.getByRole("button", { name: /Clipe 1:/ }).click();
    await ruler.focus();
    for (let i = 0; i < 3; i++) await ruler.press("Shift+ArrowRight");
    await expect(ruler).toHaveAttribute("aria-valuenow", "3");
    const clip = tl.getByRole("button", { name: /Clipe 1:/ });
    const box = (await clip.boundingBox())!;
    const handle = (await tl.locator('[title="Arraste para cortar o fim"]').boundingBox())!;
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - (0.98 * box.width / 4), y, { steps: 5 });
    await page.mouse.up();
    await expect(page.getByLabel("Fim no original (s)")).toHaveValue("3");
    await page.getByRole("button", { name: "Desfazer (Ctrl+Z)", exact: true }).click();
    await expect(page.getByLabel("Fim no original (s)")).toHaveValue("4");
  });

  test("mobile: trilhas roláveis e sem estouro horizontal na página", async ({ page }) => {
    for (const width of [390, 320, 768]) {
      await page.setViewportSize({ width, height: 780 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      await expect(page.getByRole("slider", { name: "Posição de reprodução" })).toBeAttached();
    }
  });

  test("projeto vazio e leitor têm estados reais", async ({ page }) => {
    await page.goto("/studio-workspace.html?empty");
    await expect(page.getByRole("button", { name: "Adicionar mídia" })).toBeEnabled();
    await page.getByRole("button", { name: "Adicionar mídia" }).click();
    await expect(page.getByRole("textbox", { name: "Buscar vídeos da Biblioteca" })).toBeVisible();
    await page.goto("/studio-workspace.html?viewer");
    await expect(page.getByRole("button", { name: "Adicionar marcador local" })).toBeDisabled();
    // Studio 5.0: o botão Exportar do cabeçalho abre o painel de exportação.
    await page.getByRole("button", { name: "Exportar", exact: true }).click();
    await expect(page.getByRole("button", { name: "Exportar vídeo" })).toBeDisabled();
    await expect(page.getByRole("slider", { name: "Posição de reprodução" })).toBeVisible();
  });
});

test("RC3 — controles de velocidade, preset e quadro-chave no editor",async ({page})=>{
  await page.setViewportSize({width:1440,height:900});
  await page.goto("/studio-workspace.html");
  const timeline=page.getByTestId("timeline");
  await timeline.getByRole("button",{name:/Clipe 1:/}).click();
  await page.getByText("Velocidade e transição",{exact:true}).click();
  await page.getByRole("combobox",{name:"Velocidade do clipe"}).selectOption("2");
  await expect(page.getByRole("combobox",{name:"Velocidade do clipe"})).toHaveValue("2");
  await page.getByText("Presets de edição",{exact:true}).click();
  await page.getByRole("textbox",{name:"Nome do preset"}).fill("RC3 teste");
  await page.getByRole("button",{name:"Salvar",exact:true}).click();
  await page.getByRole("combobox",{name:"Velocidade do clipe"}).selectOption("1");
  await page.getByRole("button",{name:"Aplicar ao clipe"}).click();
  await expect(page.getByRole("combobox",{name:"Velocidade do clipe"})).toHaveValue("2");
  await page.getByRole("tab",{name:"Enquadrar",exact:true}).click(); // Studio 5.0: quadros-chave ficam em Enquadrar
  await page.getByText("Quadros-chave (0)",{exact:true}).click();
  await page.getByRole("button",{name:"Adicionar quadro-chave"}).click();
  await expect(page.getByText("Quadros-chave (1)",{exact:true})).toBeVisible();
});

test("RC3 — gravação de microfone local com revisão e descarte",async ({page,context})=>{
  await context.grantPermissions(["microphone"]);
  await page.goto("/studio-workspace.html");
  await page.getByRole("tab",{name:"Áudio",exact:true}).click();
  await page.getByRole("button",{name:"Gravar microfone"}).click();
  const stop=page.getByRole("button",{name:"Parar gravação"});
  await expect(stop).toBeVisible({timeout:15000});
  await page.waitForTimeout(1500);
  await stop.click();
  await expect(page.locator("audio[aria-label='Ouvir narração gravada']")).toBeVisible({timeout:30000});
  await expect.poll(()=>page.locator("audio[aria-label='Ouvir narração gravada']").evaluate((el: HTMLAudioElement)=>el.duration)).toBeGreaterThan(.8);
  await page.getByRole("button",{name:"Descartar",exact:true}).click();
  await expect(page.getByRole("button",{name:"Gravar microfone"})).toBeVisible();
});

test("exportação acima de 50 MB: bloqueia, sugere a configuração que cabe e aplica com um clique", async ({ page }) => {
  await page.goto("/studio-workspace.html?long");
  await page.locator("header").getByRole("button", { name: "Exportar", exact: true }).click();
  const issues = page.getByRole("list", { name: "Pendências" });
  await expect(issues).toContainText("o limite de envio é 50 MB");
  const fit = page.getByTestId("studio-fit-size");
  await expect(fit).toHaveText(/qualidade média \(cabe em 50 MB\)/);
  await expect(page.getByLabel("Resolução")).toHaveValue("1920");
  await expect(page.getByLabel("Qualidade")).toHaveValue("high");
  await fit.click();
  await expect(page.getByLabel("Resolução")).toHaveValue("1920");
  await expect(page.getByLabel("Qualidade")).toHaveValue("medium");
  await expect(fit).toBeHidden();
  await expect(page.getByText("o limite de envio é 50 MB")).toHaveCount(0);
  const est = Number((await page.getByText(/Tamanho estimado: ~\d+ MB/).innerText()).match(/~(\d+) MB/)![1]);
  expect(est).toBeLessThanOrEqual(50);
});

test("V3.1 — busca, favoritos e recentes em estilos de legenda, animações e transições (sem mudar o valor salvo)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/studio-workspace.html");
  await expect(page.getByTestId("timeline")).toBeVisible();
  await page.getByRole("tab", { name: "Legendas" }).click();
  const preset = page.getByTestId("captions-preset");
  const box = page.locator('[data-library-select="caption"]');
  const total = await preset.locator("option").count();
  expect(total).toBeGreaterThanOrEqual(20);
  // busca sem acento filtra a lista; o valor atual continua visível
  await box.getByRole("button", { name: "Buscar opções da lista" }).click();
  await box.getByLabel("Buscar opções").fill("neon");
  await expect.poll(() => preset.locator("option").count()).toBeLessThan(total);
  const neon = await preset.locator("option").evaluateAll((os) => (os as HTMLOptionElement[]).map((o) => o.value).filter((v) => /neon/i.test(v)));
  expect(neon.length).toBeGreaterThan(0);
  await preset.selectOption(neon[0]!);
  await expect(preset).toHaveValue(neon[0]!);
  await box.getByRole("button", { name: "Fechar a busca de opções" }).click();
  await expect(preset.locator("option")).toHaveCount(total); // nada some: só reordena
  // recentes e favoritos no topo, sem duplicar opções
  await expect(preset.locator('optgroup[label="Recentes"] option')).toHaveCount(1);
  await box.getByRole("button", { name: /^Favoritar / }).click();
  await expect(preset.locator('optgroup[label="★ Favoritos"] option')).toHaveCount(1);
  await expect(preset.locator('optgroup[label="Recentes"]')).toHaveCount(0);
  // persiste neste aparelho, só com IDs do catálogo
  await page.reload();
  await page.getByRole("tab", { name: "Legendas" }).click();
  await expect(page.getByTestId("captions-preset").locator('optgroup[label="★ Favoritos"] option')).toHaveCount(1);
  const stored = await page.evaluate(() => localStorage.getItem("zellon:lib:caption"));
  expect(JSON.parse(stored!)).toEqual({ fav: [neon[0]], recent: [neon[0]] });
  // animação da legenda: "Nenhuma" não vira favorito
  const anim = page.locator('[data-library-select="caption-anim"]');
  await expect(anim.getByRole("button", { name: /^Favoritar / })).toHaveCount(0);
  // transição do clipe 1
  await page.getByRole("tab", { name: "Vídeos", exact: true }).click();
  await page.getByTestId("timeline").getByRole("button", { name: /Clipe 1:/ }).click();
  await page.getByText("Velocidade e transição", { exact: true }).click();
  const tr = page.getByTestId("studio-transition");
  await expect(tr).toHaveValue("none");
  const kinds = await tr.locator("option").evaluateAll((os) => (os as HTMLOptionElement[]).map((o) => o.value));
  expect(kinds[0]).toBe("none");
  await tr.selectOption(kinds[3]!);
  await expect(tr).toHaveValue(kinds[3]!);
  await expect(tr.locator('optgroup[label="Recentes"] option')).toHaveCount(1);
  await expect(tr.locator("option")).toHaveCount(kinds.length);
  // celular: controles com 44 px e sem rolagem horizontal
  await page.setViewportSize({ width: 390, height: 780 });
  const btn = page.locator('[data-library-select="transition"] button').first();
  const bb = await btn.boundingBox();
  expect(bb!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test("V3.1 — faixa da música: mover, aparar começo e fim, teclado e desfazer", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/studio-workspace.html?audio-layers");
  const bar = page.getByTestId("timeline-music");
  await expect(bar).toBeVisible();
  const btn = bar.getByRole("button", { name: /^Música:/ });
  const span = async () => {
    const m = /de (\d+):(\d+\.\d) a (\d+):(\d+\.\d)/.exec((await btn.getAttribute("aria-label"))!)!;
    return [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])] as const;
  };
  const [f0, t0] = await span();
  const drag = async (sel: string | null, dx: number) => {
    const el = sel ? bar.getByTestId(sel) : bar;
    await el.scrollIntoViewIfNeeded();
    const b = (await el.boundingBox())!;
    const x = sel ? b.x + b.width / 2 : b.x + b.width / 2;
    await page.mouse.move(x, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(x + dx / 2, b.y + b.height / 2, { steps: 4 });
    await page.mouse.move(x + dx, b.y + b.height / 2, { steps: 4 });
    await page.mouse.up();
  };
  // aparar o fim: fica mais curta, começo igual
  await drag("music-trim-out", -300); // curta o bastante para o movimento não esbarrar no fim do vídeo
  const [f1, t1] = await span();
  expect(f1).toBeCloseTo(f0, 1);
  expect(t1).toBeLessThan(t0);
  // mover: começo e fim andam juntos (mesma duração)
  await drag(null, 50);
  const [f2, t2] = await span();
  expect(f2).toBeGreaterThan(f1);
  expect(Math.abs(t2 - f2 - (t1 - f1))).toBeLessThanOrEqual(0.11); // exibição em décimos
  // aparar o começo: começo anda, fim fica no lugar (o som não se desloca no vídeo)
  await drag("music-trim-in", 40);
  const [f3, t3] = await span();
  expect(f3).toBeGreaterThan(f2);
  expect(Math.abs(t3 - t2)).toBeLessThanOrEqual(0.11);
  // teclado
  await btn.focus();
  await page.keyboard.press("ArrowLeft");
  const [f4] = await span();
  expect(f4).toBeCloseTo(f3 - 0.1, 1);
  // desfazer até o original
  for (let i = 0; i < 4; i++) await page.keyboard.press("Control+z");
  await expect.poll(async () => (await span())[0]).toBeCloseTo(f0, 1);
  await expect.poll(async () => (await span())[1]).toBeCloseTo(t0, 1);
});

test("V3.1 — legenda com palavra sensível pede revisão antes de publicar (sem bloquear nem alterar o texto)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/studio-workspace.html");
  await expect(page.getByTestId("timeline")).toBeVisible();
  await page.getByRole("tab", { name: "Legendas" }).click();
  await expect(page.getByTestId("captions-review")).toHaveCount(0);
  const txt = page.getByLabel("Texto do trecho").first();
  await txt.fill("Comece com uma pergunta foda-te");
  await txt.blur();
  await expect(page.getByTestId("captions-review")).toContainText("foda-te");
  await expect(txt).toHaveValue("Comece com uma pergunta foda-te");
  await txt.fill("Comece com uma pergunta forte");
  await txt.blur();
  await expect(page.getByTestId("captions-review")).toHaveCount(0);
});

test("V4 2.2 — legenda automática: confirmação do cliente antes de exportar, glossário e destaque", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/studio-workspace.html?transcript");
  await expect(page.getByTestId("timeline")).toBeVisible();
  await page.locator("header").getByRole("button", { name: "Exportar", exact: true }).click();
  const exportBtn = page.getByRole("button", { name: "Exportar vídeo" });
  await page.getByText("Confirmo que os vídeos e a música são meus").click();
  const confirm = page.getByTestId("captions-confirm").locator("input");
  await expect(confirm).not.toBeChecked();
  await expect(exportBtn).toBeDisabled(); // falta confirmar a legenda
  await confirm.check();
  await expect(exportBtn).toBeEnabled();
  // corrigir pelo glossário muda o texto → a confirmação vale só para o texto revisado e é pedida de novo
  await page.getByRole("tab", { name: "Legendas" }).click();
  await page.getByTestId("captions-glossary").fill("Zellon");
  await page.getByTestId("captions-glossary").blur();
  const fixes = page.getByTestId("captions-fixes");
  await expect(fixes).toContainText("“ZELON” → “Zellon”");
  await fixes.getByRole("button", { name: "Aplicar" }).click();
  await expect(page.getByLabel("Texto do trecho").first()).toHaveValue("Oi Zellon");
  await expect(fixes).toHaveCount(0);
  await page.getByTestId("captions-emphasis").check();
  await expect(page.getByLabel("Cor das palavras importantes")).toHaveValue("#ffd400");
  await page.locator("header").getByRole("button", { name: "Exportar", exact: true }).click();
  await expect(page.getByTestId("captions-confirm").locator("input")).not.toBeChecked();
  await expect(exportBtn).toBeDisabled();
});

test("V4 2.2 — legenda digitada pelo cliente (manual) não pede confirmação extra", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/studio-workspace.html");
  await page.locator("header").getByRole("button", { name: "Exportar", exact: true }).click();
  await expect(page.getByTestId("captions-confirm")).toHaveCount(0);
});

test("V4 2.3 — remoção inteligente de silêncios: confirma pelo áudio, prévia, aplicar (linha do tempo e legenda acompanham) e desfazer", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/studio-workspace.html?transcript");
  const tl = page.getByTestId("timeline");
  await expect(tl).toBeVisible();
  await tl.getByRole("button", { name: /Clipe 1:/ }).click();
  await page.getByRole("tab", { name: "Cortar", exact: true }).click();
  await page.getByText("Silêncios e pausas").click();
  // sem análise de áudio não há plano: o painel pede a análise local
  const needs = page.getByTestId("smart-silence-needs-audio");
  await expect(needs).toBeVisible();
  await needs.getByRole("button", { name: "Analisar áudio local" }).click();
  const panel = page.getByTestId("smart-silence");
  await expect(panel).toBeVisible({ timeout: 30000 });
  await page.getByLabel("Modo de remoção de silêncios").selectOption("dinamico");
  // silêncio medido 0–1 s (antes da fala) e 2–3 s (entre as frases); 3,5–4 s (0,5 s) fica: menor que o mínimo
  const items = panel.getByRole("list", { name: "Prévia das remoções" }).getByRole("listitem");
  await expect(items).toHaveCount(2);
  await expect(items.nth(1)).toContainText(/0:02\.[12] – 0:02\.[89]/);
  const clipsBefore = await tl.getByRole("button", { name: /Clipe \d+:/ }).count();
  const capBefore = await tl.getByRole("button", { name: /^Legenda:.*Agora/ }).boundingBox();
  await panel.getByTestId("smart-silence-apply").click();
  await expect(tl.getByRole("button", { name: /Clipe \d+:/ })).toHaveCount(clipsBefore + 1);
  // a legenda (tempo da origem) acompanha: começa antes na linha do tempo
  const capAfter = await tl.getByRole("button", { name: /^Legenda:.*Agora/ }).boundingBox();
  expect(capAfter!.x).toBeLessThan(capBefore!.x - 10);
  await page.keyboard.press("Control+z");
  await expect(tl.getByRole("button", { name: /Clipe \d+:/ })).toHaveCount(clipsBefore);
  expect((await tl.getByRole("button", { name: /^Legenda:.*Agora/ }).boundingBox())!.x).toBeCloseTo(capBefore!.x, 0);
});

test("V4.1 — transcrição antiga (sem tempos por palavra): aviso claro e nenhum corte estimado", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/studio-workspace.html?old-transcript");
  const tl = page.getByTestId("timeline");
  await tl.getByRole("button", { name: /Clipe 1:/ }).click();
  await page.getByRole("tab", { name: "Cortar", exact: true }).click();
  await page.getByText("Silêncios e pausas").click();
  const msg = page.getByTestId("smart-silence-unavailable");
  await expect(msg).toHaveAttribute("data-reason", "old");
  await expect(msg).toContainText("anterior à V4");
  await expect(page.getByTestId("smart-silence-apply")).toHaveCount(0);
});

test("V4 2.4 — guia de zonas seguras por rede (só na prévia) e alerta da legenda", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/studio-workspace.html?transcript");
  await expect(page.getByTestId("timeline")).toBeVisible();
  await page.getByTestId("studio-safe-zones-toggle").check();
  const guide = page.getByTestId("studio-safe-zones");
  await expect(guide).toHaveAttribute("data-platform", "instagram_reels");
  await page.getByTestId("studio-safe-platform").selectOption("tiktok");
  await expect(guide).toHaveAttribute("data-platform", "tiktok");
  for (const p of ["facebook_reels", "youtube_shorts"]) await page.getByTestId("studio-safe-platform").selectOption(p);
  await expect(page.getByTestId("studio-safe-issues")).toContainText("Legenda");
  // V4.1: ajuste da legenda à rede escolhida em um clique (largura e altura); o alerta da legenda some
  await page.getByTestId("studio-safe-fit-captions").click();
  await expect(page.getByTestId("studio-safe-issues").or(page.getByTestId("studio-safe-zones")).first()).toBeVisible();
  await expect(page.getByTestId("studio-safe-issues").getByText(/^Legenda:/)).toHaveCount(0);
  await expect(guide).toHaveAttribute("aria-hidden", "true");
  await page.getByTestId("studio-safe-zones-toggle").uncheck();
  await expect(guide).toHaveCount(0);
  await expect(page.getByTestId("studio-safe-issues")).toHaveCount(0);
});
