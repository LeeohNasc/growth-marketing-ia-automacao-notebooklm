import { expect, test } from "@playwright/test";

// V4.1: áreas de toque da linha do tempo no celular (toque real emulado). Mede o EFEITO: qual elemento recebe o
// toque em pontos ao redor de cada alvo (inclui as extensões invisíveis), sem mudar o desenho na linha do tempo.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

test("linha do tempo no celular: alvos de toque ≥ 44 px (legenda curta, silenciar, blocos)", async ({ page }) => {
  await page.goto("/studio-workspace.html?transcript&audio-layers");
  const tl = page.getByTestId("timeline");
  await expect(tl).toBeVisible();
  const hits = async (loc: ReturnType<typeof tl.locator>, dx: number[], dy: number[]) => { await loc.scrollIntoViewIfNeeded(); return loc.evaluate((el, [dxs, dys]) => {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const out: boolean[] = [];
    for (const x of dxs) for (const y of dys) { const t = document.elementFromPoint(cx + x, cy + y); out.push(!!t && (t === el || el.contains(t))); }
    return { ok: out.every(Boolean), w: Math.round(r.width), h: Math.round(r.height) };
  }, [dx, dy] as const); };
  // legenda curta (0,5 s ≈ 16 px de desenho): toque a ±20 px do centro ainda acerta a legenda
  const shortCap = tl.getByRole("button", { name: /^Legenda:.*Agora/ });
  const c = await hits(shortCap, [-20, 0, 20], [-18, 0, 18]);
  expect(c.ok, JSON.stringify(c)).toBe(true);
  // silenciar faixa: 44 px (±22)
  for (const b of await tl.getByRole("button", { name: /^Silenciar a faixa/ }).all()) {
    const m = await hits(b, [-21, 0, 21], [-21, 0, 21]);
    expect(m.ok, JSON.stringify(m)).toBe(true);
  }
  // blocos (texto, música, 2ª trilha): altura do bloco tocável ≥ 44 px
  for (const sel of ["[aria-label='Faixa de textos'] li", "[data-testid='timeline-music']", "[aria-label='2ª trilha de vídeo'] li"]) {
    const box = await tl.locator(sel).first().boundingBox();
    expect(box!.height, `${sel} ${box!.height}`).toBeGreaterThanOrEqual(43.5);
  }
});
